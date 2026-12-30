//! Sobel gradient computation, non-maximum suppression, adaptive Otsu Canny, and edge alignment.

use crate::preprocess::GrayImage;
use crate::quad::Quad;

/// Reusable per-frame gradient, NMS magnitude, and quantized histogram.
pub struct GradientMap {
    pub width: usize,
    pub height: usize,
    pub gx: Vec<i16>,
    pub gy: Vec<i16>,
    pub nms: Vec<u16>,
    pub max_mag: u16,
    pub histogram: [u32; 256],
}

/// Computes Sobel 3×3 gradients, 4-direction NMS, and a 256-bin histogram (`mag >> 2`).
#[must_use]
pub fn compute_gradients(gray: &GrayImage) -> GradientMap {
    let w = gray.width;
    let h = gray.height;
    let total = w.saturating_mul(h);
    if w < 3 || h < 3 || gray.is_empty() {
        return GradientMap {
            width: w,
            height: h,
            gx: vec![0; total],
            gy: vec![0; total],
            nms: vec![0; total],
            max_mag: 0,
            histogram: [0; 256],
        };
    }

    let mut gx = vec![0_i16; total];
    let mut gy = vec![0_i16; total];
    let mut mag = vec![0_u16; total];

    for y in 1..(h - 1) {
        let r0 = (y - 1) * w;
        let r1 = y * w;
        let r2 = (y + 1) * w;
        for x in 1..(w - 1) {
            let p00 = i16::from(gray.data[r0 + x - 1]);
            let p01 = i16::from(gray.data[r0 + x]);
            let p02 = i16::from(gray.data[r0 + x + 1]);
            let p10 = i16::from(gray.data[r1 + x - 1]);
            let p12 = i16::from(gray.data[r1 + x + 1]);
            let p20 = i16::from(gray.data[r2 + x - 1]);
            let p21 = i16::from(gray.data[r2 + x]);
            let p22 = i16::from(gray.data[r2 + x + 1]);

            let dx = -p00 + p02 - 2 * p10 + 2 * p12 - p20 + p22;
            let dy = -p00 - 2 * p01 - p02 + p20 + 2 * p21 + p22;
            let idx = r1 + x;
            gx[idx] = dx;
            gy[idx] = dy;
            #[allow(clippy::cast_sign_loss)]
            // abs on i16 in [-1020, 1020] is strictly non-negative.
            {
                mag[idx] = (dx.abs() + dy.abs()) as u16;
            }
        }
    }

    let mut nms = vec![0_u16; total];
    let mut histogram = [0_u32; 256];
    let mut max_mag = 0_u16;

    // tan(22.5°) * 1024 ≈ 424; avoids float atan2 in the pixel loop.
    for y in 1..(h - 1) {
        let row = y * w;
        for x in 1..(w - 1) {
            let idx = row + x;
            let m = mag[idx];
            if m == 0 {
                continue;
            }
            let ax = i32::from(gx[idx].abs());
            let ay = i32::from(gy[idx].abs());
            let same_sign = (gx[idx] >= 0) == (gy[idx] >= 0);

            let (n1, n2) = if ay * 1024 <= ax * 424 {
                (mag[idx - 1], mag[idx + 1])
            } else if ax * 1024 <= ay * 424 {
                (mag[idx - w], mag[idx + w])
            } else if same_sign {
                (mag[idx - w - 1], mag[idx + w + 1])
            } else {
                (mag[idx - w + 1], mag[idx + w - 1])
            };

            if m >= n1 && m >= n2 {
                nms[idx] = m;
                max_mag = max_mag.max(m);
                let bin = usize::from((m >> 2).min(255));
                histogram[bin] += 1;
            }
        }
    }

    GradientMap {
        width: w,
        height: h,
        gx,
        gy,
        nms,
        max_mag,
        histogram,
    }
}

