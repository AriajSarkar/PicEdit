//! Fast pure-Rust 7-class image auto-classifier running on a max-256px preview thumbnail.
//! Computes bounded unique color estimate (early-exit at 4,096), alpha class, flat block ratio,
//! axis-aligned edge ratio, Immerkaer-style noise sigma, paper background ratio, and tile stats.

use crate::color::{bt709_luma_u8, srgb_to_oklab};
use crate::FastSet;

const MAX_PREVIEW_DIM: usize = 256;
const UNIQUE_CAP: usize = 4_096;
const TILE_SIZE: usize = 16;

/// Seven deterministic content classes for compression preset routing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ContentClass {
    PhotoClean,
    PhotoNoisy,
    ScreenshotText,
    UiGraphicAlpha,
    IconLogoFlat,
    GradientArt,
    DocumentScan,
}

impl ContentClass {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::PhotoClean => "PHOTO_CLEAN",
            Self::PhotoNoisy => "PHOTO_NOISY",
            Self::ScreenshotText => "SCREENSHOT_TEXT",
            Self::UiGraphicAlpha => "UI_GRAPHIC_ALPHA",
            Self::IconLogoFlat => "ICON_LOGO_FLAT",
            Self::GradientArt => "GRADIENT_ART",
            Self::DocumentScan => "DOCUMENT_SCAN",
        }
    }
}

/// Alpha channel classification.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AlphaClass {
    Opaque,
    Binary,
    Soft,
}

impl AlphaClass {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Opaque => "opaque",
            Self::Binary => "binary",
            Self::Soft => "soft",
        }
    }
}

/// Extracted classification features and routing recommendations.
#[derive(Debug, Clone)]
pub struct ImageClassification {
    pub class: ContentClass,
    pub unique_color_est: usize,
    pub alpha_class: AlphaClass,
    pub has_alpha: bool,
    pub alpha_coverage: f32,
    pub is_grayscale: bool,
    pub flat_block_ratio: f32,
    pub axis_edge_ratio: f32,
    pub noise_sigma: f32,
    pub paper_bg_ratio: f32,
    pub gradient_ratio: f32,
    pub noisy_tile_count: usize,
    pub edge_tile_count: usize,
    pub total_tile_count: usize,
    pub recommended_max_colors: u32,
    pub recommended_denoise: bool,
}

impl ImageClassification {
    /// Serializes classification stats to a compact JSON object without serde bloat.
    #[must_use]
    pub fn to_json(&self) -> String {
        format!(
            concat!(
                r#"{{"content_class":"{}","unique_colors":{},"has_alpha":{},"#,
                r#""alpha_class":"{}","alpha_coverage":{:.4},"is_grayscale":{},"#,
                r#""flat_block_ratio":{:.4},"axis_edge_ratio":{:.4},"noise_sigma":{:.4},"#,
                r#""paper_bg_ratio":{:.4},"gradient_ratio":{:.4},"#,
                r#""noisy_tile_count":{},"edge_tile_count":{},"total_tile_count":{},"#,
                r#""recommended_max_colors":{},"recommended_denoise":{}}}"#
            ),
            self.class.as_str(),
            self.unique_color_est,
            self.has_alpha,
            self.alpha_class.as_str(),
            self.alpha_coverage,
            self.is_grayscale,
            self.flat_block_ratio,
            self.axis_edge_ratio,
            self.noise_sigma,
            self.paper_bg_ratio,
            self.gradient_ratio,
            self.noisy_tile_count,
            self.edge_tile_count,
            self.total_tile_count,
            self.recommended_max_colors,
            self.recommended_denoise,
        )
    }
}

fn downsample_nearest(rgba: &[u8], w: usize, h: usize) -> (Vec<u8>, usize, usize) {
    let max_dim = w.max(h);
    if max_dim <= MAX_PREVIEW_DIM {
        return (rgba.to_vec(), w, h);
    }
    let nw = ((w * MAX_PREVIEW_DIM) / max_dim).max(1);
    let nh = ((h * MAX_PREVIEW_DIM) / max_dim).max(1);
    let mut out = Vec::with_capacity(nw * nh * 4);
    for ny in 0..nh {
        let sy = (ny * h) / nh;
        for nx in 0..nw {
            let sx = (nx * w) / nw;
            let off = (sy * w + sx) * 4;
            out.extend_from_slice(&rgba[off..off + 4]);
        }
    }
    (out, nw, nh)
}

