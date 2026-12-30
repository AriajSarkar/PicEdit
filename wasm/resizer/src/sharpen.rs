// Adaptive luminance-only Unsharp Mask (USM) in linear-light space.
//
// Applies subtle, scale-aware sharpening only after downscaling, using:
// - Rec.709 luminance multiplicative scaling to avoid chroma fringes
// - Alpha-weighted Gaussian blur on transparent images to avoid dark borders
// - Coring threshold to leave smooth gradients/skin/noise untouched
// - Delta clamp to prevent ringing halos

use crate::color::rec709_luminance;
use crate::resample::Filter;

const BLUR_RADIUS: usize = 2;
const BLUR_TAPS: usize = BLUR_RADIUS * 2 + 1;
const CORING_THRESHOLD: f32 = 0.008;
const MAX_LUMA_DELTA: f32 = 0.12;
const MIN_SCALE_RATIO: f32 = 1.25;

/// Compute scale-aware USM amount for the given downscale ratio and filter.
///
/// Returns `0.0` when not meaningfully downscaling (`downscale_ratio <= 1.25`).
pub fn auto_sharpen_amount(downscale_ratio: f32, filter: Filter) -> f32 {
    if !downscale_ratio.is_finite() || downscale_ratio <= MIN_SCALE_RATIO {
        return 0.0;
    }
    let base = (0.18 + 0.12 * downscale_ratio.log2()).clamp(0.15, 0.45);
    let kernel_factor = match filter {
        Filter::Lanczos3 => 0.65,
        Filter::CatmullRom => 0.75,
        Filter::Mitchell => 1.0,
        Filter::Bilinear => 1.15,
    };
    base * kernel_factor
}

/// Compute scale-aware Gaussian blur sigma for USM.
pub fn auto_sharpen_sigma(downscale_ratio: f32) -> f32 {
    if !downscale_ratio.is_finite() || downscale_ratio <= 1.0 {
        return 0.45;
    }
    (0.35 + 0.15 * downscale_ratio.log2()).clamp(0.45, 0.9)
}

fn gaussian_kernel_5(sigma: f32) -> [f32; BLUR_TAPS] {
    let s = sigma.max(0.1);
    let inv_two_s2 = 1.0 / (2.0 * s * s);
    let mut k = [0.0f32; BLUR_TAPS];
    let mut sum = 0.0f32;
    for (i, slot) in k.iter_mut().enumerate() {
        #[allow(clippy::cast_precision_loss)]
        let d = i as f32 - BLUR_RADIUS as f32;
        let w = (-d * d * inv_two_s2).exp();
        *slot = w;
        sum += w;
    }
    if sum > 0.0 {
        let inv = 1.0 / sum;
        for slot in &mut k {
            *slot *= inv;
        }
    }
    k
}

#[inline]
fn clamp_coord(i: isize, max_exclusive: usize) -> usize {
    #[allow(clippy::cast_possible_wrap)]
    let max_idx = (max_exclusive.saturating_sub(1)) as isize;
    #[allow(clippy::cast_sign_loss)]
    let c = i.clamp(0, max_idx) as usize;
    c
}

#[inline]
fn apply_luma_scale(r: &mut f32, g: &mut f32, b: &mut f32, y: f32, y_blur: f32, amount: f32) {
    let diff = y - y_blur;
    if diff.abs() < CORING_THRESHOLD || y <= 1e-4 {
        return;
    }
    let delta = (diff * amount).clamp(-MAX_LUMA_DELTA, MAX_LUMA_DELTA);
    let scale = ((y + delta) / y).clamp(0.5, 1.5);
    *r = (*r * scale).clamp(0.0, 1.0);
    *g = (*g * scale).clamp(0.0, 1.0);
    *b = (*b * scale).clamp(0.0, 1.0);
}

/// Apply luminance-only USM in-place to an opaque linear-light RGB (`3 * width * height`) buffer.
pub fn apply_unsharp_mask_linear_rgb(
    buf: &mut [f32],
    width: usize,
    height: usize,
    amount: f32,
    sigma: f32,
) {
    let Some(pixel_count) = width.checked_mul(height) else {
        return;
    };
    if amount <= 1e-4 || width < 3 || height < 3 || buf.len() != pixel_count * 3 {
        return;
    }

    let kernel = gaussian_kernel_5(sigma);
    let mut luma = Vec::with_capacity(pixel_count);
    for px in buf.as_chunks::<3>().0 {
        luma.push(rec709_luminance(px[0], px[1], px[2]));
    }

    let mut horiz = vec![0.0f32; pixel_count];
    for y in 0..height {
        let row = y * width;
        #[allow(clippy::cast_possible_wrap)]
        for x in 0..width {
            let mut acc = 0.0f32;
            for (t, &kw) in kernel.iter().enumerate() {
                let sx = clamp_coord(x as isize + t as isize - BLUR_RADIUS as isize, width);
                acc += luma[row + sx] * kw;
            }
            horiz[row + x] = acc;
        }
    }

    for y in 0..height {
        let row = y * width;
        #[allow(clippy::cast_possible_wrap)]
        for x in 0..width {
            let mut y_blur = 0.0f32;
            for (t, &kw) in kernel.iter().enumerate() {
                let sy = clamp_coord(y as isize + t as isize - BLUR_RADIUS as isize, height);
                y_blur += horiz[sy * width + x] * kw;
            }
            let idx = (row + x) * 3;
            let lum = luma[row + x];
            let (mut red, mut green, mut blue) = (buf[idx], buf[idx + 1], buf[idx + 2]);
            apply_luma_scale(&mut red, &mut green, &mut blue, lum, y_blur, amount);
            buf[idx] = red;
            buf[idx + 1] = green;
            buf[idx + 2] = blue;
        }
    }
}

