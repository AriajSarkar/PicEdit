//! Linear-light, tile-gated edge-preserving bilateral denoise and Oklab chroma smoothing.
//!
//! Uses precomputed sRGB->linear and Gaussian range LUTs (`exp_lut[0..=255]`) so zero
//! `.exp()` or `.powf()` calls run inside pixel loops. Tiles that are flat (already clean)
//! or rich in sharp edges (text/UI) are skipped to prevent blurring sharp content.

use crate::color::{
    bt709_luma_u8, linear_srgb_to_oklab, linear_to_srgb_u8, oklab_to_linear_srgb,
    srgb_to_linear_lut, Oklab,
};

const TILE_SIZE: usize = 16;

/// Precomputed Gaussian range LUT indexed by quantized squared distance `[0..=255]`.
fn build_exp_lut(inv_2_sigma_r_sq: f32, max_range_sq: f32) -> [f32; 256] {
    std::array::from_fn(|i| {
        #[allow(clippy::cast_precision_loss)]
        let range_sq = (i as f32 / 255.0) * max_range_sq;
        (-range_sq * inv_2_sigma_r_sq).exp()
    })
}

/// Returns `true` when a tile appears noisy enough to benefit from bilateral smoothing
/// while NOT being flat or dominated by crisp text/UI edges.
fn tile_needs_denoise(buf: &[u8], width: usize, height: usize, x0: usize, y0: usize) -> bool {
    let x1 = (x0 + TILE_SIZE).min(width);
    let y1 = (y0 + TILE_SIZE).min(height);
    let mut strong_edges = 0u32;
    let mut interior = 0u32;
    let mut lap_sum = 0.0_f32;
    let mut lap_count = 0u32;

    for y in y0.max(1)..y1.min(height.saturating_sub(1)) {
        for x in x0.max(1)..x1.min(width.saturating_sub(1)) {
            let idx = (y * width + x) * 4;
            let center = bt709_luma_u8(buf[idx], buf[idx + 1], buf[idx + 2]);
            let left = bt709_luma_u8(buf[idx - 4], buf[idx - 3], buf[idx - 2]);
            let right = bt709_luma_u8(buf[idx + 4], buf[idx + 5], buf[idx + 6]);
            let up = bt709_luma_u8(
                buf[idx - width * 4],
                buf[idx - width * 4 + 1],
                buf[idx - width * 4 + 2],
            );
            let down = bt709_luma_u8(
                buf[idx + width * 4],
                buf[idx + width * 4 + 1],
                buf[idx + width * 4 + 2],
            );
            let grad = (right - left).abs().max((down - up).abs());
            interior += 1;
            if grad > 64.0 {
                strong_edges += 1;
            } else {
                lap_sum += (left + right + up + down - 4.0 * center).abs();
                lap_count += 1;
            }
        }
    }

    if interior == 0 || lap_count == 0 {
        return false;
    }
    #[allow(clippy::cast_precision_loss)]
    let edge_ratio = strong_edges as f32 / interior as f32;
    if edge_ratio > 0.25 {
        return false;
    }
    #[allow(clippy::cast_precision_loss)]
    let mean_lap = lap_sum / lap_count as f32;
    // Skip ultra-clean/flat tiles (mean_lap < 2.5); smooth genuinely noisy tiles.
    mean_lap >= 2.5
}

