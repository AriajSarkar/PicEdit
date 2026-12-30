// PicEdit — High-Quality Image Resizer (WASM)
//
// Pipeline: sRGB u8 -> linear-light f32 (premultiplied alpha when needed) ->
// precomputed separable filter pass (H then V) -> unpremultiply ->
// optional adaptive luminance-only USM -> linear-light f32 -> sRGB u8.
//
// Legacy `resize_rgba` filter IDs:
//   0 = Lanczos3 (default), 1 = Bilinear
//
// v2 (`resize_with_filter`, `resize_crop_rgba`) filter IDs:
//   0 = Lanczos3 (default), 1 = Mitchell-Netravali (1/3, 1/3),
//   2 = Catmull-Rom (0, 1/2), 3 = Bilinear

mod color;
mod resample;
mod saliency;
mod sharpen;

use wasm_bindgen::prelude::*;

use resample::{CropRect, Filter};

/// Resize RGBA pixel buffer from `(src_w x src_h)` to `(dst_w x dst_h)`.
///
/// Legacy export retained for existing TypeScript callers.
/// `filter`: `0` = Lanczos3, `1` = Bilinear.
#[wasm_bindgen]
#[must_use]
pub fn resize_rgba(
    rgba: &[u8],
    src_w: u32,
    src_h: u32,
    dst_w: u32,
    dst_h: u32,
    filter: u32,
) -> Vec<u8> {
    let crop = CropRect {
        x: 0,
        y: 0,
        w: src_w as usize,
        h: src_h as usize,
    };
    resample::resize_crop_rgba(
        rgba,
        (src_w, src_h),
        crop,
        (dst_w, dst_h),
        Filter::from_legacy_id(filter),
        false,
    )
}

/// Resize RGBA pixel buffer with v2 filter selection and optional adaptive USM.
///
/// `filter`: `0` = Lanczos3, `1` = Mitchell-Netravali, `2` = Catmull-Rom, `3` = Bilinear.
#[wasm_bindgen]
#[must_use]
pub fn resize_with_filter(
    rgba: &[u8],
    src_w: u32,
    src_h: u32,
    dst_w: u32,
    dst_h: u32,
    filter: u32,
    auto_sharpen: bool,
) -> Vec<u8> {
    let crop = CropRect {
        x: 0,
        y: 0,
        w: src_w as usize,
        h: src_h as usize,
    };
    resample::resize_crop_rgba(
        rgba,
        (src_w, src_h),
        crop,
        (dst_w, dst_h),
        Filter::from_v2_id(filter),
        auto_sharpen,
    )
}

/// Crop `(src_x, src_y, src_w, src_h)` from an `(orig_w x orig_h)` RGBA buffer
/// and resize to `(dst_w x dst_h)` in linear-light space.
///
/// `filter`: `0` = Lanczos3, `1` = Mitchell-Netravali, `2` = Catmull-Rom, `3` = Bilinear.
#[wasm_bindgen]
#[must_use]
#[allow(clippy::too_many_arguments)]
pub fn resize_crop_rgba(
    rgba: &[u8],
    orig_w: u32,
    orig_h: u32,
    src_x: u32,
    src_y: u32,
    src_w: u32,
    src_h: u32,
    dst_w: u32,
    dst_h: u32,
    filter: u32,
    auto_sharpen: bool,
) -> Vec<u8> {
    let crop = CropRect {
        x: src_x as usize,
        y: src_y as usize,
        w: src_w as usize,
        h: src_h as usize,
    };
    resample::resize_crop_rgba(
        rgba,
        (orig_w, orig_h),
        crop,
        (dst_w, dst_h),
        Filter::from_v2_id(filter),
        auto_sharpen,
    )
}

/// Suggest the optimal `[x, y, w, h]` crop rectangle for `(target_w / target_h)`
/// using Hou & Zhang (2007) Spectral Residual saliency + edge + border chroma pop.
#[wasm_bindgen]
#[must_use]
pub fn suggest_smart_crop(
    rgba: &[u8],
    src_w: u32,
    src_h: u32,
    target_w: u32,
    target_h: u32,
) -> Vec<u32> {
    saliency::suggest_smart_crop(rgba, src_w, src_h, target_w, target_h).to_vec()
}

/// Compute a `64x64` normalized `u8` (`[0, 255]`) saliency heatmap for UI overlay display.
#[wasm_bindgen]
#[must_use]
pub fn compute_saliency_heatmap(rgba: &[u8], src_w: u32, src_h: u32) -> Vec<u8> {
    saliency::compute_saliency_heatmap(rgba, src_w, src_h)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_and_v2_exports_smoke() {
        let rgba = vec![180u8; 16 * 16 * 4];
        assert_eq!(resize_rgba(&rgba, 16, 16, 8, 8, 0).len(), 8 * 8 * 4);
        assert_eq!(resize_rgba(&rgba, 16, 16, 8, 8, 1).len(), 8 * 8 * 4);
        assert_eq!(
            resize_with_filter(&rgba, 16, 16, 8, 8, 1, true).len(),
            8 * 8 * 4
        );
        assert_eq!(
            resize_crop_rgba(&rgba, 16, 16, 2, 2, 12, 12, 6, 6, 2, true).len(),
            6 * 6 * 4
        );
        assert_eq!(suggest_smart_crop(&rgba, 16, 16, 4, 5).len(), 4);
        assert_eq!(compute_saliency_heatmap(&rgba, 16, 16).len(), 64 * 64);
    }

    #[test]
    fn legacy_filter_id_1_selects_bilinear_not_mitchell() {
        let mut rgba = Vec::with_capacity(8 * 8 * 4);
        for y in 0..8 {
            for x in 0..8 {
                let v = if (x + y) % 2 == 0 { 0u8 } else { 255u8 };
                rgba.extend_from_slice(&[v, v, v, 255]);
            }
        }
        let legacy = resize_rgba(&rgba, 8, 8, 13, 13, 1);
        let v2_bilinear = resize_with_filter(&rgba, 8, 8, 13, 13, 3, false);
        assert_eq!(legacy, v2_bilinear);
    }
}
