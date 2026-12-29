mod denoise;
mod png_encoder;
mod png_filter;
mod quantize;
mod ssim;

use wasm_bindgen::prelude::*;

// PicEdit — Image Compression Pipeline (WASM)
//
// Pipeline: Adaptive Denoise → Perceptual Quantization → Filter Select → PNG Encode
//
// Algorithms:
// - Bilateral denoise: Edge-preserving noise removal (noise compresses poorly)
// - Weighted histogram + variance-aware median-cut quantization
// - K-means palette refinement: Optimal palette via iterative convergence
// - Floyd-Steinberg dithering with edge-sensitive strength
// - 4-strategy PNG filter selection (MinSum + Entropy + Bigrams + BigEnt voting)
// - Native PNG encoder: owns final bitstream via miniz_oxide deflate
// - SSIM computation: Structural similarity for quality verification

/// Pre-process image for maximum compression efficiency.
/// Applies adaptive denoising to remove high-frequency noise that wastes bits.
/// Returns pre-processed RGBA buffer.
#[wasm_bindgen]
pub fn optimize_for_compression(
    rgba: &[u8],
    width: u32,
    height: u32,
    strength: f32, // 0.0-1.0: compression aggressiveness
) -> Vec<u8> {
    let w = width as usize;
    let h = height as usize;
    if rgba.len() != w * h * 4 {
        return rgba.to_vec();
    }

    let mut buf = rgba.to_vec();

    // Stage 1: Edge-preserving denoise (removes noise that inflates file size)
    // Stronger compression = more aggressive denoising
    let denoise_radius = if strength > 0.3 { 2 } else { 1 };
    let denoise_strength = (strength * 0.5).clamp(0.05, 0.4);
    denoise::bilateral_denoise(&mut buf, w, h, denoise_radius, denoise_strength);

    // Stage 2: Chroma smoothing for areas with low luminance contrast
    // Human eyes are less sensitive to color than brightness
    if strength > 0.5 {
        denoise::chroma_smooth(&mut buf, w, h, strength);
    }

    buf
}

/// Quantize colors using median-cut algorithm with Floyd-Steinberg dithering.
/// Reduces unique color count for better compression.
/// `max_colors`: target palette size (2-256)
#[wasm_bindgen]
pub fn quantize_colors(rgba: &[u8], width: u32, height: u32, max_colors: u32) -> Vec<u8> {
    let w = width as usize;
    let h = height as usize;
    if rgba.len() != w * h * 4 || max_colors < 2 {
        return rgba.to_vec();
    }

    quantize::median_cut_quantize(rgba, w, h, max_colors as usize)
}

/// Calculate Structural Similarity Index (SSIM) between two images.
/// Returns value in [0, 1] where 1 = identical.
/// Uses luminance channel for fast computation.
#[wasm_bindgen]
pub fn calculate_ssim(img_a: &[u8], img_b: &[u8], width: u32, height: u32) -> f32 {
    let w = width as usize;
    let h = height as usize;
    let npx = w * h;
    if img_a.len() != npx * 4 || img_b.len() != npx * 4 {
        return 0.0;
    }

    ssim::compute_ssim(img_a, img_b, w, h)
}

/// Calculate Multi-Scale SSIM (MS-SSIM) between two images.
/// More accurate than single-scale SSIM for perceptual quality assessment.
/// Returns value in [0, 1] where 1 = identical.
#[wasm_bindgen]
pub fn calculate_ms_ssim(img_a: &[u8], img_b: &[u8], width: u32, height: u32) -> f32 {
    let w = width as usize;
    let h = height as usize;
    let npx = w * h;
    if img_a.len() != npx * 4 || img_b.len() != npx * 4 {
        return 0.0;
    }

    ssim::compute_ms_ssim(img_a, img_b, w, h)
}

/// Compute per-block quality heatmap.
/// Returns flat Vec<f32>: SSIM score per block_size×block_size tile, row-major.
/// Use to identify worst-quality regions for adaptive compression decisions.
#[wasm_bindgen]
pub fn calculate_ssim_heatmap(
    img_a: &[u8],
    img_b: &[u8],
    width: u32,
    height: u32,
    block_size: u32,
) -> Vec<f32> {
    let w = width as usize;
    let h = height as usize;
    let npx = w * h;
    if img_a.len() != npx * 4 || img_b.len() != npx * 4 {
        return vec![];
    }

    ssim::compute_ssim_heatmap(img_a, img_b, w, h, block_size as usize)
}

