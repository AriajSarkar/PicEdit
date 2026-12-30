//! Pure-Rust document detection, perspective rectification, and scan enhancement.

pub mod contours;
pub mod edges;
pub mod enhance;
pub mod homography;
pub mod hough;
pub mod metrics;
pub mod preprocess;
pub mod quad;

use wasm_bindgen::prelude::*;

use contours::{
    contour_area, convex_hull, douglas_peucker_closed, polygon_perimeter, trace_external_contours,
};
use edges::{
    compute_edge_alignment, compute_gradients, hysteresis_edges, local_threshold_edges,
    otsu_canny_thresholds, GradientMap,
};
use enhance::{apply_enhance, ScanPreset};
use homography::{estimate_output_dimensions, warp_perspective_rgba};
use hough::detect_quad_hough;
use metrics::{analyze_quality, laplacian_variance_roi};
use preprocess::{
    dilate_binary_3x3, downscale_rgba_to_chroma, downscale_rgba_to_gray, gaussian_blur_5x5,
    morph_close, rgba_len,
};
use quad::{order_corners, score_quad, validate_quad, Point, Quad};

const LIVE_LOCK_THRESHOLD: f32 = 0.50;
const EARLY_EXIT_SCORE: f32 = 0.78;
const HOUGH_TRIGGER_SCORE: f32 = 0.60;

/// Detects the primary document quad in an RGBA image.
///
/// Returns 12 floats:
/// `[found, is_valid, score, sharpness, tl_x, tl_y, tr_x, tr_y, br_x, br_y, bl_x, bl_y]`,
/// with corner coordinates normalized to `[0.0, 1.0]`.
/// When `thorough` is `true`, Pass 3 (Hough line-intersection fallback) runs if contour
/// passes score below `0.60`.
#[wasm_bindgen]
#[must_use]
pub fn detect_document_quad(rgba: &[u8], width: u32, height: u32, thorough: bool) -> Vec<f32> {
    let mut out = vec![0.0_f32; 12];
    let w = width as usize;
    let h = height as usize;
    let Some(expected) = rgba_len(w, h) else {
        return out;
    };
    if w < 8 || h < 8 || rgba.len() < expected {
        return out;
    }

    let max_side = if thorough { 768 } else { 512 };
    let (gray, _sx, _sy) = downscale_rgba_to_gray(&rgba[..expected], w, h, max_side);
    if gray.width < 8 || gray.height < 8 {
        return out;
    }

    out[3] = laplacian_variance_roi(&gray);

    let blurred = gaussian_blur_5x5(&gray);
    let gmap = compute_gradients(&blurred);
    let mut best: Option<(Quad, f32)> = None;

    // Pass 1: Adaptive Otsu Canny on blurred luminance (preserves crisp corners).
    if let Some((low, high)) = otsu_canny_thresholds(&gmap) {
        let edges = hysteresis_edges(&gmap, low, high);
        let closed_edges = dilate_binary_3x3(&edges, gmap.width, gmap.height);
        consider_best(
            &mut best,
            find_best_quad_from_mask(&closed_edges, &gmap, low),
        );
    }

    // Pass 2: Morphological closing (suppresses interior printed text), local threshold, and chroma.
    if best.map_or(0.0, |(_, s)| s) < EARLY_EXIT_SCORE {
        let text_suppressed = morph_close(&blurred, 2);
        let grad_closed = compute_gradients(&text_suppressed);
        if let Some((low, high)) = otsu_canny_thresholds(&grad_closed) {
            let edges = hysteresis_edges(&grad_closed, low, high);
            let dilated = dilate_binary_3x3(&edges, grad_closed.width, grad_closed.height);
            consider_best(
                &mut best,
                find_best_quad_from_mask(&dilated, &grad_closed, low),
            );
        }

        if best.map_or(0.0, |(_, s)| s) < EARLY_EXIT_SCORE {
            let radius = (gray.width.min(gray.height) / 18).clamp(4, 18);
            let local_mask = local_threshold_edges(&text_suppressed, radius, 7);
            let ref_low = otsu_canny_thresholds(&gmap).map_or(24, |(l, _)| l);
            consider_best(
                &mut best,
                find_best_quad_from_mask(&local_mask, &gmap, ref_low),
            );
        }

        if best.map_or(0.0, |(_, s)| s) < HOUGH_TRIGGER_SCORE {
            let chroma = downscale_rgba_to_chroma(&rgba[..expected], w, h, gray.width, gray.height);
            let chroma_blur = gaussian_blur_5x5(&chroma);
            let grad_c = compute_gradients(&chroma_blur);
            if let Some((low_c, high_c)) = otsu_canny_thresholds(&grad_c) {
                let edges_c = hysteresis_edges(&grad_c, low_c, high_c);
                let dilated_c = dilate_binary_3x3(&edges_c, grad_c.width, grad_c.height);
                consider_best(
                    &mut best,
                    find_best_quad_from_mask(&dilated_c, &grad_c, low_c),
                );
            }
        }
    }

    // Pass 3: Gradient-guided Hough line-intersection fallback (thorough static mode).
    if thorough && best.map_or(0.0, |(_, s)| s) < HOUGH_TRIGGER_SCORE {
        let low = otsu_canny_thresholds(&gmap).map_or(24, |(l, _)| l);
        consider_best(&mut best, detect_quad_hough(&gmap, low));
    }

    if let Some((quad, score)) = best {
        #[allow(clippy::cast_precision_loss)]
        let norm_w = gray.width as f32;
        #[allow(clippy::cast_precision_loss)]
        let norm_h = gray.height as f32;
        out[0] = 1.0;
        out[1] = if score >= LIVE_LOCK_THRESHOLD {
            1.0
        } else {
            0.0
        };
        out[2] = score;
        for (i, pt) in quad.iter().enumerate() {
            out[4 + i * 2] = (pt.x / norm_w).clamp(0.0, 1.0);
            out[4 + i * 2 + 1] = (pt.y / norm_h).clamp(0.0, 1.0);
        }
    }

    out
}

