//! `PicEdit` native PNG, perceptual metrics, and content-classifier WASM engine.
//!
//! Zero extra dependencies beyond `wasm-bindgen`, zero `unsafe`, `PolyForm` NC 1.0.0 clean.

pub mod classify;
pub mod color;
pub mod denoise;
pub mod metadata;
pub mod png_deflate;
pub mod png_encoder;
pub mod png_filter;
pub mod quantize;
pub mod rate_control;
pub mod ssim;

use std::collections::{HashMap, HashSet};
use std::hash::{BuildHasherDefault, Hasher};

use wasm_bindgen::prelude::*;

/// Fast deterministic non-cryptographic hasher avoiding `SipHash` overhead in WASM.
#[derive(Default)]
pub(crate) struct FxHasher(u64);

impl Hasher for FxHasher {
    #[inline]
    fn finish(&self) -> u64 {
        self.0
    }

    #[inline]
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.0 = (self.0.rotate_left(5) ^ u64::from(b)).wrapping_mul(0x517c_c1b7_2722_0a95);
        }
    }

    #[inline]
    fn write_u32(&mut self, i: u32) {
        self.0 = (self.0.rotate_left(5) ^ u64::from(i)).wrapping_mul(0x517c_c1b7_2722_0a95);
    }
}

pub(crate) type FastMap<K, V> = HashMap<K, V, BuildHasherDefault<FxHasher>>;
pub(crate) type FastSet<K> = HashSet<K, BuildHasherDefault<FxHasher>>;

fn checked_rgba_len(width: u32, height: u32, actual: usize) -> Option<(usize, usize)> {
    let w = width as usize;
    let h = height as usize;
    let expected = w.checked_mul(h)?.checked_mul(4)?;
    (actual == expected).then_some((w, h))
}

/// Pre-processes RGBA image using linear-light tile-gated bilateral denoise and
/// optional Oklab chroma smoothing. Preserves flat and sharp text/UI tiles untouched.
#[wasm_bindgen]
#[must_use]
pub fn optimize_for_compression(rgba: &[u8], width: u32, height: u32, strength: f32) -> Vec<u8> {
    let Some((w, h)) = checked_rgba_len(width, height, rgba.len()) else {
        return rgba.to_vec();
    };
    if strength <= 0.0 {
        return rgba.to_vec();
    }
    let mut buf = rgba.to_vec();
    let denoise_radius = if strength > 0.3 { 2 } else { 1 };
    let denoise_strength = (strength * 0.25).clamp(0.03, 0.25);
    denoise::bilateral_denoise(&mut buf, w, h, denoise_radius, denoise_strength);
    if strength > 0.5 {
        denoise::chroma_smooth(&mut buf, w, h, strength);
    }
    buf
}

/// Quantizes colors in Oklab space (variance-aware median-cut + K-means + serpentine FS dither).
/// Returns RGBA pixels (`max_colors`: `2..=256`).
#[wasm_bindgen]
#[must_use]
pub fn quantize_colors(rgba: &[u8], width: u32, height: u32, max_colors: u32) -> Vec<u8> {
    let Some((w, h)) = checked_rgba_len(width, height, rgba.len()) else {
        return rgba.to_vec();
    };
    if max_colors < 2 {
        return rgba.to_vec();
    }
    quantize::median_cut_quantize(rgba, w, h, max_colors as usize)
}

/// Fast luminance SSIM in `[0.0, 1.0]` (`1.0` = identical).
#[wasm_bindgen]
#[must_use]
pub fn calculate_ssim(img_a: &[u8], img_b: &[u8], width: u32, height: u32) -> f32 {
    let Some((w, h)) = checked_rgba_len(width, height, img_a.len()) else {
        return 0.0;
    };
    if img_b.len() != img_a.len() {
        return 0.0;
    }
    ssim::compute_ssim(img_a, img_b, w, h)
}

/// Exact Wang et al. (2003) 5-scale MS-SSIM in `[0.0, 1.0]` (`1.0` = identical).
#[wasm_bindgen]
#[must_use]
pub fn calculate_ms_ssim(img_a: &[u8], img_b: &[u8], width: u32, height: u32) -> f32 {
    let Some((w, h)) = checked_rgba_len(width, height, img_a.len()) else {
        return 0.0;
    };
    if img_b.len() != img_a.len() {
        return 0.0;
    }
    ssim::compute_ms_ssim(img_a, img_b, w, h)
}

/// Per-block SSIM heatmap row-major in `[0.0, 1.0]`.
#[wasm_bindgen]
#[must_use]
pub fn calculate_ssim_heatmap(
    img_a: &[u8],
    img_b: &[u8],
    width: u32,
    height: u32,
    block_size: u32,
) -> Vec<f32> {
    let Some((w, h)) = checked_rgba_len(width, height, img_a.len()) else {
        return Vec::new();
    };
    if img_b.len() != img_a.len() {
        return Vec::new();
    }
    ssim::compute_ssim_heatmap(img_a, img_b, w, h, block_size as usize)
}