/// Select optimal PNG row filters for each scanline.
/// Returns a byte array where byte[i] = optimal filter type for row i.
/// Filter types: 0=None, 1=Sub, 2=Up, 3=Average, 4=Paeth
#[wasm_bindgen]
pub fn select_png_filters(rgba: &[u8], width: u32, height: u32) -> Vec<u8> {
    let w = width as usize;
    let h = height as usize;
    if rgba.len() != w * h * 4 {
        return vec![0u8; h];
    }

    // Input is always RGBA (4 channels) for the public API
    png_filter::select_optimal_filters(rgba, w, h, 4)
}

/// Full PNG compression pipeline — owns the entire bitstream.
///
/// Pipeline:
///   1. Optional bilateral denoise (removes noise that inflates file size)
///   2. Optional color quantization (palette reduction for screenshots/icons)
///   3. 4-strategy optimal filter selection per row
///   4. Native deflate via miniz_oxide (level 6)
///   5. PNG file wrapping (IHDR + IDAT + IEND + CRC)
///
/// `max_colors`: 0 = skip quantization, 2-256 = palette size
/// `strength`: 0.0-1.0 denoise aggressiveness (0 = skip denoise)
/// Returns complete PNG file bytes ready to save/download.
#[wasm_bindgen]
pub fn compress_png(
    rgba: &[u8],
    width: u32,
    height: u32,
    strength: f32,
    max_colors: u32,
) -> Vec<u8> {
    let w = width as usize;
    let h = height as usize;
    if rgba.len() != w * h * 4 {
        return Vec::new();
    }

    let mut buf = rgba.to_vec();

    // Stage 1: Denoise if requested
    if strength > 0.0 {
        let radius = if strength > 0.3 { 2 } else { 1 };
        let dn_strength = (strength * 0.5).clamp(0.05, 0.4);
        denoise::bilateral_denoise(&mut buf, w, h, radius, dn_strength);
        if strength > 0.5 {
            denoise::chroma_smooth(&mut buf, w, h, strength);
        }
    }

    // Stage 2: Color quantization if requested
    if max_colors >= 2 {
        buf = quantize::median_cut_quantize(&buf, w, h, max_colors as usize);
    }

    // Stage 3+4+5: Encode to PNG with optimal filters + native deflate
    png_encoder::encode_rgba_to_png(&buf, w, h)
}

/// Analyze image and return compression recommendations as a JSON string.
/// Returns: { "unique_colors": N, "has_alpha": bool, "is_grayscale": bool,
///            "recommended_max_colors": N, "alpha_coverage": f32 }
#[wasm_bindgen]
pub fn analyze_image(rgba: &[u8], width: u32, height: u32) -> String {
    let w = width as usize;
    let h = height as usize;
    let npx = w * h;
    if rgba.len() != npx * 4 {
        return "{}".to_string();
    }

    let mut unique_colors = std::collections::HashSet::new();
    let mut has_alpha = false;
    let mut alpha_pixels = 0u32;
    let mut is_grayscale = true;

    for i in 0..npx {
        let off = i * 4;
        let r = rgba[off];
        let g = rgba[off + 1];
        let b = rgba[off + 2];
        let a = rgba[off + 3];

        let key = (r as u32) | ((g as u32) << 8) | ((b as u32) << 16) | ((a as u32) << 24);
        unique_colors.insert(key);

        if a < 255 { has_alpha = true; alpha_pixels += 1; }
        if r != g || g != b { is_grayscale = false; }
    }

    let n_unique = unique_colors.len();
    let alpha_coverage = alpha_pixels as f32 / npx as f32;

    // Recommend a palette size only if the image would actually benefit.
    // Never return 1: the encoder only quantizes when max_colors >= 2, so 1 is
    // a dead value that misleads callers. Solid-color images get 0 (skip quant).
    let recommended_max_colors = if n_unique <= 256 {
        let p2 = n_unique.next_power_of_two().min(256);
        if p2 < 2 { 0 } else { p2 } // 0 = solid fill, no palette needed
    } else if n_unique <= 1024 {
        256
    } else {
        0 // image has too many colors for palette coding to help much
    };

    format!(
        r#"{{"unique_colors":{n_unique},"has_alpha":{has_alpha},"is_grayscale":{is_grayscale},"recommended_max_colors":{recommended_max_colors},"alpha_coverage":{alpha_coverage:.4}}}"#
    )
}
