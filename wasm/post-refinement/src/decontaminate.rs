/// Multi-Level Foreground Color Estimation (Germer et al., 2020, arXiv:2006.14970).
///
/// Solves the coupled `(F, B)` smoothness cost over a coarse-to-fine pyramid so
/// each pixel solves a closed-form 2x2 linear system derived from `I = alpha * F + (1 - alpha) * B`.
/// Eliminates white and colored backdrop halos along semi-transparent hair, fur, and glass.
const OMEGA: f32 = 1.0;
const EPS_R: f32 = 1e-4;
const COARSE_THRESHOLD: usize = 32;
const COARSE_ITERS: usize = 10;
const FINE_ITERS: usize = 6;
const DIAG_WEIGHT: f32 = 0.707_106_77; // 1 / sqrt(2)

struct Level {
    w: usize,
    h: usize,
    img: Vec<[f32; 3]>,
    alpha: Vec<f32>,
}

fn downsample_rgb(src: &[[f32; 3]], w: usize, h: usize) -> (Vec<[f32; 3]>, usize, usize) {
    let nw = w.div_ceil(2);
    let nh = h.div_ceil(2);
    let mut dst = vec![[0.0f32; 3]; nw * nh];

    for ny in 0..nh {
        let y0 = ny * 2;
        let y1 = (y0 + 2).min(h);
        for nx in 0..nw {
            let x0 = nx * 2;
            let x1 = (x0 + 2).min(w);
            let mut sum = [0.0f32; 3];
            let mut count = 0.0f32;
            for y in y0..y1 {
                let row = y * w;
                for x in x0..x1 {
                    let p = src[row + x];
                    sum[0] += p[0];
                    sum[1] += p[1];
                    sum[2] += p[2];
                    count += 1.0;
                }
            }
            let inv = 1.0 / count;
            dst[ny * nw + nx] = [sum[0] * inv, sum[1] * inv, sum[2] * inv];
        }
    }

    (dst, nw, nh)
}

fn downsample_scalar(src: &[f32], w: usize, h: usize) -> (Vec<f32>, usize, usize) {
    let nw = w.div_ceil(2);
    let nh = h.div_ceil(2);
    let mut dst = vec![0.0f32; nw * nh];

    for ny in 0..nh {
        let y0 = ny * 2;
        let y1 = (y0 + 2).min(h);
        for nx in 0..nw {
            let x0 = nx * 2;
            let x1 = (x0 + 2).min(w);
            let mut sum = 0.0f32;
            let mut count = 0.0f32;
            for y in y0..y1 {
                let row = y * w;
                for x in x0..x1 {
                    sum += src[row + x];
                    count += 1.0;
                }
            }
            dst[ny * nw + nx] = sum / count;
        }
    }

    (dst, nw, nh)
}

#[allow(
    clippy::cast_precision_loss,
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss
)]
fn upsample_rgb(src: &[[f32; 3]], sw: usize, sh: usize, dw: usize, dh: usize) -> Vec<[f32; 3]> {
    let mut dst = vec![[0.0f32; 3]; dw * dh];
    let scale_x = sw as f32 / dw as f32;
    let scale_y = sh as f32 / dh as f32;
    let max_x = sw - 1;
    let max_y = sh - 1;

    for y in 0..dh {
        let fy = (y as f32 + 0.5) * scale_y - 0.5;
        let y0 = (fy.max(0.0) as usize).min(max_y);
        let y1 = (y0 + 1).min(max_y);
        let wy = (fy - y0 as f32).clamp(0.0, 1.0);
        let one_minus_y = 1.0 - wy;
        let row0 = y0 * sw;
        let row1 = y1 * sw;
        let drow = y * dw;

        for x in 0..dw {
            let fx = (x as f32 + 0.5) * scale_x - 0.5;
            let x0 = (fx.max(0.0) as usize).min(max_x);
            let x1 = (x0 + 1).min(max_x);
            let wx = (fx - x0 as f32).clamp(0.0, 1.0);
            let one_minus_x = 1.0 - wx;

            let p00 = src[row0 + x0];
            let p10 = src[row0 + x1];
            let p01 = src[row1 + x0];
            let p11 = src[row1 + x1];

            let mut out = [0.0f32; 3];
            for c in 0..3 {
                let top = p00[c] * one_minus_x + p10[c] * wx;
                let bot = p01[c] * one_minus_x + p11[c] * wx;
                out[c] = (top * one_minus_y + bot * wy).clamp(0.0, 1.0);
            }
            dst[drow + x] = out;
        }
    }

    dst
}

