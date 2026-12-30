// 0-MB pure-Rust Tier-1 Smart Crop & Saliency Heatmap engine.
//
// Combines:
// - Hou & Zhang (CVPR 2007) 64x64 radix-2 FFT Spectral Residual saliency
// - Sobel structural edge magnitude
// - Border-median chroma/luminance pop (skin-tone-fair background separation)
// - Gentle center-upper bias prior
// - Alpha masking for transparent cutouts/stickers
// - Summed-Area Table (integral image) O(1) crop window scoring

use std::f64::consts::PI;

use crate::color::rec709_luminance;

pub const FFT_SIZE: usize = 64;
const FFT_PIXELS: usize = FFT_SIZE * FFT_SIZE;
const WORK_MAX_DIM: usize = 128;

/// In-place iterative radix-2 Cooley-Tukey 1D FFT (power-of-two length).
fn fft_1d(re: &mut [f32], im: &mut [f32], inverse: bool) {
    let n = re.len();
    debug_assert!(n.is_power_of_two() && im.len() == n);
    if n <= 1 {
        return;
    }

    // Bit-reversal permutation.
    let mut j = 0usize;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }

    let sign = if inverse { 1.0f64 } else { -1.0f64 };
    let mut len = 2usize;
    while len <= n {
        let half = len >> 1;
        #[allow(clippy::cast_precision_loss)]
        let angle = sign * 2.0 * PI / len as f64;
        let (wlen_sin, wlen_cos) = angle.sin_cos();

        for start in (0..n).step_by(len) {
            let mut wr = 1.0f64;
            let mut wi = 0.0f64;
            for k in 0..half {
                let u = start + k;
                let v = u + half;
                let vr = f64::from(re[v]);
                let vi = f64::from(im[v]);
                let tr = wr * vr - wi * vi;
                let ti = wr * vi + wi * vr;
                let ur = f64::from(re[u]);
                let ui = f64::from(im[u]);
                #[allow(clippy::cast_possible_truncation)]
                {
                    re[u] = (ur + tr) as f32;
                    im[u] = (ui + ti) as f32;
                    re[v] = (ur - tr) as f32;
                    im[v] = (ui - ti) as f32;
                }
                let next_wr = wr * wlen_cos - wi * wlen_sin;
                wi = wr * wlen_sin + wi * wlen_cos;
                wr = next_wr;
            }
        }
        len <<= 1;
    }

    if inverse {
        #[allow(clippy::cast_precision_loss, clippy::cast_possible_truncation)]
        let inv_n = (1.0 / n as f64) as f32;
        for (r, i) in re.iter_mut().zip(im.iter_mut()) {
            *r *= inv_n;
            *i *= inv_n;
        }
    }
}

/// In-place 2D radix-2 FFT over an `n x n` row-major complex grid.
fn fft_2d(re: &mut [f32], im: &mut [f32], n: usize, inverse: bool) {
    debug_assert_eq!(re.len(), n * n);
    debug_assert_eq!(im.len(), n * n);

    for y in 0..n {
        let start = y * n;
        fft_1d(
            &mut re[start..start + n],
            &mut im[start..start + n],
            inverse,
        );
    }

    let mut col_re = vec![0.0f32; n];
    let mut col_im = vec![0.0f32; n];
    for x in 0..n {
        for y in 0..n {
            col_re[y] = re[y * n + x];
            col_im[y] = im[y * n + x];
        }
        fft_1d(&mut col_re, &mut col_im, inverse);
        for y in 0..n {
            re[y * n + x] = col_re[y];
            im[y * n + x] = col_im[y];
        }
    }
}