/// Estimates rectified output `[dst_w, dst_h]` using guarded Zhang & He single-view geometry
/// (pass `focal_px = 0.0` when EXIF focal length is unavailable).
#[wasm_bindgen]
#[must_use]
pub fn estimate_warp_size(
    corners_px: &[f32],
    src_w: u32,
    src_h: u32,
    focal_px: f32,
    max_edge: u32,
) -> Vec<u32> {
    let Some(quad) = parse_quad(corners_px) else {
        return vec![0, 0];
    };
    if src_w == 0 || src_h == 0 {
        return vec![0, 0];
    }
    let ordered = order_corners(quad);
    let (dw, dh) = estimate_output_dimensions(ordered, src_w, src_h, focal_px, max_edge);
    vec![dw, dh]
}

/// Rectifies the document quad in `corners_px` (`[tl_x, tl_y, tr_x, tr_y, br_x, br_y, bl_x, bl_y]`)
/// into a `dst_w × dst_h` RGBA image using Hartley-normalized DLT and Q15 bilinear inverse warp.
#[wasm_bindgen]
#[must_use]
pub fn warp_perspective(
    rgba: &[u8],
    src_w: u32,
    src_h: u32,
    corners_px: &[f32],
    dst_w: u32,
    dst_h: u32,
) -> Vec<u8> {
    let Some(quad) = parse_quad(corners_px) else {
        return Vec::new();
    };
    if !quad.iter().all(|p| p.is_finite()) {
        return Vec::new();
    }
    let ordered = order_corners(quad);
    warp_perspective_rgba(
        rgba,
        src_w as usize,
        src_h as usize,
        ordered,
        dst_w as usize,
        dst_h as usize,
    )
}

/// Enhances a scanned RGBA image.
///
/// `preset`: `0` = Original, `1` = Magic Color, `2` = Shadow-Removed,
/// `3` = Sauvola B&W (Chan 2019 sliding window), `4` = Grayscale contrast.
/// `strength`: `0.0..=1.0` (e.g., `0.5` default).
#[wasm_bindgen]
#[must_use]
pub fn enhance_scan(rgba: &[u8], width: u32, height: u32, preset: u8, strength: f32) -> Vec<u8> {
    apply_enhance(
        rgba,
        width as usize,
        height as usize,
        ScanPreset::from_u8(preset),
        strength,
    )
}