/// Computes `(low, high)` adaptive Canny thresholds using Otsu over non-zero NMS magnitudes.
/// Returns `None` on near-flat images to prevent sensor-noise inversion.
#[must_use]
pub fn otsu_canny_thresholds(grad: &GradientMap) -> Option<(u16, u16)> {
    if grad.max_mag < 24 {
        return None;
    }

    let total: u64 = grad.histogram[1..].iter().map(|&c| u64::from(c)).sum();
    if total == 0 {
        return None;
    }

    let mut sum_all = 0_f64;
    for (bin, &count) in grad.histogram.iter().enumerate().skip(1) {
        #[allow(clippy::cast_precision_loss)]
        {
            sum_all += bin as f64 * f64::from(count);
        }
    }

    let mut sum_bg = 0_f64;
    let mut weight_bg = 0_f64;
    let mut best_var = -1.0_f64;
    let mut best_bin = 10_usize;

    #[allow(clippy::cast_precision_loss)]
    let total_f = total as f64;
    for (bin, &count) in grad.histogram.iter().enumerate().skip(1) {
        if count == 0 {
            continue;
        }
        weight_bg += f64::from(count);
        let weight_above = total_f - weight_bg;
        if weight_above <= 0.0 {
            break;
        }
        #[allow(clippy::cast_precision_loss)]
        {
            sum_bg += bin as f64 * f64::from(count);
        }
        let mean_bg = sum_bg / weight_bg;
        let mean_above = (sum_all - sum_bg) / weight_above;
        let diff = mean_bg - mean_above;
        let between = weight_bg * weight_above * diff * diff;
        if between > best_var {
            best_var = between;
            best_bin = bin;
        }
    }

    #[allow(clippy::cast_possible_truncation)] // best_bin <= 255 -> best_bin * 4 <= 1020.
    let otsu_mag = (best_bin as u16).saturating_mul(4);
    let high = otsu_mag.max(40).min(grad.max_mag);
    let low = (high / 3).max(16).min(high.saturating_sub(1));
    Some((low, high))
}

/// Iterative hysteresis thresholding producing a `0`/`255` edge mask.
#[must_use]
pub fn hysteresis_edges(grad: &GradientMap, low: u16, high: u16) -> Vec<u8> {
    let w = grad.width;
    let h = grad.height;
    let total = w.saturating_mul(h);
    if w < 3 || h < 3 || grad.nms.len() != total || low >= high {
        return vec![0; total];
    }

    let mut out = vec![0_u8; total];
    let mut stack = Vec::new();
    for y in 1..(h - 1) {
        let row = y * w;
        for x in 1..(w - 1) {
            let idx = row + x;
            if grad.nms[idx] >= high && out[idx] == 0 {
                out[idx] = 255;
                stack.push(idx);
            }
        }
    }

    while let Some(idx) = stack.pop() {
        let x = idx % w;
        let y = idx / w;
        let y0 = y.saturating_sub(1);
        let y1 = (y + 1).min(h - 1);
        let x0 = x.saturating_sub(1);
        let x1 = (x + 1).min(w - 1);
        for ny in y0..=y1 {
            let nrow = ny * w;
            for nx in x0..=x1 {
                let nidx = nrow + nx;
                if out[nidx] == 0 && grad.nms[nidx] >= low {
                    out[nidx] = 255;
                    stack.push(nidx);
                }
            }
        }
    }

    out
}

/// Adaptive local-mean boundary mask for low-contrast / shadowed documents (Pass 2).
#[must_use]
pub fn local_threshold_edges(gray: &GrayImage, radius: usize, offset: i32) -> Vec<u8> {
    if gray.is_empty() || gray.width < 3 || gray.height < 3 {
        return vec![0; gray.data.len()];
    }
    let w = gray.width;
    let h = gray.height;
    let r = radius.clamp(2, 24);
    let mut h_sum = vec![0_u32; w * h];
    let mut h_cnt = vec![0_u32; w * h];

    for y in 0..h {
        let row = y * w;
        let mut sum = 0_u32;
        let mut cnt = 0_u32;
        for x in 0..r.min(w) {
            sum += u32::from(gray.data[row + x]);
            cnt += 1;
        }
        for x in 0..w {
            let add_x = x + r;
            if add_x < w {
                sum += u32::from(gray.data[row + add_x]);
                cnt += 1;
            }
            if x > r {
                sum -= u32::from(gray.data[row + x - r - 1]);
                cnt -= 1;
            }
            h_sum[row + x] = sum;
            h_cnt[row + x] = cnt;
        }
    }

    let mut mask = vec![0_u8; w * h];
    for x in 0..w {
        let mut sum = 0_u32;
        let mut cnt = 0_u32;
        for y in 0..r.min(h) {
            sum += h_sum[y * w + x];
            cnt += h_cnt[y * w + x];
        }
        for y in 0..h {
            let add_y = y + r;
            if add_y < h {
                sum += h_sum[add_y * w + x];
                cnt += h_cnt[add_y * w + x];
            }
            if y > r {
                let sub = (y - r - 1) * w + x;
                sum -= h_sum[sub];
                cnt -= h_cnt[sub];
            }
            let mean = (sum / cnt.max(1)).cast_signed();
            let px = i32::from(gray.data[y * w + x]);
            if (px - mean) > offset {
                mask[y * w + x] = 255;
            }
        }
    }

    mask
}