/// Classifies an RGBA image into one of 7 compression content classes.
#[must_use]
pub fn classify_rgba(rgba: &[u8], width: usize, height: usize) -> ImageClassification {
    let fallback = empty_classification();
    let Some(npx_full) = width.checked_mul(height) else {
        return fallback;
    };
    if npx_full == 0 || rgba.len() != npx_full.saturating_mul(4) {
        return fallback;
    }

    let (thumb, tw, th) = downsample_nearest(rgba, width, height);
    let npx = tw * th;
    let color = scan_color_stats(&thumb, npx);
    let (flat_block_ratio, gradient_ratio) = compute_block_ratios(&thumb, tw, th);
    let (axis_edge_ratio, strong_edges, noise_sigma) = compute_edge_and_noise(&color.luma, tw, th);
    let (noisy_tile_count, edge_tile_count, total_tile_count) =
        compute_tile_stats(&color.luma, tw, th);

    let class = decide_class(
        color.unique_color_est,
        color.alpha_class,
        color.has_alpha,
        flat_block_ratio,
        axis_edge_ratio,
        strong_edges,
        noise_sigma,
        color.paper_bg_ratio,
        gradient_ratio,
        npx,
    );
    let recommended_max_colors = recommend_palette_size(class, color.unique_color_est);

    ImageClassification {
        class,
        unique_color_est: color.unique_color_est,
        alpha_class: color.alpha_class,
        has_alpha: color.has_alpha,
        alpha_coverage: color.alpha_coverage,
        is_grayscale: color.is_grayscale,
        flat_block_ratio,
        axis_edge_ratio,
        noise_sigma,
        paper_bg_ratio: color.paper_bg_ratio,
        gradient_ratio,
        noisy_tile_count,
        edge_tile_count,
        total_tile_count,
        recommended_max_colors,
        recommended_denoise: class == ContentClass::PhotoNoisy,
    }
}

fn empty_classification() -> ImageClassification {
    ImageClassification {
        class: ContentClass::PhotoClean,
        unique_color_est: 0,
        alpha_class: AlphaClass::Opaque,
        has_alpha: false,
        alpha_coverage: 0.0,
        is_grayscale: true,
        flat_block_ratio: 0.0,
        axis_edge_ratio: 0.0,
        noise_sigma: 0.0,
        paper_bg_ratio: 0.0,
        gradient_ratio: 0.0,
        noisy_tile_count: 0,
        edge_tile_count: 0,
        total_tile_count: 0,
        recommended_max_colors: 0,
        recommended_denoise: false,
    }
}

struct ColorStats {
    unique_color_est: usize,
    alpha_class: AlphaClass,
    has_alpha: bool,
    alpha_coverage: f32,
    is_grayscale: bool,
    paper_bg_ratio: f32,
    luma: Vec<f32>,
}

fn scan_color_stats(thumb: &[u8], npx: usize) -> ColorStats {
    let mut unique: FastSet<u32> = FastSet::default();
    let mut has_alpha = false;
    let mut has_soft_alpha = false;
    let mut alpha_pixels = 0usize;
    let mut is_grayscale = true;
    let mut paper_pixels = 0usize;
    let mut luma = vec![0.0_f32; npx];

    for (i, px) in thumb.as_chunks::<4>().0.iter().enumerate() {
        let (r, g, b, a) = (px[0], px[1], px[2], px[3]);
        if unique.len() < UNIQUE_CAP {
            let key =
                u32::from(r) | (u32::from(g) << 8) | (u32::from(b) << 16) | (u32::from(a) << 24);
            unique.insert(key);
        }
        if a < 255 {
            has_alpha = true;
            alpha_pixels += 1;
            if a > 0 {
                has_soft_alpha = true;
            }
        }
        if r.abs_diff(g) > 1 || g.abs_diff(b) > 1 {
            is_grayscale = false;
        }
        let lab = srgb_to_oklab(r, g, b);
        let chroma = (lab.a * lab.a + lab.b * lab.b).sqrt();
        if lab.l > 0.65 && chroma < 0.08 {
            paper_pixels += 1;
        }
        luma[i] = bt709_luma_u8(r, g, b);
    }

    let alpha_class = if !has_alpha {
        AlphaClass::Opaque
    } else if has_soft_alpha {
        AlphaClass::Soft
    } else {
        AlphaClass::Binary
    };

    #[allow(clippy::cast_precision_loss)]
    ColorStats {
        unique_color_est: unique.len(),
        alpha_class,
        has_alpha,
        alpha_coverage: alpha_pixels as f32 / npx as f32,
        is_grayscale,
        paper_bg_ratio: paper_pixels as f32 / npx as f32,
        luma,
    }
}

