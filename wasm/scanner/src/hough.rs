//! Gradient-guided Hough line-intersection fallback for occluded or low-contrast documents.

use std::f32::consts::PI;

use crate::edges::{compute_edge_alignment, GradientMap};
use crate::quad::{order_corners, score_quad, validate_quad, Point, Quad};

const THETA_BINS: usize = 90; // 2° resolution over [0°, 180°).
const RHO_STEP: f32 = 2.0;
const MAX_PEAKS: usize = 16;

#[derive(Clone, Copy, Debug)]
struct HoughLine {
    theta_bin: usize,
    cos_t: f32,
    sin_t: f32,
    rho: f32,
    votes: u32,
}

/// Attempts to recover a document quad by intersecting dominant orthogonal Hough lines.
#[must_use]
pub fn detect_quad_hough(grad: &GradientMap, low_thresh: u16) -> Option<(Quad, f32)> {
    let w = grad.width;
    let h = grad.height;
    if w < 16 || h < 16 || grad.max_mag < low_thresh.max(16) {
        return None;
    }

    #[allow(clippy::cast_precision_loss)]
    let wf = w as f32;
    #[allow(clippy::cast_precision_loss)]
    let hf = h as f32;
    let diag = wf.hypot(hf);
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let half_rho = (diag / RHO_STEP).ceil() as usize + 1;
    let rho_bins = half_rho * 2 + 1;

    let mut cos_tab = [0.0_f32; THETA_BINS];
    let mut sin_tab = [0.0_f32; THETA_BINS];
    for t in 0..THETA_BINS {
        #[allow(clippy::cast_precision_loss)]
        let angle = t as f32 * (PI / THETA_BINS as f32);
        cos_tab[t] = angle.cos();
        sin_tab[t] = angle.sin();
    }

    let mut accum = vec![0_u32; THETA_BINS * rho_bins];
    let vote_thresh = low_thresh.max(16);

    for y in 1..(h - 1) {
        let row = y * w;
        #[allow(clippy::cast_precision_loss)]
        let yf = y as f32;
        for x in 1..(w - 1) {
            let idx = row + x;
            let mag = grad.nms[idx];
            if mag < vote_thresh {
                continue;
            }
            let gx = f32::from(grad.gx[idx]);
            let gy = f32::from(grad.gy[idx]);
            if gx.abs() + gy.abs() < 1.0 {
                continue;
            }
            let mut angle = gy.atan2(gx);
            if angle < 0.0 {
                angle += PI;
            }
            #[allow(
                clippy::cast_possible_truncation,
                clippy::cast_sign_loss,
                clippy::cast_precision_loss
            )]
            let base_bin = ((angle * (THETA_BINS as f32 / PI)).round() as usize) % THETA_BINS;
            #[allow(clippy::cast_precision_loss)]
            let xf = x as f32;
            let weight = u32::from((mag >> 2).max(1));

            for dt in -2_isize..=2 {
                let t_bin = (base_bin.cast_signed() + dt).rem_euclid(THETA_BINS.cast_signed());
                let t_idx = usize::try_from(t_bin).unwrap_or(0);
                let rho = xf * cos_tab[t_idx] + yf * sin_tab[t_idx];
                #[allow(clippy::cast_possible_truncation)]
                let r_off = (rho / RHO_STEP).round() as isize;
                let r_idx = half_rho.cast_signed() + r_off;
                if r_idx >= 0 && r_idx < rho_bins.cast_signed() {
                    let r_u = usize::try_from(r_idx).unwrap_or(0);
                    accum[t_idx * rho_bins + r_u] += weight;
                }
            }
        }
    }

    let peaks = extract_peaks(&accum, rho_bins, half_rho, &cos_tab, &sin_tab);
    if peaks.len() < 4 {
        return None;
    }

    let min_sep = 0.12 * wf.min(hf);
    let mut best: Option<(Quad, f32)> = None;

    for seed_idx in 0..peaks.len().min(3) {
        let seed_a = peaks[seed_idx];
        let Some(seed_b) = peaks.iter().copied().find(|cand| {
            let diff = angle_diff_bins(seed_a.theta_bin, cand.theta_bin);
            (25..=45).contains(&diff) // 50°..=90° separation
        }) else {
            continue;
        };

        let fam_a = collect_family(&peaks, seed_a.theta_bin, min_sep, (0.5 * wf, 0.5 * hf));
        let fam_b = collect_family(&peaks, seed_b.theta_bin, min_sep, (0.5 * wf, 0.5 * hf));
        if fam_a.len() < 2 || fam_b.len() < 2 {
            continue;
        }

        evaluate_families(&fam_a, &fam_b, grad, vote_thresh, &mut best);
    }

    best
}

fn evaluate_families(
    fam_a: &[HoughLine],
    fam_b: &[HoughLine],
    grad: &GradientMap,
    vote_thresh: u16,
    best: &mut Option<(Quad, f32)>,
) {
    #[allow(clippy::cast_precision_loss)]
    let wf = grad.width as f32;
    #[allow(clippy::cast_precision_loss)]
    let hf = grad.height as f32;

    for i in 0..fam_a.len() {
        for j in (i + 1)..fam_a.len() {
            for k in 0..fam_b.len() {
                for l in (k + 1)..fam_b.len() {
                    let (Some(p0), Some(p1), Some(p2), Some(p3)) = (
                        intersect(fam_a[i], fam_b[k]),
                        intersect(fam_a[i], fam_b[l]),
                        intersect(fam_a[j], fam_b[l]),
                        intersect(fam_a[j], fam_b[k]),
                    ) else {
                        continue;
                    };
                    let quad = order_corners([p0, p1, p2, p3]);
                    if !validate_quad(quad, wf, hf) {
                        continue;
                    }
                    let edge_score = compute_edge_alignment(quad, grad, vote_thresh);
                    let score = score_quad(quad, wf, hf, edge_score);
                    if score > best.map_or(0.0, |(_, s)| s) {
                        *best = Some((quad, score));
                    }
                }
            }
        }
    }
}