/// Computes scan quality diagnostics over an RGBA frame and optional normalized quad (8 floats or empty).
///
/// Returns 5 floats: `[blur_variance, glare_fraction, mean_brightness, shadow_balance, coverage]`.
#[wasm_bindgen]
#[must_use]
pub fn analyze_scan_quality(
    rgba: &[u8],
    width: u32,
    height: u32,
    corners_norm: &[f32],
) -> Vec<f32> {
    let quad_opt = parse_quad(corners_norm)
        .filter(|q| q.iter().all(|p| p.is_finite()))
        .map(order_corners);
    let q = analyze_quality(rgba, width as usize, height as usize, quad_opt);
    vec![
        q.blur_variance,
        q.glare_fraction,
        q.mean_brightness,
        q.shadow_balance,
        q.coverage,
    ]
}

fn consider_best(best: &mut Option<(Quad, f32)>, candidate: Option<(Quad, f32)>) {
    if let Some((q, s)) = candidate {
        if s > best.map_or(0.0, |(_, cur)| cur) {
            *best = Some((q, s));
        }
    }
}

fn find_best_quad_from_mask(
    mask: &[u8],
    grad: &GradientMap,
    low_thresh: u16,
) -> Option<(Quad, f32)> {
    let w = grad.width;
    let h = grad.height;
    #[allow(clippy::cast_precision_loss)]
    let wf = w as f32;
    #[allow(clippy::cast_precision_loss)]
    let hf = h as f32;
    let frame_area = wf * hf;
    if frame_area <= 0.0 {
        return None;
    }

    let contours = trace_external_contours(mask, w, h, 16);
    let mut best: Option<(Quad, f32)> = None;

    for contour in contours {
        let hull = convex_hull(&contour);
        if hull.len() < 4 {
            continue;
        }
        let area_ratio = contour_area(&hull) / frame_area;
        if !(0.06..=0.985).contains(&area_ratio) {
            continue;
        }
        let peri = polygon_perimeter(&hull);
        if peri <= 1.0 {
            continue;
        }

        for eps_factor in [0.02_f32, 0.03, 0.045, 0.06] {
            let approx = douglas_peucker_closed(&hull, eps_factor * peri);
            if approx.len() != 4 {
                continue;
            }
            let quad = order_corners([approx[0], approx[1], approx[2], approx[3]]);
            if !validate_quad(quad, wf, hf) {
                continue;
            }
            let edge_score = compute_edge_alignment(quad, grad, low_thresh);
            let score = score_quad(quad, wf, hf, edge_score);
            consider_best(&mut best, Some((quad, score)));
        }
    }

    best
}