/// Box-downsample RGBA into `dst_w x dst_h` alpha-weighted linear-ish `[r, g, b, a]` arrays.
fn box_downsample_rgba(
    rgba: &[u8],
    src_w: usize,
    src_h: usize,
    dst_w: usize,
    dst_h: usize,
) -> (Vec<f32>, Vec<f32>, Vec<f32>, Vec<f32>) {
    let n = dst_w * dst_h;
    let mut r_out = vec![0.0f32; n];
    let mut g_out = vec![0.0f32; n];
    let mut b_out = vec![0.0f32; n];
    let mut a_out = vec![0.0f32; n];

    for dy in 0..dst_h {
        let y0 = dy * src_h / dst_h;
        let y1 = ((dy + 1) * src_h / dst_h).max(y0 + 1).min(src_h);
        for dx in 0..dst_w {
            let x0 = dx * src_w / dst_w;
            let x1 = ((dx + 1) * src_w / dst_w).max(x0 + 1).min(src_w);

            let mut sr = 0.0f32;
            let mut sg = 0.0f32;
            let mut sb = 0.0f32;
            let mut sa = 0.0f32;
            let mut count = 0u32;

            for sy in y0..y1 {
                let row = sy * src_w;
                for sx in x0..x1 {
                    let i = (row + sx) * 4;
                    let a = f32::from(rgba[i + 3]) / 255.0;
                    sr += (f32::from(rgba[i]) / 255.0) * a;
                    sg += (f32::from(rgba[i + 1]) / 255.0) * a;
                    sb += (f32::from(rgba[i + 2]) / 255.0) * a;
                    sa += a;
                    count += 1;
                }
            }

            let out_idx = dy * dst_w + dx;
            if sa > 1e-5 {
                let inv_a = 1.0 / sa;
                r_out[out_idx] = sr * inv_a;
                g_out[out_idx] = sg * inv_a;
                b_out[out_idx] = sb * inv_a;
            }
            if count > 0 {
                #[allow(clippy::cast_precision_loss)]
                {
                    a_out[out_idx] = sa / count as f32;
                }
            }
        }
    }

    (r_out, g_out, b_out, a_out)
}

fn percentile_upper(values: &[f32], q: f32) -> f32 {
    if values.is_empty() {
        return 0.0;
    }
    let mut copy = values.to_vec();
    #[allow(
        clippy::cast_precision_loss,
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss
    )]
    let idx = ((copy.len() - 1) as f32 * q.clamp(0.0, 1.0)) as usize;
    let (_, val, _) = copy.select_nth_unstable_by(idx, f32::total_cmp);
    *val
}

fn normalize_map(map: &mut [f32], quantile: f32, max_fraction: f32, floor: f32) {
    let max_val = map.iter().copied().fold(0.0f32, f32::max);
    if max_val <= floor {
        map.fill(0.0);
        return;
    }
    let p = percentile_upper(map, quantile);
    let denom = p.max(max_val * max_fraction).max(floor);
    let inv = 1.0 / denom;
    for v in map.iter_mut() {
        *v = (*v * inv).clamp(0.0, 1.0);
    }
}

fn gaussian_blur_64(src: &[f32], sigma: f32) -> Vec<f32> {
    let rad: isize = 6;
    let len = usize::try_from(rad * 2 + 1).unwrap_or(13);
    let mut k = vec![0.0f32; len];
    let inv_two_s2 = 1.0 / (2.0 * sigma * sigma);
    let mut sum = 0.0f32;
    for (i, slot) in k.iter_mut().enumerate() {
        #[allow(clippy::cast_precision_loss)]
        let d = i as f32 - rad as f32;
        let w = (-d * d * inv_two_s2).exp();
        *slot = w;
        sum += w;
    }
    for slot in &mut k {
        *slot /= sum;
    }

    #[allow(clippy::cast_possible_wrap)]
    let max_idx = (FFT_SIZE - 1) as isize;
    let mut horiz = vec![0.0f32; FFT_PIXELS];
    for y in 0..FFT_SIZE {
        let row = y * FFT_SIZE;
        #[allow(clippy::cast_possible_wrap)]
        for x in 0..FFT_SIZE {
            let mut acc = 0.0f32;
            for (t, &kw) in k.iter().enumerate() {
                #[allow(clippy::cast_possible_wrap, clippy::cast_sign_loss)]
                let sx = (x as isize + t as isize - rad).clamp(0, max_idx) as usize;
                acc += src[row + sx] * kw;
            }
            horiz[row + x] = acc;
        }
    }

    let mut out = vec![0.0f32; FFT_PIXELS];
    for y in 0..FFT_SIZE {
        let row = y * FFT_SIZE;
        #[allow(clippy::cast_possible_wrap)]
        for x in 0..FFT_SIZE {
            let mut acc = 0.0f32;
            for (t, &kw) in k.iter().enumerate() {
                #[allow(clippy::cast_possible_wrap, clippy::cast_sign_loss)]
                let sy = (y as isize + t as isize - rad).clamp(0, max_idx) as usize;
                acc += horiz[sy * FFT_SIZE + x] * kw;
            }
            out[row + x] = acc;
        }
    }
    out
}