fn extract_peaks(
    accum: &[u32],
    rho_bins: usize,
    half_rho: usize,
    cos_tab: &[f32; THETA_BINS],
    sin_tab: &[f32; THETA_BINS],
) -> Vec<HoughLine> {
    let max_vote = accum.iter().copied().max().unwrap_or(0);
    if max_vote == 0 {
        return Vec::new();
    }
    let min_vote = (max_vote / 5).max(16);
    let mut peaks = Vec::new();

    for t in 0..THETA_BINS {
        for r in 0..rho_bins {
            let v = accum[t * rho_bins + r];
            if v < min_vote {
                continue;
            }
            if is_local_max(accum, rho_bins, t, r, v) {
                #[allow(clippy::cast_precision_loss)]
                let rho = (r.cast_signed() - half_rho.cast_signed()) as f32 * RHO_STEP;
                peaks.push(HoughLine {
                    theta_bin: t,
                    cos_t: cos_tab[t],
                    sin_t: sin_tab[t],
                    rho,
                    votes: v,
                });
            }
        }
    }

    peaks.sort_by_key(|a| std::cmp::Reverse(a.votes));
    peaks.truncate(MAX_PEAKS);
    peaks
}

fn is_local_max(accum: &[u32], rho_bins: usize, theta: usize, rho: usize, val: u32) -> bool {
    let rho_max = rho_bins.cast_signed();
    let t_max = THETA_BINS.cast_signed();
    for dt in -3_isize..=3 {
        let mut nt = theta.cast_signed() + dt;
        let flip_rho = nt < 0 || nt >= t_max;
        nt = nt.rem_euclid(t_max);
        let nt_u = usize::try_from(nt).unwrap_or(0);
        let base_r = if flip_rho {
            rho_max - 1 - rho.cast_signed()
        } else {
            rho.cast_signed()
        };
        for dr in -4_isize..=4 {
            if dt == 0 && dr == 0 {
                continue;
            }
            let nr = base_r + dr;
            if nr < 0 || nr >= rho_max {
                continue;
            }
            let rho_idx = usize::try_from(nr).unwrap_or(0);
            let other = accum[nt_u * rho_bins + rho_idx];
            if other > val || (other == val && (nt_u, rho_idx) < (theta, rho)) {
                return false;
            }
        }
    }
    true
}

fn collect_family(
    peaks: &[HoughLine],
    seed_bin: usize,
    min_sep: f32,
    center: (f32, f32),
) -> Vec<HoughLine> {
    let mut kept: Vec<HoughLine> = Vec::with_capacity(4);
    for &line in peaks {
        if angle_diff_bins(line.theta_bin, seed_bin) > 10 {
            continue;
        }
        let d = signed_dist(line, center.0, center.1);
        let distinct = kept
            .iter()
            .all(|&other| (signed_dist(other, center.0, center.1) - d).abs() >= min_sep);
        if distinct {
            kept.push(line);
            if kept.len() == 4 {
                break;
            }
        }
    }
    kept
}

fn signed_dist(line: HoughLine, x: f32, y: f32) -> f32 {
    x * line.cos_t + y * line.sin_t - line.rho
}

fn angle_diff_bins(a: usize, b: usize) -> usize {
    let raw = a.abs_diff(b);
    raw.min(THETA_BINS - raw)
}

fn intersect(a: HoughLine, b: HoughLine) -> Option<Point> {
    let det = a.cos_t * b.sin_t - a.sin_t * b.cos_t;
    if det.abs() < 0.25 {
        return None;
    }
    let x = (a.rho * b.sin_t - b.rho * a.sin_t) / det;
    let y = (a.cos_t * b.rho - b.cos_t * a.rho) / det;
    (x.is_finite() && y.is_finite()).then_some(Point::new(x, y))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::edges::{compute_gradients, otsu_canny_thresholds};
    use crate::preprocess::GrayImage;

    #[test]
    fn hough_recovers_quad_with_occluded_corner() {
        let w = 160_usize;
        let h = 160_usize;
        let mut data = vec![25_u8; w * h];
        for y in 28..132 {
            for x in 36..124 {
                data[y * w + x] = 230;
            }
        }
        // Mask top-right corner with a dark blob simulating a finger occlusion.
        for y in 20..52 {
            for x in 102..135 {
                data[y * w + x] = 25;
            }
        }
        let gray = GrayImage {
            width: w,
            height: h,
            data,
        };
        let gmap = compute_gradients(&gray);
        let (low, _) = otsu_canny_thresholds(&gmap).expect("thresholds");
        let (quad, score) = detect_quad_hough(&gmap, low).expect("hough quad");
        assert!(score >= 0.60, "expected strong score, got {score}");
        assert!(
            quad[1].dist(Point::new(124.0, 28.0)) <= 6.0,
            "TR={:?}",
            quad[1]
        );
    }
}
