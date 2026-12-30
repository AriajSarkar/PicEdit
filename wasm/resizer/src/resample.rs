// Linear-light separable resampling with precomputed weight tables.
//
// Features:
// - Exact IEC 61966-2-1 sRGB <-> linear-light conversion (fixes Brasseur gamma error)
// - f32 linear-light premultiplied-alpha intermediate buffer (zero u8 quantization)
// - Opaque fast path (3 channels, skips premul/unpremul division when all a == 255)
// - Precomputed contiguous separable weight tables (zero per-pixel sin() calls)
// - Exact crop-boundary clamping supporting native crop-and-resize (fit: 'cover')
// - Kernels: Lanczos-3, Mitchell-Netravali (1/3, 1/3), Catmull-Rom (0, 1/2), Bilinear

use std::f64::consts::PI;

use crate::color::{linear_to_srgb_u8, srgb_to_linear_lut};
use crate::sharpen;

/// Resampling filter kernel selection.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Filter {
    Lanczos3,
    Mitchell,
    CatmullRom,
    Bilinear,
}

impl Filter {
    /// Decode v2 API filter ID:
    /// `0` = Lanczos-3, `1` = Mitchell-Netravali, `2` = Catmull-Rom, `3` = Bilinear.
    #[inline]
    pub fn from_v2_id(id: u32) -> Self {
        match id {
            1 => Self::Mitchell,
            2 => Self::CatmullRom,
            3 => Self::Bilinear,
            _ => Self::Lanczos3,
        }
    }

    /// Decode legacy `resize_rgba` filter ID:
    /// `0` = Lanczos-3, `1` = Bilinear.
    #[inline]
    pub fn from_legacy_id(id: u32) -> Self {
        match id {
            1 => Self::Bilinear,
            _ => Self::Lanczos3,
        }
    }

    #[inline]
    fn support(self) -> f64 {
        match self {
            Self::Lanczos3 => 3.0,
            Self::Mitchell | Self::CatmullRom => 2.0,
            Self::Bilinear => 1.0,
        }
    }

    #[inline]
    fn weight(self, x: f64) -> f64 {
        match self {
            Self::Lanczos3 => lanczos3_weight(x),
            Self::Mitchell => cubic_bc(x, 1.0 / 3.0, 1.0 / 3.0),
            Self::CatmullRom => cubic_bc(x, 0.0, 0.5),
            Self::Bilinear => (1.0 - x.abs()).max(0.0),
        }
    }
}

#[inline]
fn sinc(x: f64) -> f64 {
    if x.abs() < 1e-8 {
        1.0
    } else {
        let px = PI * x;
        px.sin() / px
    }
}

#[inline]
fn lanczos3_weight(x: f64) -> f64 {
    if x.abs() >= 3.0 {
        0.0
    } else {
        sinc(x) * sinc(x / 3.0)
    }
}

#[inline]
fn cubic_bc(x: f64, b: f64, c: f64) -> f64 {
    let ax = x.abs();
    if ax < 1.0 {
        ((12.0 - 9.0 * b - 6.0 * c) * ax.powi(3)
            + (-18.0 + 12.0 * b + 6.0 * c) * ax.powi(2)
            + (6.0 - 2.0 * b))
            / 6.0
    } else if ax < 2.0 {
        ((-b - 6.0 * c) * ax.powi(3)
            + (6.0 * b + 30.0 * c) * ax.powi(2)
            + (-12.0 * b - 48.0 * c) * ax
            + (8.0 * b + 24.0 * c))
            / 6.0
    } else {
        0.0
    }
}

#[derive(Clone, Copy)]
struct WeightEntry {
    start: usize,
    offset: usize,
    len: usize,
}

/// Flattened, cache-friendly separable filter weight table for one axis.
struct FilterWeights {
    entries: Vec<WeightEntry>,
    weights: Vec<f32>,
}