fn compute_block_ratios(thumb: &[u8], tw: usize, th: usize) -> (f32, f32) {
    let mut flat_blocks = 0usize;
    let mut grad_blocks = 0usize;
    let mut total_blocks = 0usize;
    let bw = (tw / 4).max(1);
    let bh = (th / 4).max(1);
    for by in 0..bh {
        let y0 = by * 4;
        let y1 = (y0 + 4).min(th);
        for bx in 0..bw {
            let x0 = bx * 4;
            let x1 = (x0 + 4).min(tw);
            let mut min_c = [255u8; 3];
            let mut max_c = [0u8; 3];
            for y in y0..y1 {
                for x in x0..x1 {
                    let off = (y * tw + x) * 4;
                    for c in 0..3 {
                        min_c[c] = min_c[c].min(thumb[off + c]);
                        max_c[c] = max_c[c].max(thumb[off + c]);
                    }
                }
            }
            let max_range = (max_c[0] - min_c[0])
                .max(max_c[1] - min_c[1])
                .max(max_c[2] - min_c[2]);
            total_blocks += 1;
            if max_range <= 2 {
                flat_blocks += 1;
            } else if max_range <= 28 {
                grad_blocks += 1;
            }
        }
    }
    #[allow(clippy::cast_precision_loss)]
    let denom = total_blocks.max(1) as f32;
    #[allow(clippy::cast_precision_loss)]
    (flat_blocks as f32 / denom, grad_blocks as f32 / denom)
}

fn compute_edge_and_noise(luma: &[f32], tw: usize, th: usize) -> (f32, usize, f32) {
    let mut axis_edges = 0usize;
    let mut strong_edges = 0usize;
    let mut lap_abs_sum = 0.0_f64;
    let mut lap_count = 0usize;

    for y in 1..th.saturating_sub(1) {
        let row = y * tw;
        for x in 1..tw.saturating_sub(1) {
            let center = luma[row + x];
            let left = luma[row + x - 1];
            let right = luma[row + x + 1];
            let up = luma[row - tw + x];
            let down = luma[row + tw + x];
            let gx = (right - left).abs();
            let gy = (down - up).abs();
            if gx > 24.0 || gy > 24.0 {
                strong_edges += 1;
                if (gx > 24.0 && gy < 6.0) || (gy > 24.0 && gx < 6.0) {
                    axis_edges += 1;
                }
            } else {
                // Immerkaer (1996) noise kernel [1 -2 1; -2 4 -2; 1 -2 1].
                let ul = luma[row - tw + x - 1];
                let ur = luma[row - tw + x + 1];
                let dl = luma[row + tw + x - 1];
                let dr = luma[row + tw + x + 1];
                let resp = (ul - 2.0 * up + ur - 2.0 * left + 4.0 * center - 2.0 * right + dl
                    - 2.0 * down
                    + dr)
                    .abs();
                lap_abs_sum += f64::from(resp);
                lap_count += 1;
            }
        }
    }

    #[allow(clippy::cast_precision_loss)]
    let axis_edge_ratio = if strong_edges > 0 {
        axis_edges as f32 / strong_edges as f32
    } else {
        0.0
    };
    // Immerkaer scale factor: sqrt(pi/2) / 6 ≈ 0.2089.
    #[allow(clippy::cast_precision_loss, clippy::cast_possible_truncation)]
    let noise_sigma = if lap_count > 0 {
        ((lap_abs_sum / lap_count as f64) * 0.208_885_69) as f32
    } else {
        0.0
    };
    (axis_edge_ratio, strong_edges, noise_sigma)
}