struct RelaxGrid<'a> {
    img: &'a [[f32; 3]],
    alpha: &'a [f32],
    fg: &'a mut [[f32; 3]],
    bg: &'a mut [[f32; 3]],
    width: usize,
    height: usize,
}

fn relax_pixel(grid: &mut RelaxGrid<'_>, col: usize, row: usize) {
    let width = grid.width;
    let idx = row * width + col;
    let val = grid.alpha[idx].clamp(0.0, 1.0);
    let inv_a = 1.0 - val;

    let mut w_sum = 0.0f32;
    let mut wf = [0.0f32; 3];
    let mut wb = [0.0f32; 3];

    let mut accumulate = |ni: usize, spatial: f32| {
        let wt = spatial * (EPS_R + OMEGA * (val - grid.alpha[ni].clamp(0.0, 1.0)).abs());
        w_sum += wt;
        let nf = grid.fg[ni];
        let nb = grid.bg[ni];
        wf[0] += wt * nf[0];
        wf[1] += wt * nf[1];
        wf[2] += wt * nf[2];
        wb[0] += wt * nb[0];
        wb[1] += wt * nb[1];
        wb[2] += wt * nb[2];
    };

    // 8-neighbor isotropic propagation with clamped boundary coordinates.
    let x_l = col.saturating_sub(1);
    let x_r = (col + 1).min(width - 1);
    let y_u = row.saturating_sub(1);
    let y_d = (row + 1).min(grid.height - 1);
    accumulate(row * width + x_l, 1.0);
    accumulate(row * width + x_r, 1.0);
    accumulate(y_u * width + col, 1.0);
    accumulate(y_d * width + col, 1.0);
    accumulate(y_u * width + x_l, DIAG_WEIGHT);
    accumulate(y_u * width + x_r, DIAG_WEIGHT);
    accumulate(y_d * width + x_l, DIAG_WEIGHT);
    accumulate(y_d * width + x_r, DIAG_WEIGHT);

    if w_sum <= 0.0 {
        grid.fg[idx] = grid.img[idx];
        grid.bg[idx] = grid.img[idx];
        return;
    }

    let a00 = val * val + w_sum;
    let a01 = val * inv_a;
    let a11 = inv_a * inv_a + w_sum;
    let det = a00 * a11 - a01 * a01;
    if det <= 1e-12 {
        return;
    }
    let inv_det = 1.0 / det;
    let px = grid.img[idx];

    let mut new_f = [0.0f32; 3];
    let mut new_b = [0.0f32; 3];
    for c in 0..3 {
        let b0 = val * px[c] + wf[c];
        let b1 = inv_a * px[c] + wb[c];
        new_f[c] = ((a11 * b0 - a01 * b1) * inv_det).clamp(0.0, 1.0);
        new_b[c] = ((-a01 * b0 + a00 * b1) * inv_det).clamp(0.0, 1.0);
    }
    grid.fg[idx] = new_f;
    grid.bg[idx] = new_b;
}

fn relax_level(
    img: &[[f32; 3]],
    alpha: &[f32],
    fg: &mut [[f32; 3]],
    bg: &mut [[f32; 3]],
    w: usize,
    h: usize,
    iterations: usize,
) {
    let mut grid = RelaxGrid {
        img,
        alpha,
        fg,
        bg,
        width: w,
        height: h,
    };
    for iter in 0..iterations {
        if iter % 2 == 0 {
            for row in 0..h {
                for col in 0..w {
                    relax_pixel(&mut grid, col, row);
                }
            }
        } else {
            for row in (0..h).rev() {
                for col in (0..w).rev() {
                    relax_pixel(&mut grid, col, row);
                }
            }
        }
    }
}