/// Hou & Zhang (CVPR 2007) Spectral Residual saliency on a `64x64` luminance grid.
fn spectral_residual_64(rgba: &[u8], src_w: usize, src_h: usize) -> Vec<f32> {
    let (r, g, b, a) = box_downsample_rgba(rgba, src_w, src_h, FFT_SIZE, FFT_SIZE);
    let mut re = Vec::with_capacity(FFT_PIXELS);
    let mut im = vec![0.0f32; FFT_PIXELS];
    for i in 0..FFT_PIXELS {
        re.push(rec709_luminance(r[i], g[i], b[i]) * a[i]);
    }

    fft_2d(&mut re, &mut im, FFT_SIZE, false);

    let mut log_mag = vec![0.0f32; FFT_PIXELS];
    let mut cos_p = vec![1.0f32; FFT_PIXELS];
    let mut sin_p = vec![0.0f32; FFT_PIXELS];
    for i in 0..FFT_PIXELS {
        let mag = re[i].hypot(im[i]);
        // `ln_1p` prevents exact-zero DFT bins on synthetic shapes from plunging
        // to large negative log values and creating ghost harmonics via `exp(R)`.
        log_mag[i] = mag.ln_1p();
        if mag > 1e-6 {
            cos_p[i] = re[i] / mag;
            sin_p[i] = im[i] / mag;
        }
    }

    // 3x3 box average prior A(f) and residual R(f) = L(f) - A(f).
    #[allow(clippy::cast_possible_wrap)]
    let max_idx = (FFT_SIZE - 1) as isize;
    for y in 0..FFT_SIZE {
        for x in 0..FFT_SIZE {
            let mut sum = 0.0f32;
            for dy in -1isize..=1 {
                #[allow(clippy::cast_possible_wrap, clippy::cast_sign_loss)]
                let ny = (y as isize + dy).clamp(0, max_idx) as usize;
                let row = ny * FFT_SIZE;
                for dx in -1isize..=1 {
                    #[allow(clippy::cast_possible_wrap, clippy::cast_sign_loss)]
                    let nx = (x as isize + dx).clamp(0, max_idx) as usize;
                    sum += log_mag[row + nx];
                }
            }
            let idx = y * FFT_SIZE + x;
            let residual = log_mag[idx] - sum / 9.0;
            let exp_r = residual.clamp(-10.0, 10.0).exp();
            re[idx] = exp_r * cos_p[idx];
            im[idx] = exp_r * sin_p[idx];
        }
    }

    fft_2d(&mut re, &mut im, FFT_SIZE, true);

    let mut mag2 = vec![0.0f32; FFT_PIXELS];
    for i in 0..FFT_PIXELS {
        mag2[i] = re[i] * re[i] + im[i] * im[i];
    }

    let mut smoothed = gaussian_blur_64(&mag2, 2.0);
    normalize_map(&mut smoothed, 0.99, 0.5, 1e-5);
    smoothed
}

fn bilinear_sample(grid: &[f32], gw: usize, gh: usize, u: f32, v: f32) -> f32 {
    #[allow(clippy::cast_precision_loss)]
    let gx = (u * (gw - 1) as f32).clamp(0.0, (gw - 1) as f32);
    #[allow(clippy::cast_precision_loss)]
    let gy = (v * (gh - 1) as f32).clamp(0.0, (gh - 1) as f32);
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let x0 = (gx.floor() as usize).min(gw - 1);
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let y0 = (gy.floor() as usize).min(gh - 1);
    let x1 = (x0 + 1).min(gw - 1);
    let y1 = (y0 + 1).min(gh - 1);
    #[allow(clippy::cast_precision_loss)]
    let fx = gx - x0 as f32;
    #[allow(clippy::cast_precision_loss)]
    let fy = gy - y0 as f32;

    let v00 = grid[y0 * gw + x0];
    let v10 = grid[y0 * gw + x1];
    let v01 = grid[y1 * gw + x0];
    let v11 = grid[y1 * gw + x1];
    let top = v00 + (v10 - v00) * fx;
    let bot = v01 + (v11 - v01) * fx;
    top + (bot - top) * fy
}