fn compute_tile_stats(luma: &[f32], tw: usize, th: usize) -> (usize, usize, usize) {
    let tiles_w = tw.div_ceil(TILE_SIZE);
    let tiles_h = th.div_ceil(TILE_SIZE);
    let mut noisy_tile_count = 0usize;
    let mut edge_tile_count = 0usize;
    for ty in 0..tiles_h {
        let y0 = (ty * TILE_SIZE).max(1);
        let y1 = ((ty + 1) * TILE_SIZE).min(th.saturating_sub(1));
        for tx in 0..tiles_w {
            let x0 = (tx * TILE_SIZE).max(1);
            let x1 = ((tx + 1) * TILE_SIZE).min(tw.saturating_sub(1));
            let mut t_edges = 0usize;
            let mut t_n = 0usize;
            let mut t_lap = 0.0_f64;
            let mut t_lap_n = 0usize;
            for y in y0..y1 {
                let row = y * tw;
                for x in x0..x1 {
                    let gx = (luma[row + x + 1] - luma[row + x - 1]).abs();
                    let gy = (luma[row + tw + x] - luma[row - tw + x]).abs();
                    t_n += 1;
                    if gx > 32.0 || gy > 32.0 {
                        t_edges += 1;
                    } else {
                        let resp = (luma[row + x - 1]
                            + luma[row + x + 1]
                            + luma[row - tw + x]
                            + luma[row + tw + x]
                            - 4.0 * luma[row + x])
                            .abs();
                        t_lap += f64::from(resp);
                        t_lap_n += 1;
                    }
                }
            }
            if t_n > 0 && t_edges * 5 > t_n {
                edge_tile_count += 1;
            }
            #[allow(clippy::cast_precision_loss)]
            if t_lap_n > 0 && (t_lap / t_lap_n as f64) >= 3.0 {
                noisy_tile_count += 1;
            }
        }
    }
    (noisy_tile_count, edge_tile_count, tiles_w * tiles_h)
}

#[allow(clippy::too_many_arguments)]
fn decide_class(
    unique_color_est: usize,
    alpha_class: AlphaClass,
    has_alpha: bool,
    flat_block_ratio: f32,
    axis_edge_ratio: f32,
    strong_edges: usize,
    noise_sigma: f32,
    paper_bg_ratio: f32,
    gradient_ratio: f32,
    npx: usize,
) -> ContentClass {
    if paper_bg_ratio > 0.45 && axis_edge_ratio > 0.55 && strong_edges >= 12 && !has_alpha {
        ContentClass::DocumentScan
    } else if alpha_class == AlphaClass::Soft && flat_block_ratio > 0.30 {
        ContentClass::UiGraphicAlpha
    } else if axis_edge_ratio > 0.60
        && flat_block_ratio > 0.35
        && noise_sigma < 2.5
        && unique_color_est > 16
    {
        ContentClass::ScreenshotText
    } else if unique_color_est <= 256 && (flat_block_ratio > 0.50 || has_alpha) && noise_sigma < 1.5
    {
        ContentClass::IconLogoFlat
    } else if gradient_ratio > 0.35 && noise_sigma < 2.0 && strong_edges < npx / 16 {
        ContentClass::GradientArt
    } else if noise_sigma >= 2.5 {
        ContentClass::PhotoNoisy
    } else if axis_edge_ratio > 0.60 && flat_block_ratio > 0.35 {
        ContentClass::ScreenshotText
    } else {
        ContentClass::PhotoClean
    }
}

