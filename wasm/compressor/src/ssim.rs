//! Perceptual quality metrics:
//! - Fast 8x8 luma SSIM (`compute_ssim`) + per-tile heatmap (`compute_ssim_heatmap`)
//! - Exact Wang et al. (2003) 5-scale MS-SSIM (`compute_ms_ssim`):
//!   weights `[0.0448, 0.2856, 0.3001, 0.2363, 0.1333]`,
//!   separable 11x11 Gaussian window (`sigma = 1.5`),
//!   iterative 2x2 low-pass filter + 2x downsample,
//!   and separate `l_M`, `c_j`, `s_j` terms.

use crate::color::bt709_luma_u8;

const FAST_WINDOW: usize = 8;
const GAUSS_SIZE: usize = 11;
const GAUSS_SIGMA: f64 = 1.5;
const C1: f64 = (0.01 * 255.0) * (0.01 * 255.0); // 6.5025
const C2: f64 = (0.03 * 255.0) * (0.03 * 255.0); // 58.5225
const C3: f64 = C2 / 2.0; // 29.26125
const MS_WEIGHTS: [f64; 5] = [0.0448, 0.2856, 0.3001, 0.2363, 0.1333];

fn to_luma_f64(rgba: &[u8], npx: usize) -> Vec<f64> {
    let mut out = Vec::with_capacity(npx);
    for px in rgba.as_chunks::<4>().0.iter().take(npx) {
        out.push(f64::from(bt709_luma_u8(px[0], px[1], px[2])));
    }
    out
}

fn ssim_from_moments(sa: f64, sb: f64, sa2: f64, sb2: f64, sab: f64, inv_n: f64) -> f64 {
    let mu_a = sa * inv_n;
    let mu_b = sb * inv_n;
    let var_x = (sa2 * inv_n - mu_a * mu_a).max(0.0);
    let var_y = (sb2 * inv_n - mu_b * mu_b).max(0.0);
    let cov_xy = sab * inv_n - mu_a * mu_b;
    ((2.0 * mu_a * mu_b + C1) * (2.0 * cov_xy + C2))
        / ((mu_a * mu_a + mu_b * mu_b + C1) * (var_x + var_y + C2))
}

/// Fast luminance SSIM in `[0.0, 1.0]` using 8x8 blocks (whole-image fallback if `< 8px`).
#[must_use]
pub fn compute_ssim(img_a: &[u8], img_b: &[u8], w: usize, h: usize) -> f32 {
    let Some(npx) = w.checked_mul(h) else {
        return 0.0;
    };
    let Some(expected) = npx.checked_mul(4) else {
        return 0.0;
    };
    if npx == 0 || img_a.len() != expected || img_b.len() != expected {
        return 0.0;
    }

    let lum_a = to_luma_f64(img_a, npx);
    let lum_b = to_luma_f64(img_b, npx);

    let blocks_h = h / FAST_WINDOW;
    let blocks_w = w / FAST_WINDOW;
    if blocks_h == 0 || blocks_w == 0 {
        let mut sa = 0.0;
        let mut sb = 0.0;
        let mut sa2 = 0.0;
        let mut sb2 = 0.0;
        let mut sab = 0.0;
        for i in 0..npx {
            let a = lum_a[i];
            let b = lum_b[i];
            sa += a;
            sb += b;
            sa2 += a * a;
            sb2 += b * b;
            sab += a * b;
        }
        #[allow(clippy::cast_precision_loss, clippy::cast_possible_truncation)]
        return ssim_from_moments(sa, sb, sa2, sb2, sab, 1.0 / npx as f64).clamp(0.0, 1.0) as f32;
    }

    let mut sum_ssim = 0.0_f64;
    let mut count = 0u64;
    #[allow(clippy::cast_precision_loss)]
    let inv_n = 1.0 / (FAST_WINDOW * FAST_WINDOW) as f64;
    for by in 0..blocks_h {
        for bx in 0..blocks_w {
            let mut sa = 0.0;
            let mut sb = 0.0;
            let mut sa2 = 0.0;
            let mut sb2 = 0.0;
            let mut sab = 0.0;
            for dy in 0..FAST_WINDOW {
                let row = (by * FAST_WINDOW + dy) * w + bx * FAST_WINDOW;
                for dx in 0..FAST_WINDOW {
                    let a = lum_a[row + dx];
                    let b = lum_b[row + dx];
                    sa += a;
                    sb += b;
                    sa2 += a * a;
                    sb2 += b * b;
                    sab += a * b;
                }
            }
            sum_ssim += ssim_from_moments(sa, sb, sa2, sb2, sab, inv_n);
            count += 1;
        }
    }
    #[allow(clippy::cast_precision_loss, clippy::cast_possible_truncation)]
    {
        (sum_ssim / count as f64).clamp(0.0, 1.0) as f32
    }
}

