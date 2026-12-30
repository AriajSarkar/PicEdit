//! Scan quality diagnostics: Laplacian blur variance, glare, brightness, shadow balance, coverage.

use crate::preprocess::{luma_bt709, rgba_len, GrayImage};
use crate::quad::{quad_area, Quad};

/// Aggregated image quality metrics for live camera feedback and capture gating.
#[derive(Clone, Copy, Debug)]
pub struct ScanQuality {
    pub blur_variance: f32,
    pub glare_fraction: f32,
    pub mean_brightness: f32,
    pub shadow_balance: f32,
    pub coverage: f32,
}

/// Computes Variance of Laplacian sharpness over the center ROI of a grayscale image.
#[must_use]
pub fn laplacian_variance_roi(gray: &GrayImage) -> f32 {
    if gray.width < 4 || gray.height < 4 || gray.is_empty() {
        return 0.0;
    }
    let w = gray.width;
    let h = gray.height;
    let x0 = (w / 4).max(1);
    let x1 = (w * 3 / 4).min(w - 1);
    let y0 = (h / 4).max(1);
    let y1 = (h * 3 / 4).min(h - 1);
    laplacian_variance_bounds(gray, x0, y0, x1, y1)
}

/// Computes comprehensive quality metrics for an RGBA frame and optional normalized quad.
#[must_use]
pub fn analyze_quality(
    rgba: &[u8],
    width: usize,
    height: usize,
    quad_norm: Option<Quad>,
) -> ScanQuality {
    let Some(expected) = rgba_len(width, height) else {
        return ScanQuality {
            blur_variance: 0.0,
            glare_fraction: 0.0,
            mean_brightness: 0.0,
            shadow_balance: 0.0,
            coverage: 0.0,
        };
    };
    if width == 0 || height == 0 || rgba.len() < expected {
        return ScanQuality {
            blur_variance: 0.0,
            glare_fraction: 0.0,
            mean_brightness: 0.0,
            shadow_balance: 0.0,
            coverage: 0.0,
        };
    }

    let total = width * height;
    let mut gray_data = Vec::with_capacity(total);
    let mut glare_count = 0_u64;
    let mut sum_luma = 0_u64;
    let mut tile_sum = [0_u64; 16];
    let mut tile_cnt = [0_u64; 16];

    for y in 0..height {
        let ty = (y * 4 / height).min(3);
        let row = y * width * 4;
        for x in 0..width {
            let off = row + x * 4;
            let r = rgba[off];
            let g = rgba[off + 1];
            let b = rgba[off + 2];
            let luma = luma_bt709(r, g, b);
            gray_data.push(luma);
            sum_luma += u64::from(luma);

            let chroma = r.max(g).max(b) - r.min(g).min(b);
            if luma >= 245 && chroma <= 20 {
                glare_count += 1;
            }
            let tx = (x * 4 / width).min(3);
            let tid = ty * 4 + tx;
            tile_sum[tid] += u64::from(luma);
            tile_cnt[tid] += 1;
        }
    }

    let gray = GrayImage {
        width,
        height,
        data: gray_data,
    };

    let (blur_var, coverage) = if let Some(q) = quad_norm {
        let (x0, y0, x1, y1) = quad_roi_bounds(q, width, height);
        (
            laplacian_variance_bounds(&gray, x0, y0, x1, y1),
            quad_area(q).clamp(0.0, 1.0),
        )
    } else {
        (laplacian_variance_roi(&gray), 1.0)
    };

    let mut min_tile = f32::MAX;
    let mut max_tile = 0.0_f32;
    for i in 0..16 {
        if tile_cnt[i] == 0 {
            continue;
        }
        #[allow(clippy::cast_precision_loss)]
        let mean = tile_sum[i] as f32 / tile_cnt[i] as f32;
        min_tile = min_tile.min(mean);
        max_tile = max_tile.max(mean);
    }
    let shadow_balance = if max_tile > 1.0 && min_tile.is_finite() {
        (min_tile / max_tile).clamp(0.0, 1.0)
    } else {
        1.0
    };

    #[allow(clippy::cast_precision_loss)]
    let total_f = total as f32;
    #[allow(clippy::cast_precision_loss)]
    let glare_fraction = glare_count as f32 / total_f;
    #[allow(clippy::cast_precision_loss)]
    let mean_brightness = (sum_luma as f32 / total_f) / 255.0;

    ScanQuality {
        blur_variance: blur_var,
        glare_fraction,
        mean_brightness,
        shadow_balance,
        coverage,
    }
}