fn sobel_edge_map(luma: &[f32], w: usize, h: usize) -> Vec<f32> {
    let mut out = vec![0.0f32; w * h];
    if w < 2 || h < 2 {
        return out;
    }
    #[allow(clippy::cast_possible_wrap)]
    let max_x = (w - 1) as isize;
    #[allow(clippy::cast_possible_wrap)]
    let max_y = (h - 1) as isize;

    for y in 0..h {
        #[allow(clippy::cast_possible_wrap, clippy::cast_sign_loss)]
        let ym = (y as isize - 1).clamp(0, max_y) as usize;
        #[allow(clippy::cast_possible_wrap, clippy::cast_sign_loss)]
        let yp = (y as isize + 1).clamp(0, max_y) as usize;
        for x in 0..w {
            #[allow(clippy::cast_possible_wrap, clippy::cast_sign_loss)]
            let xm = (x as isize - 1).clamp(0, max_x) as usize;
            #[allow(clippy::cast_possible_wrap, clippy::cast_sign_loss)]
            let xp = (x as isize + 1).clamp(0, max_x) as usize;

            let tl = luma[ym * w + xm];
            let tc = luma[ym * w + x];
            let tr = luma[ym * w + xp];
            let ml = luma[y * w + xm];
            let mr = luma[y * w + xp];
            let bl = luma[yp * w + xm];
            let bc = luma[yp * w + x];
            let br = luma[yp * w + xp];

            let gx = (tr + 2.0 * mr + br) - (tl + 2.0 * ml + bl);
            let gy = (bl + 2.0 * bc + br) - (tl + 2.0 * tc + tr);
            out[y * w + x] = gx.hypot(gy);
        }
    }
    normalize_map(&mut out, 0.95, 0.35, 1e-4);
    out
}

fn median_in_place(vals: &mut [f32]) -> f32 {
    if vals.is_empty() {
        return 0.0;
    }
    let mid = vals.len() / 2;
    let (_, val, _) = vals.select_nth_unstable_by(mid, f32::total_cmp);
    *val
}

fn border_chroma_pop(
    red: &[f32],
    green: &[f32],
    blue: &[f32],
    alpha: &[f32],
    width: usize,
    height: usize,
) -> Vec<f32> {
    let mut br = Vec::with_capacity((width + height) * 2);
    let mut bg = Vec::with_capacity((width + height) * 2);
    let mut bb = Vec::with_capacity((width + height) * 2);

    let mut push_if_opaque = |idx: usize| {
        if alpha[idx] > 0.5 {
            br.push(red[idx]);
            bg.push(green[idx]);
            bb.push(blue[idx]);
        }
    };

    for x in 0..width {
        push_if_opaque(x);
        if height > 1 {
            push_if_opaque((height - 1) * width + x);
        }
    }
    if height > 2 {
        for y in 1..(height - 1) {
            push_if_opaque(y * width);
            if width > 1 {
                push_if_opaque(y * width + (width - 1));
            }
        }
    }

    let pixels = width * height;
    let mut out = vec![0.0f32; pixels];
    if br.is_empty() {
        return out;
    }

    let mr = median_in_place(&mut br);
    let mg = median_in_place(&mut bg);
    let mb = median_in_place(&mut bb);

    for i in 0..pixels {
        if alpha[i] <= 1e-3 {
            continue;
        }
        let dr = red[i] - mr;
        let dg = green[i] - mg;
        let db = blue[i] - mb;
        out[i] = (dr * dr + dg * dg + db * db).sqrt();
    }
    normalize_map(&mut out, 0.98, 0.5, 0.05);
    out
}

fn work_dimensions(src_w: usize, src_h: usize) -> (usize, usize) {
    let max_dim = src_w.max(src_h);
    if max_dim <= WORK_MAX_DIM {
        return (src_w.max(1), src_h.max(1));
    }
    #[allow(clippy::cast_precision_loss)]
    let scale = WORK_MAX_DIM as f64 / max_dim as f64;
    #[allow(
        clippy::cast_precision_loss,
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss
    )]
    let ws = (src_w as f64 * scale).round().max(1.0) as usize;
    #[allow(
        clippy::cast_precision_loss,
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss
    )]
    let hs = (src_h as f64 * scale).round().max(1.0) as usize;
    (ws, hs)
}