/// Computes per-block SSIM heatmap scores row-major in `[0.0, 1.0]`.
#[must_use]
pub fn compute_ssim_heatmap(
    img_a: &[u8],
    img_b: &[u8],
    w: usize,
    h: usize,
    block_size: usize,
) -> Vec<f32> {
    let Some(npx) = w.checked_mul(h) else {
        return Vec::new();
    };
    let Some(expected) = npx.checked_mul(4) else {
        return Vec::new();
    };
    if npx == 0 || img_a.len() != expected || img_b.len() != expected {
        return Vec::new();
    }
    let bsize = block_size.clamp(4, 32);
    let lum_a = to_luma_f64(img_a, npx);
    let lum_b = to_luma_f64(img_b, npx);

    let blocks_w = w.div_ceil(bsize);
    let blocks_h = h.div_ceil(bsize);
    let mut heatmap = Vec::with_capacity(blocks_w * blocks_h);

    for by in 0..blocks_h {
        let y0 = by * bsize;
        let y1 = (y0 + bsize).min(h);
        for bx in 0..blocks_w {
            let x0 = bx * bsize;
            let x1 = (x0 + bsize).min(w);
            let mut sa = 0.0;
            let mut sb = 0.0;
            let mut sa2 = 0.0;
            let mut sb2 = 0.0;
            let mut sab = 0.0;
            for y in y0..y1 {
                let row = y * w;
                for x in x0..x1 {
                    let a = lum_a[row + x];
                    let b = lum_b[row + x];
                    sa += a;
                    sb += b;
                    sa2 += a * a;
                    sb2 += b * b;
                    sab += a * b;
                }
            }
            let n = (x1 - x0) * (y1 - y0);
            #[allow(clippy::cast_precision_loss, clippy::cast_possible_truncation)]
            let score =
                ssim_from_moments(sa, sb, sa2, sb2, sab, 1.0 / n as f64).clamp(0.0, 1.0) as f32;
            heatmap.push(score);
        }
    }
    heatmap
}

fn gaussian_kernel_1d() -> [f64; GAUSS_SIZE] {
    let mut k = [0.0_f64; GAUSS_SIZE];
    let half = 5_i32;
    let denom = 2.0 * GAUSS_SIGMA * GAUSS_SIGMA;
    let mut sum = 0.0;
    for (i, slot) in k.iter_mut().enumerate() {
        #[allow(clippy::cast_possible_truncation, clippy::cast_possible_wrap)]
        let d = f64::from(i as i32 - half);
        let v = (-(d * d) / denom).exp();
        *slot = v;
        sum += v;
    }
    for slot in &mut k {
        *slot /= sum;
    }
    k
}

/// Separable valid-mode Gaussian convolution (`out` has dims `(w - 10) x (h - 10)`).
fn gaussian_blur_valid(
    src: &[f64],
    w: usize,
    h: usize,
    kernel: &[f64; GAUSS_SIZE],
    horiz_buf: &mut Vec<f64>,
    out: &mut Vec<f64>,
) {
    let ow = w - (GAUSS_SIZE - 1);
    let oh = h - (GAUSS_SIZE - 1);
    horiz_buf.clear();
    horiz_buf.resize(ow * h, 0.0);
    for y in 0..h {
        let srow = y * w;
        let hrow = y * ow;
        for x in 0..ow {
            let mut acc = 0.0;
            for (i, &kw) in kernel.iter().enumerate() {
                acc += src[srow + x + i] * kw;
            }
            horiz_buf[hrow + x] = acc;
        }
    }
    out.clear();
    out.resize(ow * oh, 0.0);
    for y in 0..oh {
        let orow = y * ow;
        for x in 0..ow {
            let mut acc = 0.0;
            for (i, &kw) in kernel.iter().enumerate() {
                acc += horiz_buf[(y + i) * ow + x] * kw;
            }
            out[orow + x] = acc;
        }
    }
}