/// Linear-light separable bilateral denoise with LUT range weights and tile gating.
pub fn bilateral_denoise(buf: &mut [u8], w: usize, h: usize, radius: usize, strength: f32) {
    let Some(npx) = w.checked_mul(h) else {
        return;
    };
    if npx == 0 || radius == 0 || buf.len() != npx.saturating_mul(4) {
        return;
    }
    let rad = radius.min(4);
    #[allow(clippy::cast_precision_loss)]
    let sigma_s = rad as f32;
    let sigma_r = strength.clamp(0.02, 0.6);
    let inv_spatial = 0.5 / (sigma_s * sigma_s);
    let inv_range = 0.5 / (sigma_r * sigma_r);
    // Linear-light squared distance covers [0.0, 3.0]; saturate LUT past ~4*sigma_r^2 for resolution.
    let max_range_sq = (12.0 * sigma_r * sigma_r).min(3.0);
    let exp_lut = build_exp_lut(inv_range, max_range_sq);
    let lut_scale = 255.0 / max_range_sq;
    let spatial_lut: Vec<f32> = (0..=rad)
        .map(|d| {
            #[allow(clippy::cast_precision_loss)]
            let df = d as f32;
            (-(df * df) * inv_spatial).exp()
        })
        .collect();

    let tiles_w = w.div_ceil(TILE_SIZE);
    let tiles_h = h.div_ceil(TILE_SIZE);
    let mut tile_active = vec![false; tiles_w * tiles_h];
    let mut any_active = false;
    for ty in 0..tiles_h {
        for tx in 0..tiles_w {
            let active = tile_needs_denoise(buf, w, h, tx * TILE_SIZE, ty * TILE_SIZE);
            tile_active[ty * tiles_w + tx] = active;
            any_active |= active;
        }
    }
    if !any_active {
        return;
    }

    let srgb_lut = srgb_to_linear_lut();
    let mut lin = vec![[0.0_f32; 3]; npx];
    for (i, dst) in lin.iter_mut().enumerate() {
        let off = i * 4;
        *dst = [
            srgb_lut[usize::from(buf[off])],
            srgb_lut[usize::from(buf[off + 1])],
            srgb_lut[usize::from(buf[off + 2])],
        ];
    }

    let mut tmp = lin.clone();
    bilateral_pass_horiz(
        &lin,
        &mut tmp,
        w,
        h,
        rad,
        tiles_w,
        &tile_active,
        &spatial_lut,
        &exp_lut,
        lut_scale,
    );
    bilateral_pass_vert(
        &tmp,
        buf,
        w,
        h,
        rad,
        tiles_w,
        &tile_active,
        &spatial_lut,
        &exp_lut,
        lut_scale,
    );
}