/// Estimates decontaminated foreground RGB in `[0, 1]` using Germer et al. (2020)
/// multi-level optimization over `(image_rgb, alpha)`.
#[must_use]
pub fn estimate_foreground_ml(
    img_rgb: &[[f32; 3]],
    alpha: &[f32],
    w: usize,
    h: usize,
) -> Vec<[f32; 3]> {
    let Some(npx) = w.checked_mul(h) else {
        return Vec::new();
    };
    if w == 0 || h == 0 || img_rgb.len() != npx || alpha.len() != npx {
        return img_rgb.to_vec();
    }
    if npx == 1 {
        return img_rgb.to_vec();
    }

    // Build coarse levels down to 1x1 (level 0 is caller's full-res input).
    let mut levels: Vec<Level> = Vec::new();
    let mut cur_w = w;
    let mut cur_h = h;

    while cur_w.max(cur_h) > 1 {
        let (next_img, nw, nh) = match levels.last() {
            None => downsample_rgb(img_rgb, cur_w, cur_h),
            Some(prev) => downsample_rgb(&prev.img, prev.w, prev.h),
        };
        let (next_alpha, _, _) = match levels.last() {
            None => downsample_scalar(alpha, cur_w, cur_h),
            Some(prev) => downsample_scalar(&prev.alpha, prev.w, prev.h),
        };
        cur_w = nw;
        cur_h = nh;
        levels.push(Level {
            w: nw,
            h: nh,
            img: next_img,
            alpha: next_alpha,
        });
    }

    // Initialize at coarsest level and ascend to full resolution.
    let (mut fg, mut bg, mut prev_w, mut prev_h) = if let Some(coarsest) = levels.pop() {
        let mut f = coarsest.img.clone();
        let mut b = coarsest.img.clone();
        relax_level(
            &coarsest.img,
            &coarsest.alpha,
            &mut f,
            &mut b,
            coarsest.w,
            coarsest.h,
            COARSE_ITERS,
        );
        (f, b, coarsest.w, coarsest.h)
    } else {
        let f = img_rgb.to_vec();
        let b = img_rgb.to_vec();
        (f, b, w, h)
    };

    while let Some(level) = levels.pop() {
        fg = upsample_rgb(&fg, prev_w, prev_h, level.w, level.h);
        bg = upsample_rgb(&bg, prev_w, prev_h, level.w, level.h);
        let iters = if level.w.max(level.h) <= COARSE_THRESHOLD {
            COARSE_ITERS
        } else {
            FINE_ITERS
        };
        relax_level(
            &level.img,
            &level.alpha,
            &mut fg,
            &mut bg,
            level.w,
            level.h,
            iters,
        );
        prev_w = level.w;
        prev_h = level.h;
    }

    // Final full-resolution refinement.
    fg = upsample_rgb(&fg, prev_w, prev_h, w, h);
    bg = upsample_rgb(&bg, prev_w, prev_h, w, h);
    let final_iters = if w.max(h) <= COARSE_THRESHOLD {
        COARSE_ITERS
    } else {
        FINE_ITERS
    };
    relax_level(img_rgb, alpha, &mut fg, &mut bg, w, h, final_iters);

    fg
}

/// Applies Germer et al. (2020) foreground decontamination onto an RGBA buffer in-place,
/// blending estimated `F` with original RGB by `strength` (`0.0..=1.0`).
/// Opaque pixels (`alpha >= 0.999`) keep their exact original RGB; backlit edge pixels
/// (`0.002 < alpha < 0.999`, including `u8` alpha `254`) are decontaminated.
#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
pub fn decontaminate_rgba(rgba: &mut [u8], alpha: &[f32], w: usize, h: usize, strength: f32) {
    let Some(npx) = w.checked_mul(h) else {
        return;
    };
    let Some(expected) = npx.checked_mul(4) else {
        return;
    };
    if w == 0
        || h == 0
        || rgba.len() != expected
        || alpha.len() != npx
        || !strength.is_finite()
        || strength <= 0.0
    {
        return;
    }

    let blend = strength.clamp(0.0, 1.0);
    let inv255 = 1.0 / 255.0;
    let img_rgb: Vec<[f32; 3]> = (0..npx)
        .map(|i| {
            let off = i * 4;
            [
                f32::from(rgba[off]) * inv255,
                f32::from(rgba[off + 1]) * inv255,
                f32::from(rgba[off + 2]) * inv255,
            ]
        })
        .collect();

    let fg = estimate_foreground_ml(&img_rgb, alpha, w, h);

    for i in 0..npx {
        let a = alpha[i];
        if a >= 0.999 || a <= 0.002 {
            continue;
        }
        let off = i * 4;
        let orig = img_rgb[i];
        let est = fg[i];
        for c in 0..3 {
            let val = (orig[c] + (est[c] - orig[c]) * blend).clamp(0.0, 1.0);
            rgba[off + c] = (val * 255.0).round().clamp(0.0, 255.0) as u8;
        }
    }
}