/// Apply alpha-aware luminance-only USM in-place to a straight linear-light RGBA (`4 * width * height`) buffer.
pub fn apply_unsharp_mask_linear_rgba(
    buf: &mut [f32],
    width: usize,
    height: usize,
    amount: f32,
    sigma: f32,
) {
    let Some(pixel_count) = width.checked_mul(height) else {
        return;
    };
    if amount <= 1e-4 || width < 3 || height < 3 || buf.len() != pixel_count * 4 {
        return;
    }

    let kernel = gaussian_kernel_5(sigma);
    let mut luma = Vec::with_capacity(pixel_count);
    let mut alpha = Vec::with_capacity(pixel_count);
    for px in buf.as_chunks::<4>().0 {
        luma.push(rec709_luminance(px[0], px[1], px[2]));
        alpha.push(px[3]);
    }

    let mut horiz_luma = vec![0.0f32; pixel_count];
    let mut horiz_weight = vec![0.0f32; pixel_count];
    for y in 0..height {
        let row = y * width;
        #[allow(clippy::cast_possible_wrap)]
        for x in 0..width {
            let mut ya = 0.0f32;
            let mut wa = 0.0f32;
            for (t, &kw) in kernel.iter().enumerate() {
                let sx = clamp_coord(x as isize + t as isize - BLUR_RADIUS as isize, width);
                let idx = row + sx;
                let alpha_px = alpha[idx];
                ya += luma[idx] * alpha_px * kw;
                wa += alpha_px * kw;
            }
            horiz_luma[row + x] = ya;
            horiz_weight[row + x] = wa;
        }
    }

    for y in 0..height {
        let row = y * width;
        #[allow(clippy::cast_possible_wrap)]
        for x in 0..width {
            if alpha[row + x] <= 1e-3 {
                continue;
            }
            let mut ya = 0.0f32;
            let mut wa = 0.0f32;
            for (t, &kw) in kernel.iter().enumerate() {
                let sy = clamp_coord(y as isize + t as isize - BLUR_RADIUS as isize, height);
                let idx = sy * width + x;
                ya += horiz_luma[idx] * kw;
                wa += horiz_weight[idx] * kw;
            }
            if wa <= 1e-4 {
                continue;
            }
            let idx = (row + x) * 4;
            let lum = luma[row + x];
            let (mut red, mut green, mut blue) = (buf[idx], buf[idx + 1], buf[idx + 2]);
            apply_luma_scale(&mut red, &mut green, &mut blue, lum, ya / wa, amount);
            buf[idx] = red;
            buf[idx + 1] = green;
            buf[idx + 2] = blue;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auto_sharpen_skips_upscale_and_mild_scale() {
        assert_eq!(auto_sharpen_amount(0.5, Filter::Lanczos3), 0.0);
        assert_eq!(auto_sharpen_amount(1.0, Filter::Mitchell), 0.0);
        assert_eq!(auto_sharpen_amount(1.25, Filter::Bilinear), 0.0);
        assert!(auto_sharpen_amount(2.0, Filter::Mitchell) > 0.0);
        assert!(
            auto_sharpen_amount(2.0, Filter::Lanczos3) < auto_sharpen_amount(2.0, Filter::Mitchell)
        );
    }

    #[test]
    fn coring_preserves_flat_and_gentle_gradients() {
        let (w, h) = (8, 8);
        let mut buf = vec![0.4f32; w * h * 3];
        apply_unsharp_mask_linear_rgb(&mut buf, w, h, 0.4, 0.6);
        assert!(buf.iter().all(|&v| (v - 0.4).abs() < 1e-6));
    }

    #[test]
    fn sharpens_step_edge_without_chroma_fringe() {
        let (w, h) = (8, 4);
        let mut buf = vec![0.0f32; w * h * 3];
        for y in 0..h {
            for x in 0..w {
                let idx = (y * w + x) * 3;
                let v = if x < 4 { 0.2 } else { 0.8 };
                buf[idx] = v;
                buf[idx + 1] = 0.0;
                buf[idx + 2] = 0.0;
            }
        }
        apply_unsharp_mask_linear_rgb(&mut buf, w, h, 0.4, 0.6);
        let left_edge = buf[3 * 3];
        let right_edge = buf[4 * 3];
        assert!(
            left_edge < 0.2,
            "expected darker dark side, got {left_edge}"
        );
        assert!(
            right_edge > 0.8,
            "expected brighter bright side, got {right_edge}"
        );
        // Multiplicative luma scaling keeps pure-red G/B channels strictly zero.
        for px in buf.as_chunks::<3>().0 {
            assert_eq!(px[1], 0.0);
            assert_eq!(px[2], 0.0);
        }
    }

    #[test]
    fn alpha_aware_usm_avoids_halo_against_transparent_border() {
        let (w, h) = (8, 8);
        let mut buf = vec![0.0f32; w * h * 4];
        for y in 0..h {
            for x in 4..w {
                let idx = (y * w + x) * 4;
                buf[idx] = 0.5;
                buf[idx + 1] = 0.5;
                buf[idx + 2] = 0.5;
                buf[idx + 3] = 1.0;
            }
        }
        let before = buf.clone();
        apply_unsharp_mask_linear_rgba(&mut buf, w, h, 0.4, 0.6);
        assert_eq!(buf, before);
    }
}