#[allow(clippy::too_many_arguments)]
fn bilateral_pass_horiz(
    src: &[[f32; 3]],
    dst: &mut [[f32; 3]],
    w: usize,
    h: usize,
    rad: usize,
    tiles_w: usize,
    tile_active: &[bool],
    spatial_lut: &[f32],
    exp_lut: &[f32; 256],
    lut_scale: f32,
) {
    #[allow(clippy::cast_possible_wrap)]
    let r_i = rad as isize;
    #[allow(clippy::cast_possible_wrap)]
    let w_i = w as isize;
    for y in 0..h {
        let ty = y / TILE_SIZE;
        let row = y * w;
        for x in 0..w {
            if !tile_active[ty * tiles_w + x / TILE_SIZE] {
                continue;
            }
            let c = src[row + x];
            let mut sr = 0.0_f32;
            let mut sg = 0.0_f32;
            let mut sb = 0.0_f32;
            let mut sw = 0.0_f32;
            for dx in -r_i..=r_i {
                #[allow(clippy::cast_possible_wrap, clippy::cast_sign_loss)]
                let nx = (x as isize + dx).clamp(0, w_i - 1) as usize;
                let n = src[row + nx];
                let dr = n[0] - c[0];
                let dg = n[1] - c[1];
                let db = n[2] - c[2];
                let range_sq = dr * dr + dg * dg + db * db;
                #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                let lut_idx = (range_sq * lut_scale).min(255.0) as usize;
                let weight = spatial_lut[dx.unsigned_abs()] * exp_lut[lut_idx];
                sr += n[0] * weight;
                sg += n[1] * weight;
                sb += n[2] * weight;
                sw += weight;
            }
            let inv_w = if sw > 0.0 { 1.0 / sw } else { 1.0 };
            dst[row + x] = [sr * inv_w, sg * inv_w, sb * inv_w];
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn bilateral_pass_vert(
    src: &[[f32; 3]],
    buf: &mut [u8],
    w: usize,
    h: usize,
    rad: usize,
    tiles_w: usize,
    tile_active: &[bool],
    spatial_lut: &[f32],
    exp_lut: &[f32; 256],
    lut_scale: f32,
) {
    #[allow(clippy::cast_possible_wrap)]
    let r_i = rad as isize;
    #[allow(clippy::cast_possible_wrap)]
    let h_i = h as isize;
    for y in 0..h {
        let ty = y / TILE_SIZE;
        let row = y * w;
        for x in 0..w {
            if !tile_active[ty * tiles_w + x / TILE_SIZE] {
                continue;
            }
            let c = src[row + x];
            let mut sr = 0.0_f32;
            let mut sg = 0.0_f32;
            let mut sb = 0.0_f32;
            let mut sw = 0.0_f32;
            for dy in -r_i..=r_i {
                #[allow(clippy::cast_possible_wrap, clippy::cast_sign_loss)]
                let ny = (y as isize + dy).clamp(0, h_i - 1) as usize;
                let n = src[ny * w + x];
                let dr = n[0] - c[0];
                let dg = n[1] - c[1];
                let db = n[2] - c[2];
                let range_sq = dr * dr + dg * dg + db * db;
                #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                let lut_idx = (range_sq * lut_scale).min(255.0) as usize;
                let weight = spatial_lut[dy.unsigned_abs()] * exp_lut[lut_idx];
                sr += n[0] * weight;
                sg += n[1] * weight;
                sb += n[2] * weight;
                sw += weight;
            }
            let inv_w = if sw > 0.0 { 1.0 / sw } else { 1.0 };
            let off = (row + x) * 4;
            buf[off] = linear_to_srgb_u8(sr * inv_w);
            buf[off + 1] = linear_to_srgb_u8(sg * inv_w);
            buf[off + 2] = linear_to_srgb_u8(sb * inv_w);
        }
    }
}

/// Oklab chroma-only smoothing: averages `(a, b)` in low-luminance-contrast noisy tiles
/// while preserving perceived lightness `L` and crisp edges.
pub fn chroma_smooth(buf: &mut [u8], w: usize, h: usize, strength: f32) {
    let Some(npx) = w.checked_mul(h) else {
        return;
    };
    if w < 3 || h < 3 || buf.len() != npx.saturating_mul(4) {
        return;
    }
    let blend = (strength * 0.35).clamp(0.0, 0.5);
    if blend <= 0.0 {
        return;
    }

    let tiles_w = w.div_ceil(TILE_SIZE);
    let tiles_h = h.div_ceil(TILE_SIZE);
    let mut tile_active = vec![false; tiles_w * tiles_h];
    let mut any_active = false;
    for ty in 0..tiles_h {
        for tx in 0..tiles_w {
            let active = tile_needs_denoise(buf, w, h, tx * TILE_SIZE, ty * TILE_SIZE);
            tile_active[ty * tiles_w + tx] = active;
            any_active |= active;
        }
    }
    if !any_active {
        return;
    }

    let srgb_lut = srgb_to_linear_lut();
    let orig_lab: Vec<Oklab> = (0..npx)
        .map(|i| {
            let off = i * 4;
            linear_srgb_to_oklab(
                srgb_lut[usize::from(buf[off])],
                srgb_lut[usize::from(buf[off + 1])],
                srgb_lut[usize::from(buf[off + 2])],
            )
        })
        .collect();

    for y in 1..h - 1 {
        let ty = y / TILE_SIZE;
        let row = y * w;
        for x in 1..w - 1 {
            if !tile_active[ty * tiles_w + x / TILE_SIZE] {
                continue;
            }
            let c = orig_lab[row + x];
            let max_dl = (c.l - orig_lab[row + x - 1].l)
                .abs()
                .max((c.l - orig_lab[row + x + 1].l).abs())
                .max((c.l - orig_lab[row - w + x].l).abs())
                .max((c.l - orig_lab[row + w + x].l).abs());
            if max_dl >= 0.08 {
                continue;
            }
            let mut sum_a = 0.0_f32;
            let mut sum_b = 0.0_f32;
            for dy in [row - w, row, row + w] {
                for dx in [x - 1, x, x + 1] {
                    let n = orig_lab[dy + dx];
                    sum_a += n.a;
                    sum_b += n.b;
                }
            }
            let avg_a = sum_a / 9.0;
            let avg_b = sum_b / 9.0;
            let out_lab = Oklab {
                l: c.l,
                a: c.a * (1.0 - blend) + avg_a * blend,
                b: c.b * (1.0 - blend) + avg_b * blend,
            };
            let lin = oklab_to_linear_srgb(out_lab);
            let off = (row + x) * 4;
            buf[off] = linear_to_srgb_u8(lin[0]);
            buf[off + 1] = linear_to_srgb_u8(lin[1]);
            buf[off + 2] = linear_to_srgb_u8(lin[2]);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn skips_flat_and_sharp_text_tiles() {
        let flat = [120u8, 130, 140, 255].repeat(32 * 32);
        let mut flat_out = flat.clone();
        bilateral_denoise(&mut flat_out, 32, 32, 2, 0.3);
        assert_eq!(flat_out, flat);

        // High-contrast vertical stripes simulating crisp text/UI.
        let mut stripes = Vec::with_capacity(32 * 32 * 4);
        for _y in 0..32 {
            for x in 0..32 {
                let v = if (x / 2) % 2 == 0 { 255u8 } else { 0 };
                stripes.extend_from_slice(&[v, v, v, 255]);
            }
        }
        let mut stripes_out = stripes.clone();
        bilateral_denoise(&mut stripes_out, 32, 32, 2, 0.3);
        assert_eq!(stripes_out, stripes);
    }

    #[test]
    fn reduces_variance_on_noisy_photo_tile() {
        let width = 32usize;
        let height = 32usize;
        let mut noisy = Vec::with_capacity(width * height * 4);
        let mut seed = 0xdead_beef_u32;
        for _ in 0..width * height {
            seed ^= seed << 13;
            seed ^= seed >> 17;
            seed ^= seed << 5;
            #[allow(clippy::cast_possible_truncation, clippy::cast_possible_wrap)]
            let jitter = ((seed as i32) % 29) - 14;
            #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
            let red = (128 + jitter).clamp(0, 255) as u8;
            #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
            let green = (128 - jitter / 2).clamp(0, 255) as u8;
            #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
            let blue = (128 + jitter / 2).clamp(0, 255) as u8;
            noisy.extend_from_slice(&[red, green, blue, 255]);
        }
        let mut denoised = noisy.clone();
        bilateral_denoise(&mut denoised, width, height, 2, 0.3);

        #[allow(clippy::cast_precision_loss)]
        let npx_f = (width * height) as f64;
        let var = |buf: &[u8]| -> f64 {
            let mean: f64 = buf
                .as_chunks::<4>()
                .0
                .iter()
                .map(|p| f64::from(p[0]))
                .sum::<f64>()
                / npx_f;
            buf.as_chunks::<4>()
                .0
                .iter()
                .map(|p| {
                    let delta = f64::from(p[0]) - mean;
                    delta * delta
                })
                .sum::<f64>()
                / npx_f
        };
        assert!(var(&denoised) < var(&noisy));
    }

    #[test]
    fn handles_empty_and_1x1_safely() {
        let mut empty = Vec::new();
        bilateral_denoise(&mut empty, 0, 0, 2, 0.2);
        chroma_smooth(&mut empty, 0, 0, 0.5);

        let mut one = vec![10u8, 20, 30, 255];
        bilateral_denoise(&mut one, 1, 1, 2, 0.2);
        chroma_smooth(&mut one, 1, 1, 0.5);
        assert_eq!(one, vec![10, 20, 30, 255]);
    }
}