/// Computes mean `(l, c, s)` at one scale using Wang et al. (2003) eqs. (1)-(3).
fn scale_lcs_stats(
    img_x: &[f64],
    img_y: &[f64],
    width: usize,
    height: usize,
    kernel: &[f64; GAUSS_SIZE],
    scratch: &mut [Vec<f64>; 7],
) -> (f64, f64, f64) {
    let total = width * height;
    let [mu_x, mu_y, sq_x, sq_y, prod_xy, tmp, cov_buf] = scratch;
    sq_x.clear();
    sq_y.clear();
    prod_xy.clear();
    sq_x.reserve(total);
    sq_y.reserve(total);
    prod_xy.reserve(total);
    for i in 0..total {
        sq_x.push(img_x[i] * img_x[i]);
        sq_y.push(img_y[i] * img_y[i]);
        prod_xy.push(img_x[i] * img_y[i]);
    }

    gaussian_blur_valid(img_x, width, height, kernel, tmp, mu_x);
    gaussian_blur_valid(img_y, width, height, kernel, tmp, mu_y);

    let ow = width - (GAUSS_SIZE - 1);
    let oh = height - (GAUSS_SIZE - 1);
    let out_len = ow * oh;

    let mut blur_sq_x = vec![0.0_f64; out_len];
    let mut blur_sq_y = vec![0.0_f64; out_len];
    gaussian_blur_valid(sq_x, width, height, kernel, tmp, &mut blur_sq_x);
    gaussian_blur_valid(sq_y, width, height, kernel, tmp, &mut blur_sq_y);
    gaussian_blur_valid(prod_xy, width, height, kernel, tmp, cov_buf);

    let mut sum_l = 0.0;
    let mut sum_c = 0.0;
    let mut sum_s = 0.0;
    for i in 0..out_len {
        let mx = mu_x[i];
        let my = mu_y[i];
        let var_x = (blur_sq_x[i] - mx * mx).max(0.0);
        let var_y = (blur_sq_y[i] - my * my).max(0.0);
        let std_x = var_x.sqrt();
        let std_y = var_y.sqrt();
        let cov_xy = cov_buf[i] - mx * my;

        sum_l += (2.0 * mx * my + C1) / (mx * mx + my * my + C1);
        sum_c += (2.0 * std_x * std_y + C2) / (var_x + var_y + C2);
        sum_s += (cov_xy + C3) / (std_x * std_y + C3);
    }

    #[allow(clippy::cast_precision_loss)]
    let inv = 1.0 / out_len as f64;
    (
        (sum_l * inv).clamp(0.0, 1.0),
        (sum_c * inv).clamp(0.0, 1.0),
        (sum_s * inv).clamp(0.0, 1.0),
    )
}

/// Wang et al. (2003) iterative low-pass 2x2 filter + 2x downsample.
fn downsample_lpf_2x(src: &[f64], w: usize, h: usize) -> (Vec<f64>, usize, usize) {
    let nw = w / 2;
    let nh = h / 2;
    let mut out = Vec::with_capacity(nw * nh);
    for ny in 0..nh {
        let r0 = (ny * 2) * w;
        let r1 = r0 + w;
        for nx in 0..nw {
            let x0 = nx * 2;
            out.push(0.25 * (src[r0 + x0] + src[r0 + x0 + 1] + src[r1 + x0] + src[r1 + x0 + 1]));
        }
    }
    (out, nw, nh)
}