impl FilterWeights {
    /// Precompute normalized tap weights mapping `[0..src_span]` (offset relative
    /// to crop origin) to `[0..dst_len]` with exact boundary clamping inside
    /// `[0..src_span - 1]`.
    fn build(src_span: usize, dst_len: usize, filter: Filter) -> Self {
        #[allow(clippy::cast_precision_loss)]
        let ratio = src_span as f64 / dst_len as f64;
        let filter_scale = ratio.max(1.0);
        let support = filter.support();
        #[allow(clippy::cast_possible_truncation)]
        let rad = (support * filter_scale).ceil() as isize;
        #[allow(clippy::cast_possible_wrap)]
        let max_idx = (src_span - 1) as isize;

        let approx_taps = usize::try_from(rad.saturating_mul(2).saturating_add(2)).unwrap_or(8);
        let mut entries = Vec::with_capacity(dst_len);
        let mut weights = Vec::with_capacity(dst_len.saturating_mul(approx_taps.min(64)));
        let mut scratch: Vec<f64> = Vec::with_capacity(approx_taps.min(128));

        for d in 0..dst_len {
            #[allow(clippy::cast_precision_loss)]
            let center = (d as f64 + 0.5) * ratio - 0.5;
            #[allow(clippy::cast_precision_loss, clippy::cast_possible_truncation)]
            let left = (center - rad as f64).ceil() as isize;
            #[allow(clippy::cast_precision_loss, clippy::cast_possible_truncation)]
            let right = (center + rad as f64).floor() as isize;

            #[allow(clippy::cast_sign_loss)]
            let start = left.clamp(0, max_idx) as usize;
            #[allow(clippy::cast_sign_loss)]
            let end = right.clamp(0, max_idx) as usize;
            let len = end.saturating_sub(start) + 1;

            scratch.clear();
            scratch.resize(len, 0.0);

            for i in left..=right {
                #[allow(clippy::cast_precision_loss)]
                let dist = (i as f64 - center) / filter_scale;
                let w = filter.weight(dist);
                if w == 0.0 {
                    continue;
                }
                #[allow(clippy::cast_sign_loss)]
                let clamped = i.clamp(0, max_idx) as usize;
                scratch[clamped - start] += w;
            }

            let sum_w: f64 = scratch.iter().sum();
            let offset = weights.len();

            if sum_w.abs() > 1e-12 {
                let inv = 1.0 / sum_w;
                for &w in &scratch {
                    #[allow(clippy::cast_possible_truncation)]
                    weights.push((w * inv) as f32);
                }
                entries.push(WeightEntry { start, offset, len });
            } else {
                #[allow(
                    clippy::cast_precision_loss,
                    clippy::cast_possible_truncation,
                    clippy::cast_sign_loss
                )]
                let nearest = center.round().clamp(0.0, max_idx as f64) as usize;
                weights.push(1.0);
                entries.push(WeightEntry {
                    start: nearest,
                    offset,
                    len: 1,
                });
            }
        }

        Self { entries, weights }
    }
}

/// Crop rectangle validated against source image dimensions.
#[derive(Debug, Clone, Copy)]
pub struct CropRect {
    pub x: usize,
    pub y: usize,
    pub w: usize,
    pub h: usize,
}

/// Crop and resize an RGBA8 buffer in linear-light `f32` space.
pub fn resize_crop_rgba(
    rgba: &[u8],
    orig: (u32, u32),
    crop: CropRect,
    dst: (u32, u32),
    filter: Filter,
    auto_sharpen: bool,
) -> Vec<u8> {
    let ow = orig.0 as usize;
    let oh = orig.1 as usize;
    let dw = dst.0 as usize;
    let dh = dst.1 as usize;
    let output_len = dw
        .checked_mul(dh)
        .and_then(|v| v.checked_mul(4))
        .unwrap_or(0);
    let expected_input_len = ow.checked_mul(oh).and_then(|v| v.checked_mul(4));

    if ow == 0
        || oh == 0
        || dw == 0
        || dh == 0
        || expected_input_len != Some(rgba.len())
        || crop.x >= ow
        || crop.y >= oh
        || crop.w == 0
        || crop.h == 0
    {
        return vec![0u8; output_len];
    }

    let cw = crop.w.min(ow - crop.x);
    let ch = crop.h.min(oh - crop.y);

    // Exact copy fast path when cropped dimensions match output dimensions.
    if cw == dw && ch == dh && !auto_sharpen {
        if crop.x == 0 && crop.y == 0 && cw == ow && ch == oh {
            return rgba.to_vec();
        }
        let mut out = vec![0u8; output_len];
        let row_bytes = cw * 4;
        for row in 0..ch {
            let src_start = ((crop.y + row) * ow + crop.x) * 4;
            let dst_start = row * row_bytes;
            out[dst_start..dst_start + row_bytes]
                .copy_from_slice(&rgba[src_start..src_start + row_bytes]);
        }
        return out;
    }

    let wx = FilterWeights::build(cw, dw, filter);
    let wy = FilterWeights::build(ch, dh, filter);
    #[allow(clippy::cast_precision_loss)]
    let downscale = (cw as f32 / dw as f32).min(ch as f32 / dh as f32);
    let sharpen_amount = if auto_sharpen {
        sharpen::auto_sharpen_amount(downscale, filter)
    } else {
        0.0
    };
    let sharpen_sigma = sharpen::auto_sharpen_sigma(downscale);

    let is_opaque = crop_is_opaque(rgba, ow, crop.x, crop.y, cw, ch);
    if is_opaque {
        resample_opaque(
            rgba,
            ow,
            CropRect {
                x: crop.x,
                y: crop.y,
                w: cw,
                h: ch,
            },
            dw,
            dh,
            &wx,
            &wy,
            sharpen_amount,
            sharpen_sigma,
        )
    } else {
        resample_alpha(
            rgba,
            ow,
            CropRect {
                x: crop.x,
                y: crop.y,
                w: cw,
                h: ch,
            },
            dw,
            dh,
            &wx,
            &wy,
            sharpen_amount,
            sharpen_sigma,
        )
    }
}