/// Fused Tier-1 saliency importance map at aspect-preserving working resolution.
fn compute_importance_map(rgba: &[u8], src_w: usize, src_h: usize) -> (Vec<f32>, usize, usize) {
    let (ws, hs) = work_dimensions(src_w, src_h);
    let pixels = ws * hs;
    let sr_64 = spectral_residual_64(rgba, src_w, src_h);
    let (red, green, blue, alpha) = box_downsample_rgba(rgba, src_w, src_h, ws, hs);

    let mut luma = Vec::with_capacity(pixels);
    for i in 0..pixels {
        luma.push(rec709_luminance(red[i], green[i], blue[i]) * alpha[i]);
    }
    let edges = sobel_edge_map(&luma, ws, hs);
    let chroma = border_chroma_pop(&red, &green, &blue, &alpha, ws, hs);

    let mut importance = vec![0.0f32; pixels];
    #[allow(clippy::cast_precision_loss)]
    let inv_w = if ws > 1 { 1.0 / (ws - 1) as f32 } else { 0.0 };
    #[allow(clippy::cast_precision_loss)]
    let inv_h = if hs > 1 { 1.0 / (hs - 1) as f32 } else { 0.0 };

    for y in 0..hs {
        #[allow(clippy::cast_precision_loss)]
        let v = if hs > 1 { y as f32 * inv_h } else { 0.5 };
        for x in 0..ws {
            #[allow(clippy::cast_precision_loss)]
            let u = if ws > 1 { x as f32 * inv_w } else { 0.5 };
            let idx = y * ws + x;
            let sr = bilinear_sample(&sr_64, FFT_SIZE, FFT_SIZE, u, v);
            importance[idx] = (0.50 * sr + 0.28 * edges[idx] + 0.22 * chroma[idx]) * alpha[idx];
        }
    }

    (importance, ws, hs)
}

/// Summed-Area Table (integral image) over `f64` for drift-free `O(1)` rectangle queries.
struct Sat {
    stride: usize,
    data: Vec<f64>,
}

impl Sat {
    fn build(w: usize, h: usize, mut val: impl FnMut(usize, usize) -> f64) -> Self {
        let stride = w + 1;
        let mut data = vec![0.0f64; stride * (h + 1)];
        for y in 0..h {
            let mut row_sum = 0.0f64;
            for x in 0..w {
                row_sum += val(x, y);
                data[(y + 1) * stride + (x + 1)] = data[y * stride + (x + 1)] + row_sum;
            }
        }
        Self { stride, data }
    }

    #[inline]
    fn sum(&self, x0: usize, y0: usize, x1: usize, y1: usize) -> f64 {
        let s = self.stride;
        self.data[y1 * s + x1] - self.data[y0 * s + x1] - self.data[y1 * s + x0]
            + self.data[y0 * s + x0]
    }
}

/// Compute a `64x64` normalized `u8` saliency heatmap for UI overlay display.
pub fn compute_saliency_heatmap(rgba: &[u8], src_w: u32, src_h: u32) -> Vec<u8> {
    let sw = src_w as usize;
    let sh = src_h as usize;
    let expected = sw.checked_mul(sh).and_then(|v| v.checked_mul(4));
    if sw == 0 || sh == 0 || expected != Some(rgba.len()) {
        return vec![0u8; FFT_PIXELS];
    }

    let (importance, ws, hs) = compute_importance_map(rgba, sw, sh);
    let mut map = vec![0.0f32; FFT_PIXELS];
    let mut max_val = 0.0f32;
    #[allow(clippy::cast_precision_loss)]
    let denom = (FFT_SIZE - 1) as f32;
    for y in 0..FFT_SIZE {
        #[allow(clippy::cast_precision_loss)]
        let v = y as f32 / denom;
        for x in 0..FFT_SIZE {
            #[allow(clippy::cast_precision_loss)]
            let u = x as f32 / denom;
            let val = bilinear_sample(&importance, ws, hs, u, v);
            map[y * FFT_SIZE + x] = val;
            if val > max_val {
                max_val = val;
            }
        }
    }

    if max_val <= 1e-6 {
        return vec![0u8; FFT_PIXELS];
    }

    let inv = 255.0 / max_val;
    map.into_iter()
        .map(|v| {
            #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
            let b = (v * inv + 0.5).clamp(0.0, 255.0) as u8;
            b
        })
        .collect()
}