/// Measures fraction of sampled quad perimeter points backed by perpendicularly aligned gradients.
#[must_use]
pub fn compute_edge_alignment(quad: Quad, grad: &GradientMap, low_thresh: u16) -> f32 {
    if grad.width < 3 || grad.height < 3 {
        return 0.0;
    }
    let samples = 16_usize;
    let w_i = isize::try_from(grad.width - 1).unwrap_or(0);
    let h_i = isize::try_from(grad.height - 1).unwrap_or(0);
    let thresh = low_thresh.max(16);

    let mut side_scores = [0.0_f32; 4];
    for (side, slot) in side_scores.iter_mut().enumerate() {
        let a = quad[side];
        let b = quad[(side + 1) % 4];
        let ex = b.x - a.x;
        let ey = b.y - a.y;
        let elen = ex.hypot(ey);
        if elen < 1.0 {
            continue;
        }
        // Unit normal to the edge.
        let nx = -ey / elen;
        let ny = ex / elen;

        let mut hits = 0_u32;
        for s in 0..samples {
            #[allow(clippy::cast_precision_loss)]
            let t = 0.1 + 0.8 * (s as f32 / (samples - 1) as f32);
            let px = a.x + t * ex;
            let py = a.y + t * ey;
            let mut matched = false;
            for offset in -2_i32..=2 {
                #[allow(clippy::cast_precision_loss, clippy::cast_possible_truncation)]
                let sx = (px + nx * offset as f32).round() as isize;
                #[allow(clippy::cast_precision_loss, clippy::cast_possible_truncation)]
                let sy = (py + ny * offset as f32).round() as isize;
                if sx < 0 || sy < 0 || sx > w_i || sy > h_i {
                    continue;
                }
                let ux = usize::try_from(sx).unwrap_or(0);
                let uy = usize::try_from(sy).unwrap_or(0);
                let idx = uy * grad.width + ux;
                let mag = grad.nms[idx];
                if mag < thresh {
                    continue;
                }
                let gxi = f32::from(grad.gx[idx]);
                let gyi = f32::from(grad.gy[idx]);
                let gnorm = gxi.hypot(gyi);
                if gnorm > 1.0 && ((gxi * nx + gyi * ny).abs() / gnorm) >= 0.55 {
                    matched = true;
                    break;
                }
            }
            if matched {
                hits += 1;
            }
        }
        #[allow(clippy::cast_precision_loss)]
        {
            *slot = hits as f32 / samples as f32;
        }
    }

    let min_side = side_scores.iter().copied().fold(1.0_f32, f32::min);
    let mean_side = 0.25 * side_scores.iter().sum::<f32>();
    0.35 * min_side + 0.65 * mean_side
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flat_image_returns_none_thresholds_and_zero_edges() {
        let flat = GrayImage::filled(32, 32, 128);
        let grad = compute_gradients(&flat);
        assert!(otsu_canny_thresholds(&grad).is_none());
        assert!(hysteresis_edges(&grad, 16, 40).iter().all(|&v| v == 0));
    }

    #[test]
    fn step_edge_triggers_adaptive_canny() {
        let mut data = vec![20_u8; 40 * 40];
        for y in 10..30 {
            for x in 10..30 {
                data[y * 40 + x] = 220;
            }
        }
        let img = GrayImage {
            width: 40,
            height: 40,
            data,
        };
        let grad = compute_gradients(&img);
        let (low, high) = otsu_canny_thresholds(&grad).expect("edge thresholds expected");
        assert!(low < high && high >= 40);
        let edges = hysteresis_edges(&grad, low, high);
        let edge_count = edges
            .iter()
            .fold(0_usize, |acc, &v| acc + usize::from(v == 255));
        assert!(
            edge_count >= 60,
            "expected >= 60 edge pixels, got {edge_count}"
        );
    }
}