fn quad_roi_bounds(quad: Quad, width: usize, height: usize) -> (usize, usize, usize, usize) {
    let min_x = quad
        .iter()
        .map(|p| p.x)
        .fold(1.0_f32, f32::min)
        .clamp(0.0, 1.0);
    let max_x = quad
        .iter()
        .map(|p| p.x)
        .fold(0.0_f32, f32::max)
        .clamp(0.0, 1.0);
    let min_y = quad
        .iter()
        .map(|p| p.y)
        .fold(1.0_f32, f32::min)
        .clamp(0.0, 1.0);
    let max_y = quad
        .iter()
        .map(|p| p.y)
        .fold(0.0_f32, f32::max)
        .clamp(0.0, 1.0);
    #[allow(
        clippy::cast_precision_loss,
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss
    )]
    let x0 = ((min_x * width as f32).floor() as usize)
        .max(1)
        .min(width.saturating_sub(1));
    #[allow(
        clippy::cast_precision_loss,
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss
    )]
    let x1 = ((max_x * width as f32).ceil() as usize).min(width.saturating_sub(1));
    #[allow(
        clippy::cast_precision_loss,
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss
    )]
    let y0 = ((min_y * height as f32).floor() as usize)
        .max(1)
        .min(height.saturating_sub(1));
    #[allow(
        clippy::cast_precision_loss,
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss
    )]
    let y1 = ((max_y * height as f32).ceil() as usize).min(height.saturating_sub(1));
    (x0, y0, x1, y1)
}

fn laplacian_variance_bounds(gray: &GrayImage, x0: usize, y0: usize, x1: usize, y1: usize) -> f32 {
    if gray.width < 3 || gray.height < 3 || x1 <= x0 || y1 <= y0 {
        return 0.0;
    }
    let w = gray.width;
    let mut sum = 0.0_f64;
    let mut sq = 0.0_f64;
    let mut cnt = 0_u64;

    for y in y0..y1 {
        let r_up = (y - 1) * w;
        let r = y * w;
        let r_dn = (y + 1) * w;
        for x in x0..x1 {
            let lap = f64::from(gray.data[r_up + x])
                + f64::from(gray.data[r_dn + x])
                + f64::from(gray.data[r + x - 1])
                + f64::from(gray.data[r + x + 1])
                - 4.0 * f64::from(gray.data[r + x]);
            sum += lap;
            sq += lap * lap;
            cnt += 1;
        }
    }

    if cnt == 0 {
        return 0.0;
    }
    #[allow(clippy::cast_precision_loss)]
    let cf = cnt as f64;
    let mean = sum / cf;
    #[allow(clippy::cast_possible_truncation)]
    let var = (sq / cf - mean * mean).max(0.0) as f32;
    var
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sharp_checkerboard_beats_flat_image_and_detects_glare() {
        let w = 40_usize;
        let h = 40_usize;
        let mut sharp = vec![0_u8; w * h * 4];
        let mut flat = vec![250_u8; w * h * 4];
        for y in 0..h {
            for x in 0..w {
                let v = if (x + y) % 2 == 0 { 20 } else { 230 };
                let off = (y * w + x) * 4;
                sharp[off..off + 4].copy_from_slice(&[v, v, v, 255]);
                flat[off + 3] = 255;
            }
        }
        let q_sharp = analyze_quality(&sharp, w, h, None);
        let q_flat = analyze_quality(&flat, w, h, None);
        assert!(q_sharp.blur_variance > 10_000.0);
        assert!(q_flat.blur_variance < 1e-3);
        assert!(q_flat.glare_fraction > 0.99);
        assert!((q_flat.shadow_balance - 1.0).abs() < 1e-3);
    }
}