/// Exact Wang et al. (2003) 5-scale MS-SSIM (`[0.0448, 0.2856, 0.3001, 0.2363, 0.1333]`).
///
/// If an image is smaller than `176x176`, computes as many valid 11x11 Gaussian scales
/// (`1..=5`) as fit and renormalizes their weights to sum to `1.0`. Images smaller than
/// `11x11` fall back to `compute_ssim`.
#[must_use]
pub fn compute_ms_ssim(img_a: &[u8], img_b: &[u8], w: usize, h: usize) -> f32 {
    let Some(npx) = w.checked_mul(h) else {
        return 0.0;
    };
    let Some(expected) = npx.checked_mul(4) else {
        return 0.0;
    };
    if npx == 0 || img_a.len() != expected || img_b.len() != expected {
        return 0.0;
    }
    if w < GAUSS_SIZE || h < GAUSS_SIZE {
        return compute_ssim(img_a, img_b, w, h);
    }

    let kernel = gaussian_kernel_1d();
    let mut cur_a = to_luma_f64(img_a, npx);
    let mut cur_b = to_luma_f64(img_b, npx);
    let mut cur_w = w;
    let mut cur_h = h;
    let mut scratch: [Vec<f64>; 7] = std::array::from_fn(|_| Vec::new());

    let mut scale_stats: Vec<(f64, f64, f64)> = Vec::with_capacity(5);
    for scale in 0..5 {
        if cur_w < GAUSS_SIZE || cur_h < GAUSS_SIZE {
            break;
        }
        scale_stats.push(scale_lcs_stats(
            &cur_a,
            &cur_b,
            cur_w,
            cur_h,
            &kernel,
            &mut scratch,
        ));
        if scale < 4 {
            let (na, nw, nh) = downsample_lpf_2x(&cur_a, cur_w, cur_h);
            let (nb, _, _) = downsample_lpf_2x(&cur_b, cur_w, cur_h);
            cur_a = na;
            cur_b = nb;
            cur_w = nw;
            cur_h = nh;
        }
    }

    let used = scale_stats.len();
    if used == 0 {
        return compute_ssim(img_a, img_b, w, h);
    }

    let weight_sum: f64 = MS_WEIGHTS[..used].iter().sum();
    let inv_w = if used == 5 { 1.0 } else { 1.0 / weight_sum };
    let mut prod = 1.0_f64;

    for (j, &(l, c, s)) in scale_stats.iter().enumerate() {
        let wj = MS_WEIGHTS[j] * inv_w;
        prod *= c.powf(wj) * s.powf(wj);
        if j + 1 == used {
            prod *= l.powf(wj);
        }
    }

    #[allow(clippy::cast_possible_truncation)]
    {
        prod.clamp(0.0, 1.0) as f32
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn synthetic_photo(width: usize, height: usize) -> Vec<u8> {
        let mut rgba = Vec::with_capacity(width * height * 4);
        for y in 0..height {
            for x in 0..width {
                #[allow(clippy::cast_precision_loss)]
                let xf = x as f32 / width as f32;
                #[allow(clippy::cast_precision_loss)]
                let yf = y as f32 / height as f32;
                let wave = ((xf * 18.0).sin() * (yf * 14.0).cos() * 0.5 + 0.5) * 180.0;
                #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                let red = (wave + xf * 70.0).clamp(0.0, 255.0) as u8;
                #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                let green = (wave * 0.9 + yf * 60.0).clamp(0.0, 255.0) as u8;
                #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                let blue = (220.0 - wave * 0.6).clamp(0.0, 255.0) as u8;
                rgba.extend_from_slice(&[red, green, blue, 255]);
            }
        }
        rgba
    }

    fn add_noise(src: &[u8], amp: i16) -> Vec<u8> {
        let mut seed = 0x9e37_79b9_u32;
        let mut out = src.to_vec();
        for px in out.as_chunks_mut::<4>().0 {
            seed ^= seed << 13;
            seed ^= seed >> 17;
            seed ^= seed << 5;
            #[allow(clippy::cast_possible_truncation, clippy::cast_possible_wrap)]
            let n = ((seed as i32) % (i32::from(amp) * 2 + 1)) - i32::from(amp);
            for ch in &mut px[..3] {
                #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                {
                    *ch = (i32::from(*ch) + n).clamp(0, 255) as u8;
                }
            }
        }
        out
    }

    #[test]
    fn ms_ssim_five_scale_identical_and_monotonic_degradation() {
        // 192x192 exercises all 5 Wang et al. (2003) scales (>= 176px).
        let img = synthetic_photo(192, 192);
        let s_same = compute_ms_ssim(&img, &img, 192, 192);
        assert!((s_same - 1.0).abs() < 1e-5, "expected 1.0, got {s_same}");

        let n1 = add_noise(&img, 4);
        let n2 = add_noise(&img, 16);
        let n3 = add_noise(&img, 48);
        let s1 = compute_ms_ssim(&img, &n1, 192, 192);
        let s2 = compute_ms_ssim(&img, &n2, 192, 192);
        let s3 = compute_ms_ssim(&img, &n3, 192, 192);
        assert!(
            s_same > s1 && s1 > s2 && s2 > s3,
            "scores: {s_same} {s1} {s2} {s3}"
        );

        // Symmetry check.
        let rev = compute_ms_ssim(&n2, &img, 192, 192);
        assert!((s2 - rev).abs() < 1e-5);
    }

    #[test]
    fn ms_ssim_handles_tiny_and_empty_images_without_false_one() {
        assert!((compute_ms_ssim(&[], &[], 0, 0) - 0.0).abs() < f32::EPSILON);

        let a = [20u8, 20, 20, 255].repeat(25); // 5x5
        let b = [200u8, 200, 200, 255].repeat(25);
        assert!(compute_ms_ssim(&a, &b, 5, 5) < 0.5);
        assert!((compute_ms_ssim(&a, &a, 5, 5) - 1.0).abs() < 1e-5);

        let c = synthetic_photo(32, 32);
        let d = add_noise(&c, 25);
        assert!(compute_ms_ssim(&c, &d, 32, 32) < 0.95);
    }

    #[test]
    fn weights_sum_to_one() {
        let sum: f64 = MS_WEIGHTS.iter().sum();
        assert!((sum - 1.0).abs() < 1e-4);
    }
}