fn parse_quad(slice: &[f32]) -> Option<Quad> {
    if slice.len() < 8 {
        return None;
    }
    Some([
        Point::new(slice[0], slice[1]),
        Point::new(slice[2], slice[3]),
        Point::new(slice[4], slice[5]),
        Point::new(slice[6], slice[7]),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;
    use homography::{compute_homography, project_point};

    fn render_synthetic_page(
        w: usize,
        h: usize,
        quad_px: Quad,
        bg: [u8; 3],
        fg: [u8; 3],
        with_text: bool,
    ) -> Vec<u8> {
        let mut rgba = vec![0_u8; w * h * 4];
        for px in rgba.as_chunks_mut::<4>().0 {
            *px = [bg[0], bg[1], bg[2], 255];
        }
        let unit = [
            Point::new(0.0, 0.0),
            Point::new(1.0, 0.0),
            Point::new(1.0, 1.0),
            Point::new(0.0, 1.0),
        ];
        let h_inv = compute_homography(quad_px, unit).expect("synthetic homography");
        for y in 0..h {
            for x in 0..w {
                #[allow(clippy::cast_precision_loss)]
                let Some(uv) = project_point(&h_inv, Point::new(x as f32, y as f32)) else {
                    continue;
                };
                if (0.0..=1.0).contains(&uv.x) && (0.0..=1.0).contains(&uv.y) {
                    let is_text = with_text
                        && (0.14..0.86).contains(&uv.x)
                        && (0.15..0.85).contains(&uv.y)
                        && ((uv.y * 14.0).fract() < 0.25);
                    let col = if is_text { [30, 30, 35] } else { fg };
                    let off = (y * w + x) * 4;
                    rgba[off..off + 4].copy_from_slice(&[col[0], col[1], col[2], 255]);
                }
            }
        }
        rgba
    }

    #[test]
    fn detects_skewed_light_and_dark_documents() {
        let w = 240_usize;
        let h = 240_usize;
        let target = order_corners([
            Point::new(48.0, 36.0),
            Point::new(186.0, 26.0),
            Point::new(204.0, 206.0),
            Point::new(34.0, 194.0),
        ]);

        // White page with interior printed text lines on dark desk.
        let light_on_dark =
            render_synthetic_page(w, h, target, [32, 30, 28], [238, 236, 230], true);
        let det1 = detect_document_quad(&light_on_dark, 240, 240, false);
        assert_eq!(det1[0], 1.0, "light page not found");
        assert_eq!(det1[1], 1.0, "light page invalid score={}", det1[2]);
        for (i, want) in target.iter().enumerate() {
            let got = Point::new(det1[4 + i * 2] * 240.0, det1[4 + i * 2 + 1] * 240.0);
            assert!(
                got.dist(*want) <= 5.0,
                "light corner {i}: got {got:?}, want {want:?}, all={det1:?}"
            );
        }

        // Dark page on light background.
        let dark_on_light =
            render_synthetic_page(w, h, target, [235, 235, 235], [40, 45, 55], false);
        let det2 = detect_document_quad(&dark_on_light, 240, 240, false);
        assert_eq!(det2[0], 1.0, "dark page not found");
        assert_eq!(det2[1], 1.0, "dark page invalid score={}", det2[2]);
        for (i, want) in target.iter().enumerate() {
            let got = Point::new(det2[4 + i * 2] * 240.0, det2[4 + i * 2 + 1] * 240.0);
            assert!(
                got.dist(*want) <= 5.0,
                "dark corner {i}: got {got:?}, want {want:?}"
            );
        }
    }

    #[test]
    fn detects_equal_luminance_colored_page_via_chroma_pass() {
        let w = 200_usize;
        let h = 200_usize;
        let target = order_corners([
            Point::new(35.0, 30.0),
            Point::new(165.0, 35.0),
            Point::new(170.0, 170.0),
            Point::new(30.0, 165.0),
        ]);
        // Match BT.709 luminance (~160) between gray desk and saturated blue card.
        let bg = [160_u8, 160, 160];
        let fg = [142_u8, 152, 245];
        let img = render_synthetic_page(w, h, target, bg, fg, false);
        let det = detect_document_quad(&img, 200, 200, true);
        assert_eq!(det[0], 1.0, "chroma page not found");
        assert!(det[2] >= 0.50, "score too low: {}", det[2]);
    }

    #[test]
    fn end_to_end_pipeline_and_degenerate_inputs_never_panic() {
        assert_eq!(detect_document_quad(&[], 0, 0, true)[0], 0.0);
        assert_eq!(detect_document_quad(&[0; 16], 2, 2, true)[0], 0.0);
        assert_eq!(detect_document_quad(&[128; 16], u32::MAX, 2, true)[0], 0.0);
        assert_eq!(warp_perspective(&[], 0, 0, &[], 10, 10).len(), 0);
        assert_eq!(enhance_scan(&[], 0, 0, 3, 0.5).len(), 0);
        assert_eq!(estimate_warp_size(&[], 100, 100, 0.0, 1000), vec![0, 0]);
        assert_eq!(analyze_scan_quality(&[], 0, 0, &[]).len(), 5);

        let w = 160_usize;
        let h = 160_usize;
        let target = order_corners([
            Point::new(24.0, 24.0),
            Point::new(136.0, 24.0),
            Point::new(136.0, 136.0),
            Point::new(24.0, 136.0),
        ]);
        let img = render_synthetic_page(w, h, target, [20, 20, 20], [240, 240, 240], true);
        let det = detect_document_quad(&img, 160, 160, true);
        assert_eq!(det[1], 1.0);
        let corners_px: Vec<f32> = (0..4)
            .flat_map(|i| [det[4 + i * 2] * 160.0, det[4 + i * 2 + 1] * 160.0])
            .collect();
        let dims = estimate_warp_size(&corners_px, 160, 160, 0.0, 512);
        assert!(dims[0] >= 100 && dims[1] >= 100);
        let warped = warp_perspective(&img, 160, 160, &corners_px, dims[0], dims[1]);
        assert_eq!(warped.len(), (dims[0] * dims[1] * 4) as usize);
        for preset in 0..=4_u8 {
            let enhanced = enhance_scan(&warped, dims[0], dims[1], preset, 0.5);
            assert_eq!(enhanced.len(), warped.len());
        }
        let metrics = analyze_scan_quality(&img, 160, 160, &det[4..12]);
        assert_eq!(metrics.len(), 5);
        assert!(metrics[4] > 0.35 && metrics[4] < 0.75);
    }
}