fn crop_is_opaque(rgba: &[u8], ow: usize, cx: usize, cy: usize, cw: usize, ch: usize) -> bool {
    let row_bytes = cw * 4;
    for y in 0..ch {
        let start = ((cy + y) * ow + cx) * 4;
        for px in rgba[start..start + row_bytes].as_chunks::<4>().0 {
            if px[3] != 255 {
                return false;
            }
        }
    }
    true
}

#[allow(clippy::too_many_arguments)]
fn resample_opaque(
    rgba: &[u8],
    ow: usize,
    crop: CropRect,
    dw: usize,
    dh: usize,
    wx: &FilterWeights,
    wy: &FilterWeights,
    sharpen_amount: f32,
    sharpen_sigma: f32,
) -> Vec<u8> {
    let lut = srgb_to_linear_lut();
    let mut row_lin = vec![0.0f32; crop.w * 3];
    let mut horiz = vec![0.0f32; dw * crop.h * 3];

    // Pass 1: decode sRGB u8 -> linear f32 per row, then apply horizontal weights.
    for y in 0..crop.h {
        let src_start = ((crop.y + y) * ow + crop.x) * 4;
        let src_row = &rgba[src_start..src_start + crop.w * 4];
        for (x, px) in src_row.as_chunks::<4>().0.iter().enumerate() {
            let dst = x * 3;
            row_lin[dst] = lut[usize::from(px[0])];
            row_lin[dst + 1] = lut[usize::from(px[1])];
            row_lin[dst + 2] = lut[usize::from(px[2])];
        }

        let dst_row = &mut horiz[y * dw * 3..(y + 1) * dw * 3];
        for (dx, entry) in wx.entries.iter().enumerate() {
            let ws = &wx.weights[entry.offset..entry.offset + entry.len];
            let mut r = 0.0f32;
            let mut g = 0.0f32;
            let mut b = 0.0f32;
            let base = entry.start * 3;
            for (k, &w) in ws.iter().enumerate() {
                let s = base + k * 3;
                r += row_lin[s] * w;
                g += row_lin[s + 1] * w;
                b += row_lin[s + 2] * w;
            }
            let d = dx * 3;
            dst_row[d] = r;
            dst_row[d + 1] = g;
            dst_row[d + 2] = b;
        }
    }

    // Pass 2: vertical weights -> linear RGB f32 buffer.
    let stride = dw * 3;
    let mut out_lin = vec![0.0f32; dw * dh * 3];
    for (dy, entry) in wy.entries.iter().enumerate() {
        let ws = &wy.weights[entry.offset..entry.offset + entry.len];
        let dst_row = &mut out_lin[dy * stride..(dy + 1) * stride];
        for (k, &w) in ws.iter().enumerate() {
            let src_row = &horiz[(entry.start + k) * stride..(entry.start + k + 1) * stride];
            for (d, &s) in dst_row.iter_mut().zip(src_row.iter()) {
                *d += s * w;
            }
        }
        for d in dst_row.iter_mut() {
            *d = d.clamp(0.0, 1.0);
        }
    }

    if sharpen_amount > 1e-4 {
        sharpen::apply_unsharp_mask_linear_rgb(&mut out_lin, dw, dh, sharpen_amount, sharpen_sigma);
    }

    let mut out = vec![0u8; dw * dh * 4];
    for (src, dst) in out_lin
        .as_chunks::<3>()
        .0
        .iter()
        .zip(out.as_chunks_mut::<4>().0.iter_mut())
    {
        dst[0] = linear_to_srgb_u8(src[0]);
        dst[1] = linear_to_srgb_u8(src[1]);
        dst[2] = linear_to_srgb_u8(src[2]);
        dst[3] = 255;
    }
    out
}