/// Selects optimal PNG row filter types (`0=None..4=Paeth`) using 4-strategy voting.
#[wasm_bindgen]
#[must_use]
pub fn select_png_filters(rgba: &[u8], width: u32, height: u32) -> Vec<u8> {
    let Some((w, h)) = checked_rgba_len(width, height, rgba.len()) else {
        return vec![0u8; height as usize];
    };
    png_filter::select_optimal_filters(rgba, w, h, 4)
}

/// Legacy-compatible PNG encoder (`strength <= 0.0` keeps denoise OFF for lossless PNGs).
#[wasm_bindgen]
#[must_use]
pub fn compress_png(
    rgba: &[u8],
    width: u32,
    height: u32,
    strength: f32,
    max_colors: u32,
) -> Vec<u8> {
    compress_png_advanced(rgba, width, height, max_colors, strength, true, 0.75, 1)
}

/// Full native PNG encoder with explicit controls:
/// - `max_colors`: `0` = lossless auto-reduction (Gray/RGB/Indexed/GrayA/RGBA, 1/2/4/8-bit), `2..=256` = Oklab palette
/// - `denoise_strength`: `0.0` = OFF (recommended default for PNGs!)
/// - `alpha_zero`: clear hidden RGB of pixels with `alpha == 0`
/// - `dither_strength`: `0.0..=1.0` serpentine Floyd-Steinberg strength for lossy quantization
/// - `effort`: `0` = fast, `1` = balanced trial-deflate, `2` = max trial-deflate
#[wasm_bindgen]
#[must_use]
#[allow(clippy::too_many_arguments)]
pub fn compress_png_advanced(
    rgba: &[u8],
    width: u32,
    height: u32,
    max_colors: u32,
    denoise_strength: f32,
    alpha_zero: bool,
    dither_strength: f32,
    effort: u8,
) -> Vec<u8> {
    let Some((w, h)) = checked_rgba_len(width, height, rgba.len()) else {
        return Vec::new();
    };
    if w == 0 || h == 0 {
        return Vec::new();
    }

    let mut owned;
    let src = if denoise_strength > 0.0 {
        owned = rgba.to_vec();
        let radius = if denoise_strength > 0.3 { 2 } else { 1 };
        let dn_strength = (denoise_strength * 0.25).clamp(0.03, 0.25);
        denoise::bilateral_denoise(&mut owned, w, h, radius, dn_strength);
        if denoise_strength > 0.5 {
            denoise::chroma_smooth(&mut owned, w, h, denoise_strength);
        }
        owned.as_slice()
    } else {
        rgba
    };

    png_encoder::encode_png_with_options(
        src,
        w,
        h,
        png_encoder::PngEncodeOptions {
            max_colors,
            alpha_zero,
            dither_strength,
            effort,
        },
    )
}

/// Legacy-compatible image analyzer JSON preserving existing keys plus `content_class`.
/// Uses bounded unique-color tracking (capped at 4,096) for safety on large photos.
#[wasm_bindgen]
#[must_use]
pub fn analyze_image(rgba: &[u8], width: u32, height: u32) -> String {
    let Some((w, h)) = checked_rgba_len(width, height, rgba.len()) else {
        return "{}".to_string();
    };
    if w == 0 || h == 0 {
        return "{}".to_string();
    }
    let c = classify::classify_rgba(rgba, w, h);
    format!(
        r#"{{"unique_colors":{},"has_alpha":{},"is_grayscale":{},"recommended_max_colors":{},"alpha_coverage":{:.4},"content_class":"{}","noise_sigma":{:.4},"recommended_denoise":{}}}"#,
        c.unique_color_est,
        c.has_alpha,
        c.is_grayscale,
        c.recommended_max_colors,
        c.alpha_coverage,
        c.class.as_str(),
        c.noise_sigma,
        c.recommended_denoise,
    )
}

/// Full 7-class image content classifier JSON with tile noise/edge statistics.
#[wasm_bindgen]
#[must_use]
pub fn classify_image(rgba: &[u8], width: u32, height: u32) -> String {
    let Some((w, h)) = checked_rgba_len(width, height, rgba.len()) else {
        return "{}".to_string();
    };
    if w == 0 || h == 0 {
        return "{}".to_string();
    }
    classify::classify_rgba(rgba, w, h).to_json()
}

/// Magic-byte image container format sniffer (`"png"`, `"jpeg"`, `"webp"`, `"avif"`, `"jxl"`, ...).
#[wasm_bindgen]
#[must_use]
pub fn sniff_image_format(bytes: &[u8]) -> String {
    metadata::sniff_format(bytes).as_str().to_string()
}