fn recommend_palette_size(class: ContentClass, unique_color_est: usize) -> u32 {
    match class {
        ContentClass::IconLogoFlat if unique_color_est > 1 => {
            #[allow(clippy::cast_possible_truncation)]
            {
                unique_color_est.next_power_of_two().min(256) as u32
            }
        }
        ContentClass::ScreenshotText | ContentClass::UiGraphicAlpha => {
            if unique_color_est <= 256 {
                #[allow(clippy::cast_possible_truncation)]
                {
                    unique_color_est.next_power_of_two().clamp(2, 256) as u32
                }
            } else {
                256
            }
        }
        _ => 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn distinguishes_all_key_content_classes() {
        let width = 64usize;
        let height = 64usize;

        // 1) Flat logo/icon with binary alpha
        let mut icon = vec![0u8; width * height * 4];
        for y in 0..height {
            for x in 0..width {
                let off = (y * width + x) * 4;
                if (16..48).contains(&x) && (16..48).contains(&y) {
                    icon[off..off + 4].copy_from_slice(&[200, 60, 40, 255]);
                }
            }
        }
        assert_eq!(
            classify_rgba(&icon, width, height).class,
            ContentClass::IconLogoFlat
        );

        // 2) Document scan: bright neutral paper background (opaque!) + dark axis-aligned text lines
        let mut doc = [245u8, 245, 245, 255].repeat(width * height);
        for y in (8..56).step_by(8) {
            for x in 8..56 {
                if x % 6 != 0 {
                    let off = (y * width + x) * 4;
                    doc[off..off + 4].copy_from_slice(&[30, 30, 30, 255]);
                }
            }
        }
        assert_eq!(
            classify_rgba(&doc, width, height).class,
            ContentClass::DocumentScan
        );

        // 3) Dark UI screenshot with crisp text/bars (> 16 colors, dark bg)
        let mut shot = Vec::with_capacity(width * height * 4);
        for y in 0..height {
            for x in 0..width {
                if y == 20 || y == 36 || (x == 16 && y > 10 && y < 54) {
                    shot.extend_from_slice(&[230, 235, 240, 255]);
                } else if y < 12 {
                    #[allow(clippy::cast_possible_truncation)]
                    shot.extend_from_slice(&[40, (40 + x / 3) as u8, (60 + y) as u8, 255]);
                } else {
                    shot.extend_from_slice(&[19, 19, 24, 255]);
                }
            }
        }
        assert_eq!(
            classify_rgba(&shot, width, height).class,
            ContentClass::ScreenshotText
        );

        // 4) UI graphic with soft alpha
        let mut ui = Vec::with_capacity(width * height * 4);
        for y in 0..height {
            for x in 0..width {
                let a = if (16..48).contains(&x) && (16..48).contains(&y) {
                    if x < 24 {
                        140
                    } else {
                        255
                    }
                } else {
                    0
                };
                ui.extend_from_slice(&[168, 87, 62, a]);
            }
        }
        assert_eq!(
            classify_rgba(&ui, width, height).class,
            ContentClass::UiGraphicAlpha
        );

        // 5) Smooth gradient art
        let mut grad = Vec::with_capacity(width * height * 4);
        for y in 0..height {
            for x in 0..width {
                #[allow(clippy::cast_possible_truncation)]
                grad.extend_from_slice(&[(x * 4) as u8, (y * 4) as u8, ((x + y) * 2) as u8, 255]);
            }
        }
        assert_eq!(
            classify_rgba(&grad, width, height).class,
            ContentClass::GradientArt
        );

        // 6) Noisy photo (many colors + strong high-frequency ISO grain)
        let mut seed = 0x1337_cafe_u32;
        let mut noisy = Vec::with_capacity(width * height * 4);
        for y in 0..height {
            for x in 0..width {
                seed ^= seed << 13;
                seed ^= seed >> 17;
                seed ^= seed << 5;
                #[allow(clippy::cast_possible_truncation, clippy::cast_possible_wrap)]
                let jitter = ((seed as i32) % 35) - 17;
                let xi = i32::try_from(x).unwrap_or(0);
                let yi = i32::try_from(y).unwrap_or(0);
                #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                let red = (xi * 3 + jitter).clamp(0, 255) as u8;
                #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                let green = (yi * 3 + jitter).clamp(0, 255) as u8;
                #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                let blue = ((xi + yi) * 2 - jitter).clamp(0, 255) as u8;
                noisy.extend_from_slice(&[red, green, blue, 255]);
            }
        }
        let noisy_cls = classify_rgba(&noisy, width, height);
        assert_eq!(noisy_cls.class, ContentClass::PhotoNoisy);
        assert!(noisy_cls.recommended_denoise);
    }

    #[test]
    fn empty_and_1x1_never_panic() {
        let _ = classify_rgba(&[], 0, 0);
        let _ = classify_rgba(&[10, 20, 30, 255], 1, 1);
    }
}