#[allow(clippy::too_many_arguments)]
fn resample_alpha(
    rgba: &[u8],
    ow: usize,
    crop: CropRect,
    dw: usize,
    dh: usize,
    wx: &FilterWeights,
    wy: &FilterWeights,
    sharpen_amount: f32,
    sharpen_sigma: f32,
) -> Vec<u8> {
    let lut = srgb_to_linear_lut();
    let mut row_lin = vec![0.0f32; crop.w * 4];
    let mut horiz = vec![0.0f32; dw * crop.h * 4];

    // Pass 1: decode sRGB u8 -> premultiplied linear RGBA f32 per row, then horizontal weights.
    for y in 0..crop.h {
        let src_start = ((crop.y + y) * ow + crop.x) * 4;
        let src_row = &rgba[src_start..src_start + crop.w * 4];
        for (x, px) in src_row.as_chunks::<4>().0.iter().enumerate() {
            let a = f32::from(px[3]) / 255.0;
            let dst = x * 4;
            row_lin[dst] = lut[usize::from(px[0])] * a;
            row_lin[dst + 1] = lut[usize::from(px[1])] * a;
            row_lin[dst + 2] = lut[usize::from(px[2])] * a;
            row_lin[dst + 3] = a;
        }

        let dst_row = &mut horiz[y * dw * 4..(y + 1) * dw * 4];
        for (dx, entry) in wx.entries.iter().enumerate() {
            let ws = &wx.weights[entry.offset..entry.offset + entry.len];
            let mut sum_r = 0.0f32;
            let mut sum_g = 0.0f32;
            let mut sum_b = 0.0f32;
            let mut sum_a = 0.0f32;
            let base = entry.start * 4;
            for (k, &w) in ws.iter().enumerate() {
                let src_idx = base + k * 4;
                sum_r += row_lin[src_idx] * w;
                sum_g += row_lin[src_idx + 1] * w;
                sum_b += row_lin[src_idx + 2] * w;
                sum_a += row_lin[src_idx + 3] * w;
            }
            let dst_idx = dx * 4;
            dst_row[dst_idx] = sum_r;
            dst_row[dst_idx + 1] = sum_g;
            dst_row[dst_idx + 2] = sum_b;
            dst_row[dst_idx + 3] = sum_a;
        }
    }

    // Pass 2: vertical weights in premultiplied linear RGBA f32 space.
    let stride = dw * 4;
    let mut out_lin = vec![0.0f32; dw * dh * 4];
    for (dy, entry) in wy.entries.iter().enumerate() {
        let ws = &wy.weights[entry.offset..entry.offset + entry.len];
        let dst_row = &mut out_lin[dy * stride..(dy + 1) * stride];
        for (k, &w) in ws.iter().enumerate() {
            let src_row = &horiz[(entry.start + k) * stride..(entry.start + k + 1) * stride];
            for (d, &s) in dst_row.iter_mut().zip(src_row.iter()) {
                *d += s * w;
            }
        }
    }

    // Unpremultiply in f32 before optional alpha-aware luminance USM and sRGB encode.
    for px in out_lin.as_chunks_mut::<4>().0 {
        let a = px[3].clamp(0.0, 1.0);
        if a <= 1e-5 {
            px[0] = 0.0;
            px[1] = 0.0;
            px[2] = 0.0;
            px[3] = 0.0;
        } else {
            let inv_a = 1.0 / a;
            px[0] = (px[0] * inv_a).clamp(0.0, 1.0);
            px[1] = (px[1] * inv_a).clamp(0.0, 1.0);
            px[2] = (px[2] * inv_a).clamp(0.0, 1.0);
            px[3] = a;
        }
    }

    if sharpen_amount > 1e-4 {
        sharpen::apply_unsharp_mask_linear_rgba(
            &mut out_lin,
            dw,
            dh,
            sharpen_amount,
            sharpen_sigma,
        );
    }

    let mut out = vec![0u8; dw * dh * 4];
    for (src, dst) in out_lin
        .as_chunks::<4>()
        .0
        .iter()
        .zip(out.as_chunks_mut::<4>().0.iter_mut())
    {
        dst[0] = linear_to_srgb_u8(src[0]);
        dst[1] = linear_to_srgb_u8(src[1]);
        dst[2] = linear_to_srgb_u8(src[2]);
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        let a_u8 = (src[3] * 255.0 + 0.5).clamp(0.0, 255.0) as u8;
        dst[3] = a_u8;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL_FILTERS: [Filter; 4] = [
        Filter::Lanczos3,
        Filter::Mitchell,
        Filter::CatmullRom,
        Filter::Bilinear,
    ];

    fn make_checkerboard(w: usize, h: usize) -> Vec<u8> {
        let mut rgba = Vec::with_capacity(w * h * 4);
        for y in 0..h {
            for x in 0..w {
                let v = if (x + y) % 2 == 0 { 0u8 } else { 255u8 };
                rgba.extend_from_slice(&[v, v, v, 255]);
            }
        }
        rgba
    }

    #[test]
    fn brasseur_checkerboard_preserves_linear_light_midpoint() {
        let (sw, sh) = (64usize, 64usize);
        let src = make_checkerboard(sw, sh);
        let crop = CropRect {
            x: 0,
            y: 0,
            w: sw,
            h: sh,
        };
        for filter in ALL_FILTERS {
            let out = resize_crop_rgba(&src, (64, 64), crop, (32, 32), filter, false);
            let mut sum = 0u32;
            let mut count = 0u32;
            // Sample interior to avoid boundary clamping bias.
            for y in 8..24 {
                for x in 8..24 {
                    let i = (y * 32 + x) * 4;
                    sum += u32::from(out[i]);
                    count += 1;
                }
            }
            let mean = f64::from(sum) / f64::from(count);
            assert!(
                (185.0..=190.0).contains(&mean),
                "{filter:?}: expected linear-light midpoint ~187-188, got {mean:.2}"
            );
        }
    }

    #[test]
    fn all_filters_have_unit_dc_gain_on_flat_image() {
        let (sw, sh) = (24usize, 18usize);
        let color = [173u8, 84, 211, 255];
        let mut src = Vec::with_capacity(sw * sh * 4);
        for _ in 0..sw * sh {
            src.extend_from_slice(&color);
        }
        let crop = CropRect {
            x: 0,
            y: 0,
            w: sw,
            h: sh,
        };
        for filter in ALL_FILTERS {
            let down = resize_crop_rgba(&src, (24, 18), crop, (9, 7), filter, false);
            for px in down.as_chunks::<4>().0 {
                assert_eq!(px, &color, "{filter:?}: flat image downscale drifted");
            }
            let up = resize_crop_rgba(&src, (24, 18), crop, (41, 33), filter, false);
            for px in up.as_chunks::<4>().0 {
                assert_eq!(px, &color, "{filter:?}: flat image upscale drifted");
            }
        }
    }

    #[test]
    fn transparent_red_next_to_opaque_green_has_zero_bleed() {
        let (sw, sh) = (32usize, 16usize);
        let mut src = Vec::with_capacity(sw * sh * 4);
        for _y in 0..sh {
            for x in 0..sw {
                if x < sw / 2 {
                    src.extend_from_slice(&[255, 0, 0, 0]);
                } else {
                    src.extend_from_slice(&[0, 255, 0, 255]);
                }
            }
        }
        let crop = CropRect {
            x: 0,
            y: 0,
            w: sw,
            h: sh,
        };
        for filter in ALL_FILTERS {
            let out = resize_crop_rgba(&src, (32, 16), crop, (17, 9), filter, true);
            for px in out.as_chunks::<4>().0 {
                assert_eq!(px[0], 0, "{filter:?}: red bleed detected in {px:?}");
                assert_eq!(px[2], 0, "{filter:?}: blue bleed detected in {px:?}");
                if px[3] > 0 {
                    assert_eq!(px[1], 255, "{filter:?}: dark halo detected in {px:?}");
                }
            }
        }
    }

    #[test]
    fn opaque_fast_path_matches_alpha_path() {
        let (sw, sh) = (32usize, 24usize);
        let mut src = Vec::with_capacity(sw * sh * 4);
        for y in 0..sh {
            for x in 0..sw {
                src.extend_from_slice(&[
                    u8::try_from((x * 7 + y * 3) % 256).unwrap_or(0),
                    u8::try_from((x * 5 + y * 11) % 256).unwrap_or(0),
                    u8::try_from((x * 13 + y * 2) % 256).unwrap_or(0),
                    255,
                ]);
            }
        }
        let crop = CropRect {
            x: 0,
            y: 0,
            w: sw,
            h: sh,
        };
        let wx = FilterWeights::build(sw, 15, Filter::Lanczos3);
        let wy = FilterWeights::build(sh, 11, Filter::Lanczos3);
        let fast = resample_opaque(&src, sw, crop, 15, 11, &wx, &wy, 0.2, 0.6);
        let alpha = resample_alpha(&src, sw, crop, 15, 11, &wx, &wy, 0.2, 0.6);
        assert_eq!(fast, alpha);
    }

    #[test]
    fn crop_and_resize_isolates_expected_quadrant() {
        let (sw, sh) = (40usize, 40usize);
        let mut src = Vec::with_capacity(sw * sh * 4);
        for y in 0..sh {
            for x in 0..sw {
                let px = match (x >= 20, y >= 20) {
                    (false, false) => [255, 0, 0, 255],
                    (true, false) => [0, 255, 0, 255],
                    (false, true) => [0, 0, 255, 255],
                    (true, true) => [255, 255, 0, 255],
                };
                src.extend_from_slice(&px);
            }
        }
        let br = resize_crop_rgba(
            &src,
            (40, 40),
            CropRect {
                x: 20,
                y: 20,
                w: 20,
                h: 20,
            },
            (10, 10),
            Filter::Lanczos3,
            false,
        );
        for px in br.as_chunks::<4>().0 {
            assert_eq!(px, &[255, 255, 0, 255]);
        }
        let tl = resize_crop_rgba(
            &src,
            (40, 40),
            CropRect {
                x: 0,
                y: 0,
                w: 20,
                h: 20,
            },
            (12, 8),
            Filter::Mitchell,
            true,
        );
        for px in tl.as_chunks::<4>().0 {
            assert_eq!(px, &[255, 0, 0, 255]);
        }
    }

    #[test]
    fn handles_degenerate_and_invalid_inputs_without_panicking() {
        let empty: Vec<u8> = Vec::new();
        assert_eq!(
            resize_crop_rgba(
                &empty,
                (0, 0),
                CropRect {
                    x: 0,
                    y: 0,
                    w: 0,
                    h: 0
                },
                (0, 0),
                Filter::Lanczos3,
                true
            ),
            [] as [u8; 0]
        );
        assert_eq!(
            resize_crop_rgba(
                &[10, 20, 30, 255],
                (1, 1),
                CropRect {
                    x: 0,
                    y: 0,
                    w: 1,
                    h: 1
                },
                (4, 4),
                Filter::CatmullRom,
                true
            )
            .len(),
            64
        );
        // Extreme aspect ratio (1 x 200 -> 100 x 1)
        let tall = vec![128u8; 200 * 4];
        let extreme = resize_crop_rgba(
            &tall,
            (1, 200),
            CropRect {
                x: 0,
                y: 0,
                w: 1,
                h: 200,
            },
            (100, 1),
            Filter::Lanczos3,
            true,
        );
        assert_eq!(extreme.len(), 400);
        // Out-of-bounds crop returns zeroed buffer instead of panicking.
        let oob = resize_crop_rgba(
            &[255u8; 16],
            (2, 2),
            CropRect {
                x: 5,
                y: 5,
                w: 2,
                h: 2,
            },
            (2, 2),
            Filter::Bilinear,
            false,
        );
        assert_eq!(oob, vec![0u8; 16]);
    }
}