/// Strips non-essential PNG ancillary chunks or JPEG APP/COM metadata segments.
#[wasm_bindgen]
#[must_use]
pub fn strip_image_metadata(bytes: &[u8], keep_color_profile: bool) -> Vec<u8> {
    metadata::strip_metadata(bytes, keep_color_profile)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wasm_api_empty_and_mismatch_safety() {
        assert_eq!(compress_png(&[], 0, 0, 0.0, 0), [] as [u8; 0]);
        assert_eq!(compress_png(&[1, 2, 3], 1, 1, 0.0, 0), [] as [u8; 0]);
        assert_eq!(analyze_image(&[], 0, 0), "{}");
        assert_eq!(classify_image(&[], 0, 0), "{}");
        assert_eq!(select_png_filters(&[], 0, 0), Vec::<u8>::new());
        assert!(calculate_ssim(&[], &[], 0, 0).abs() < f32::EPSILON);
        assert!(calculate_ms_ssim(&[], &[], 0, 0).abs() < f32::EPSILON);
        assert_eq!(calculate_ssim_heatmap(&[], &[], 0, 0, 8), [] as [f32; 0]);
        assert_eq!(sniff_image_format(&[]), "unknown");
        assert_eq!(strip_image_metadata(&[], false), Vec::<u8>::new());
    }

    #[test]
    fn wasm_api_compression_wins_on_synthetic_images() {
        let width = 128u32;
        let height = 128u32;
        let palette = [
            [9u8, 9, 11, 255],
            [19, 19, 22, 255],
            [28, 28, 33, 255],
            [168, 87, 62, 255],
            [207, 133, 108, 255],
            [240, 239, 244, 255],
            [139, 138, 153, 255],
            [0, 0, 0, 0],
        ];
        let mut ui = Vec::with_capacity((width * height * 4) as usize);
        for y in 0..height {
            for x in 0..width {
                let idx = if y < 16 {
                    1
                } else if x < 16 {
                    2
                } else if (40..88).contains(&x) && (40..64).contains(&y) {
                    3
                } else if x < 4 || x >= width - 4 {
                    7
                } else {
                    ((y / 16) as usize) % 6
                };
                ui.extend_from_slice(&palette[idx]);
            }
        }
        let png_bytes = compress_png(&ui, width, height, 0.0, 0);
        assert_eq!(sniff_image_format(&png_bytes), "png");
        let (_, _, bd, ct, decoded) = png_encoder::decode_png_to_rgba_for_test(&png_bytes).unwrap();
        assert_eq!((ct, bd), (3, 4));
        assert_eq!(decoded, ui);
        assert!(
            png_bytes.len() < ui.len() / 30,
            "got {} bytes",
            png_bytes.len()
        );

        let mut grad = Vec::with_capacity((width * height * 4) as usize);
        for y in 0..height {
            for x in 0..width {
                #[allow(clippy::cast_possible_truncation)]
                grad.extend_from_slice(&[(x * 2) as u8, (y * 2) as u8, ((x + y) % 256) as u8, 255]);
            }
        }
        let lossless_grad = compress_png_advanced(&grad, width, height, 0, 0.0, true, 0.0, 1);
        assert!(lossless_grad.len() < grad.len() / 50);

        let mut seed = 0x5a5a_1234_u32;
        let mut photo = Vec::with_capacity((width * height * 4) as usize);
        for y in 0..height {
            for x in 0..width {
                seed ^= seed << 13;
                seed ^= seed >> 17;
                seed ^= seed << 5;
                #[allow(clippy::cast_possible_truncation, clippy::cast_possible_wrap)]
                let jitter = (seed % 41) as i32 - 20;
                let xi = i32::try_from(x).unwrap_or(0);
                let yi = i32::try_from(y).unwrap_or(0);
                #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                let red = (xi * 2 + jitter).clamp(0, 255) as u8;
                #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                let green = (yi * 2 + jitter / 2).clamp(0, 255) as u8;
                #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                let blue = ((xi + yi) % 256 - jitter).clamp(0, 255) as u8;
                photo.extend_from_slice(&[red, green, blue, 255]);
            }
        }
        let lossless_photo = compress_png_advanced(&photo, width, height, 0, 0.0, true, 0.0, 1);
        let quant_photo = compress_png_advanced(&photo, width, height, 32, 0.0, true, 0.0, 1);
        assert!(
            quant_photo.len() < lossless_photo.len(),
            "expected quantized ({}) < lossless ({})",
            quant_photo.len(),
            lossless_photo.len()
        );
        let (_, _, _, qct, qdecoded) =
            png_encoder::decode_png_to_rgba_for_test(&quant_photo).unwrap();
        assert_eq!(qct, 3);
        assert!(calculate_ms_ssim(&photo, &qdecoded, width, height) > 0.85);

        assert_eq!(optimize_for_compression(&ui, width, height, 0.0), ui);
        assert!(analyze_image(&ui, width, height).contains("\"unique_colors\":7"));
    }
}