fn find_best_window(
    importance: &[f32],
    ws: usize,
    hs: usize,
    cw: usize,
    ch: usize,
) -> (usize, usize) {
    let sat_i = Sat::build(ws, hs, |x, y| f64::from(importance[y * ws + x]));
    #[allow(clippy::cast_precision_loss)]
    let sat_x = Sat::build(ws, hs, |x, y| {
        (x as f64 + 0.5) * f64::from(importance[y * ws + x])
    });
    #[allow(clippy::cast_precision_loss)]
    let sat_y = Sat::build(ws, hs, |x, y| {
        (y as f64 + 0.5) * f64::from(importance[y * ws + x])
    });

    let total_sum = sat_i.sum(0, 0, ws, hs);
    #[allow(clippy::cast_precision_loss)]
    let area = (cw * ch) as f64;
    let max_x = ws - cw;
    let max_y = hs - ch;

    let mut best_score = f64::NEG_INFINITY;
    let mut best_x = max_x / 2;
    let mut best_y = max_y / 2;

    for y in 0..=max_y {
        for x in 0..=max_x {
            let x1 = x + cw;
            let y1 = y + ch;
            let inside = sat_i.sum(x, y, x1, y1);
            let inside_mean = inside / area;
            let out_frac = if total_sum > 1e-9 {
                (total_sum - inside).max(0.0) / total_sum
            } else {
                0.0
            };

            let cut_penalty = window_cut_penalty(&sat_i, x, y, x1, y1, ws, hs, cw, ch);
            let balance = if inside > 1e-9 {
                #[allow(clippy::cast_precision_loss)]
                let rel_col = (sat_x.sum(x, y, x1, y1) / inside - x as f64) / cw as f64;
                #[allow(clippy::cast_precision_loss)]
                let rel_row = (sat_y.sum(x, y, x1, y1) / inside - y as f64) / ch as f64;
                let dx = rel_col - 0.5;
                let dy = rel_row - 0.5;
                1.0 - 2.0 * (dx * dx + dy * dy)
            } else {
                0.0
            };

            #[allow(clippy::cast_precision_loss)]
            let win_col = (x as f64 + cw as f64 * 0.5) / ws as f64 - 0.5;
            #[allow(clippy::cast_precision_loss)]
            let win_row = (y as f64 + ch as f64 * 0.5) / hs as f64 - 0.45;
            let center_bias =
                (-(win_col * win_col + win_row * win_row) / (2.0 * 0.45 * 0.45)).exp();

            let score = inside_mean - 0.35 * out_frac - 0.25 * cut_penalty
                + 0.08 * balance
                + 0.01 * center_bias;
            if score > best_score {
                best_score = score;
                best_x = x;
                best_y = y;
            }
        }
    }

    (best_x, best_y)
}

#[allow(clippy::too_many_arguments)]
fn window_cut_penalty(
    sat_i: &Sat,
    x: usize,
    y: usize,
    x1: usize,
    y1: usize,
    ws: usize,
    hs: usize,
    cw: usize,
    ch: usize,
) -> f64 {
    let mut cut_sum = 0.0f64;
    let mut cut_len = 0.0f64;
    #[allow(clippy::cast_precision_loss)]
    let height_f = ch as f64;
    #[allow(clippy::cast_precision_loss)]
    let width_f = cw as f64;
    if x > 0 {
        cut_sum += sat_i.sum(x, y, x + 1, y1);
        cut_len += height_f;
    }
    if x1 < ws {
        cut_sum += sat_i.sum(x1 - 1, y, x1, y1);
        cut_len += height_f;
    }
    if y > 0 {
        cut_sum += sat_i.sum(x, y, x1, y + 1);
        cut_len += width_f;
    }
    if y1 < hs {
        cut_sum += sat_i.sum(x, y1 - 1, x1, y1);
        cut_len += width_f;
    }
    if cut_len > 0.0 {
        cut_sum / cut_len
    } else {
        0.0
    }
}

/// Find the optimal `[x, y, w, h]` crop rectangle for the requested aspect ratio.
pub fn suggest_smart_crop(
    rgba: &[u8],
    src_w: u32,
    src_h: u32,
    target_w: u32,
    target_h: u32,
) -> [u32; 4] {
    let sw = src_w as usize;
    let sh = src_h as usize;
    let expected = sw.checked_mul(sh).and_then(|v| v.checked_mul(4));
    if sw == 0 || sh == 0 {
        return [0, 0, 0, 0];
    }
    if target_w == 0 || target_h == 0 || expected != Some(rgba.len()) {
        return [0, 0, src_w, src_h];
    }

    let target_aspect = f64::from(target_w) / f64::from(target_h);
    let src_aspect = f64::from(src_w) / f64::from(src_h);
    if !target_aspect.is_finite()
        || target_aspect <= 0.0
        || (src_aspect - target_aspect).abs() <= 1e-6
    {
        return [0, 0, src_w, src_h];
    }

    let (crop_w, crop_h) = if src_aspect > target_aspect {
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        let cw = (f64::from(src_h) * target_aspect).round() as u32;
        (cw.clamp(1, src_w), src_h)
    } else {
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        let ch = (f64::from(src_w) / target_aspect).round() as u32;
        (src_w, ch.clamp(1, src_h))
    };

    if crop_w == src_w && crop_h == src_h {
        return [0, 0, src_w, src_h];
    }

    let (importance, ws, hs) = compute_importance_map(rgba, sw, sh);
    #[allow(
        clippy::cast_precision_loss,
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss
    )]
    let cw = ((f64::from(crop_w) / f64::from(src_w)) * ws as f64)
        .round()
        .clamp(1.0, ws as f64) as usize;
    #[allow(
        clippy::cast_precision_loss,
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss
    )]
    let ch = ((f64::from(crop_h) / f64::from(src_h)) * hs as f64)
        .round()
        .clamp(1.0, hs as f64) as usize;

    let (best_x, best_y) = find_best_window(&importance, ws, hs, cw, ch);
    let max_x = ws - cw;
    let max_y = hs - ch;

    let out_x = if crop_w == src_w || max_x == 0 {
        0
    } else {
        #[allow(clippy::cast_precision_loss)]
        let fx = (best_x as f64 / max_x as f64) * f64::from(src_w - crop_w);
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        {
            (fx.round() as u32).min(src_w - crop_w)
        }
    };
    let out_y = if crop_h == src_h || max_y == 0 {
        0
    } else {
        #[allow(clippy::cast_precision_loss)]
        let fy = (best_y as f64 / max_y as f64) * f64::from(src_h - crop_h);
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        {
            (fy.round() as u32).min(src_h - crop_h)
        }
    };

    [out_x, out_y, crop_w, crop_h]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fft_64x64_round_trip_error_below_1e4() {
        let mut orig_re = vec![0.0f32; FFT_PIXELS];
        let mut orig_im = vec![0.0f32; FFT_PIXELS];
        for y in 0..FFT_SIZE {
            for x in 0..FFT_SIZE {
                let i = y * FFT_SIZE + x;
                #[allow(clippy::cast_precision_loss)]
                {
                    orig_re[i] = f32::midpoint((x as f32 * 0.37).sin(), (y as f32 * 0.23).cos());
                    orig_im[i] = ((x as f32 * 0.11).cos() - (y as f32 * 0.41).sin()) * 0.25;
                }
            }
        }
        let mut re = orig_re.clone();
        let mut im = orig_im.clone();
        fft_2d(&mut re, &mut im, FFT_SIZE, false);
        fft_2d(&mut re, &mut im, FFT_SIZE, true);

        let max_err = re
            .iter()
            .zip(orig_re.iter())
            .chain(im.iter().zip(orig_im.iter()))
            .map(|(a, b)| (a - b).abs())
            .fold(0.0f32, f32::max);
        assert!(
            max_err < 1e-4,
            "FFT round-trip max error too high: {max_err}"
        );
    }

    #[test]
    fn smart_crop_centers_on_off_center_salient_subject() {
        let (w, h) = (256usize, 128usize);
        let mut rgba = vec![0u8; w * h * 4];
        // Uniform dark slate background.
        for px in rgba.as_chunks_mut::<4>().0 {
            px.copy_from_slice(&[20, 24, 30, 255]);
        }
        // Bright salient subject placed far right (x in 192..224, center = 208).
        for y in 40..88 {
            for x in 192..224 {
                let i = (y * w + x) * 4;
                rgba[i] = 255;
                rgba[i + 1] = 220;
                rgba[i + 2] = 60;
                rgba[i + 3] = 255;
            }
        }

        let crop = suggest_smart_crop(&rgba, 256, 128, 1, 1);
        assert_eq!(crop[2], 128);
        assert_eq!(crop[3], 128);
        assert_eq!(crop[1], 0);
        // Rightmost valid 128x128 crop spans [128, 256]; subject [192, 224] must be fully contained.
        assert!(
            crop[0] >= 112 && crop[0] <= 128,
            "expected right-aligned crop containing subject at x=192..224, got {crop:?}"
        );
    }

    #[test]
    fn smart_crop_handles_off_center_subject_in_wide_panoramic_frame() {
        let (w, h) = (320usize, 80usize);
        let mut rgba = vec![0u8; w * h * 4];
        for px in rgba.as_chunks_mut::<4>().0 {
            px.copy_from_slice(&[18, 20, 26, 255]);
        }
        // Salient subject centered around x = 220.
        for y in 20..60 {
            for x in 204..236 {
                let i = (y * w + x) * 4;
                rgba[i] = 255;
                rgba[i + 1] = 90;
                rgba[i + 2] = 70;
                rgba[i + 3] = 255;
            }
        }
        let crop = suggest_smart_crop(&rgba, 320, 80, 1, 1);
        let crop_center = f64::from(crop[0]) + f64::from(crop[2]) * 0.5;
        assert!(
            (crop_center - 220.0).abs() <= 16.0,
            "expected crop center near 220, got {crop_center} (crop={crop:?})"
        );
    }

    #[test]
    fn heatmap_has_expected_size_and_normalized_bounds() {
        let (w, h) = (128usize, 96usize);
        let mut rgba = vec![0u8; w * h * 4];
        for px in rgba.as_chunks_mut::<4>().0 {
            px.copy_from_slice(&[30, 30, 35, 255]);
        }
        for y in 30..60 {
            for x in 20..50 {
                let i = (y * w + x) * 4;
                rgba[i] = 240;
                rgba[i + 1] = 240;
                rgba[i + 2] = 240;
                rgba[i + 3] = 255;
            }
        }
        let hm = compute_saliency_heatmap(&rgba, 128, 96);
        assert_eq!(hm.len(), FFT_PIXELS);
        assert_eq!(hm.iter().copied().max(), Some(255));
        assert!(hm.iter().copied().min().unwrap_or(255) < 255);
    }

    #[test]
    fn handles_empty_tiny_flat_and_extreme_aspect_inputs() {
        let empty: Vec<u8> = Vec::new();
        assert_eq!(suggest_smart_crop(&empty, 0, 0, 1, 1), [0, 0, 0, 0]);
        assert_eq!(
            compute_saliency_heatmap(&empty, 0, 0),
            vec![0u8; FFT_PIXELS]
        );

        let one = [128u8, 128, 128, 255];
        assert_eq!(suggest_smart_crop(&one, 1, 1, 16, 9), [0, 0, 1, 1]);
        assert_eq!(compute_saliency_heatmap(&one, 1, 1).len(), FFT_PIXELS);

        // Flat image: no panics and valid in-bounds crop.
        let flat = vec![100u8; 64 * 32 * 4];
        let c = suggest_smart_crop(&flat, 64, 32, 1, 1);
        assert!(c[0] + c[2] <= 64 && c[1] + c[3] <= 32 && c[2] == 32 && c[3] == 32);

        // Extreme aspect ratio (1000:1) on small image.
        let c_ext = suggest_smart_crop(&flat, 64, 32, 1000, 1);
        assert!(c_ext[2] == 64 && c_ext[3] >= 1 && c_ext[1] + c_ext[3] <= 32);
    }
}
