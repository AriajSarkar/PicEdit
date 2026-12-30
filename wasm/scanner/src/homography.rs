//! Hartley-normalized 4-point DLT homography, Zhang & He aspect ratio, and inverse bilinear warp.

use std::f64::consts::SQRT_2;

use crate::preprocess::rgba_len;
use crate::quad::{to_z_order, Point, Quad};

/// Row-major 3×3 projective transform matrix.
pub type Mat3 = [f64; 9];

/// Computes the exact 3×3 homography mapping `src` points to `dst` points using
/// Hartley-normalized DLT and 8×8 Gaussian elimination with partial pivoting.
#[must_use]
pub fn compute_homography(src: [Point; 4], dst: [Point; 4]) -> Option<Mat3> {
    if !src.iter().all(|p| p.is_finite()) || !dst.iter().all(|p| p.is_finite()) {
        return None;
    }

    let s_pts = src.map(|p| (f64::from(p.x), f64::from(p.y)));
    let d_pts = dst.map(|p| (f64::from(p.x), f64::from(p.y)));
    let (ns, ts) = normalize_points(s_pts)?;
    let (nd, td) = normalize_points(d_pts)?;

    let mut aug = [[0.0_f64; 9]; 8];
    for i in 0..4 {
        let (sx, sy) = ns[i];
        let (dx, dy) = nd[i];
        aug[i * 2] = [sx, sy, 1.0, 0.0, 0.0, 0.0, -dx * sx, -dx * sy, dx];
        aug[i * 2 + 1] = [0.0, 0.0, 0.0, sx, sy, 1.0, -dy * sx, -dy * sy, dy];
    }

    let h = solve_8x8(&mut aug)?;
    let h_norm = [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1.0];
    let td_inv = invert_similarity(&td)?;
    let mut full = mul_3x3(&td_inv, &mul_3x3(&h_norm, &ts));
    if full[8].abs() > 1e-12 {
        let inv = 1.0 / full[8];
        for v in &mut full {
            *v *= inv;
        }
    }
    full.iter().all(|v| v.is_finite()).then_some(full)
}

/// Applies projective transform `H` to a 2D point.
#[must_use]
pub fn project_point(h: &Mat3, p: Point) -> Option<Point> {
    let x = f64::from(p.x);
    let y = f64::from(p.y);
    let denom = h[6] * x + h[7] * y + h[8];
    if denom.abs() < 1e-12 {
        return None;
    }
    let ox = (h[0] * x + h[1] * y + h[2]) / denom;
    let oy = (h[3] * x + h[4] * y + h[5]) / denom;
    #[allow(clippy::cast_possible_truncation)]
    let out = Point::new(ox as f32, oy as f32);
    out.is_finite().then_some(out)
}

/// Estimates rectified output `(dst_w, dst_h)` using guarded Zhang & He single-view geometry
/// with edge-length-max fallback and `max_edge` cap.
#[must_use]
pub fn estimate_output_dimensions(
    quad: Quad,
    src_w: u32,
    src_h: u32,
    focal_px: f32,
    max_edge: u32,
) -> (u32, u32) {
    let w_top = f64::from(quad[0].dist(quad[1]));
    let w_bot = f64::from(quad[3].dist(quad[2]));
    let h_left = f64::from(quad[0].dist(quad[3]));
    let h_right = f64::from(quad[1].dist(quad[2]));
    let w_max = w_top.max(w_bot).max(1.0);
    let h_max = h_left.max(h_right).max(1.0);

    let fallback_ratio = w_max / h_max;
    let ratio = zhang_he_aspect_ratio(quad, src_w, src_h, focal_px)
        .unwrap_or(fallback_ratio)
        .clamp(0.25, 4.0);

    let cap = f64::from(if max_edge == 0 { 3508 } else { max_edge });
    let (mut dst_w, mut dst_h) = if ratio >= 1.0 {
        let w = w_max.max(h_max * ratio);
        (w, w / ratio)
    } else {
        let h = h_max.max(w_max / ratio);
        (h * ratio, h)
    };

    let longest = dst_w.max(dst_h);
    if longest > cap {
        let scale = cap / longest;
        dst_w *= scale;
        dst_h *= scale;
    }

    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let out_w = (dst_w.round().max(1.0)) as u32;
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let out_h = (dst_h.round().max(1.0)) as u32;
    (out_w, out_h)
}

/// Inverse-maps `quad` from RGBA source into a rectified `dst_w × dst_h` RGBA image using
/// Q15 fixed-point bilinear interpolation. Returns empty `Vec` on invalid inputs or degenerate quad.
#[must_use]
pub fn warp_perspective_rgba(
    src: &[u8],
    src_w: usize,
    src_h: usize,
    quad: Quad,
    dst_w: usize,
    dst_h: usize,
) -> Vec<u8> {
    let Some(expected_src) = rgba_len(src_w, src_h) else {
        return Vec::new();
    };
    let Some(expected_dst) = rgba_len(dst_w, dst_h) else {
        return Vec::new();
    };
    if src_w == 0 || src_h == 0 || dst_w == 0 || dst_h == 0 || src.len() < expected_src {
        return Vec::new();
    }

    if dst_w == 1 || dst_h == 1 {
        let cx = 0.25 * (quad[0].x + quad[1].x + quad[2].x + quad[3].x);
        let cy = 0.25 * (quad[0].y + quad[1].y + quad[2].y + quad[3].y);
        let px = sample_bilinear_q15(src, src_w, src_h, f64::from(cx), f64::from(cy));
        let mut out = vec![0_u8; expected_dst];
        for chunk in out.as_chunks_mut::<4>().0 {
            *chunk = px;
        }
        return out;
    }

    #[allow(clippy::cast_precision_loss)]
    let dst_corners = [
        Point::new(0.0, 0.0),
        Point::new((dst_w - 1) as f32, 0.0),
        Point::new((dst_w - 1) as f32, (dst_h - 1) as f32),
        Point::new(0.0, (dst_h - 1) as f32),
    ];
    let Some(h_inv) = compute_homography(dst_corners, quad) else {
        return Vec::new();
    };

    let mut out = vec![0_u8; expected_dst];
    let mut row_x = h_inv[2];
    let mut row_y = h_inv[5];
    let mut row_w = h_inv[8];

    for dy in 0..dst_h {
        let mut nx = row_x;
        let mut ny = row_y;
        let mut nw = row_w;
        let row_off = dy * dst_w * 4;
        for dx in 0..dst_w {
            let off = row_off + dx * 4;
            if nw.abs() < 1e-12 {
                out[off + 3] = 255;
            } else {
                let inv_w = 1.0 / nw;
                let px = sample_bilinear_q15(src, src_w, src_h, nx * inv_w, ny * inv_w);
                out[off..off + 4].copy_from_slice(&px);
            }
            nx += h_inv[0];
            ny += h_inv[3];
            nw += h_inv[6];
        }
        row_x += h_inv[1];
        row_y += h_inv[4];
        row_w += h_inv[7];
    }

    out
}

fn zhang_he_aspect_ratio(quad: Quad, src_w: u32, src_h: u32, focal_px: f32) -> Option<f64> {
    let u0 = 0.5 * f64::from(src_w);
    let v0 = 0.5 * f64::from(src_h);
    let z = to_z_order(quad);
    let m1 = (f64::from(z[0].x) - u0, f64::from(z[0].y) - v0);
    let m2 = (f64::from(z[1].x) - u0, f64::from(z[1].y) - v0);
    let m3 = (f64::from(z[2].x) - u0, f64::from(z[2].y) - v0);
    let m4 = (f64::from(z[3].x) - u0, f64::from(z[3].y) - v0);

    let num_k2 = (m1.1 - m4.1) * m3.0 - (m1.0 - m4.0) * m3.1 + m1.0 * m4.1 - m1.1 * m4.0;
    let den_k2 = (m2.1 - m4.1) * m3.0 - (m2.0 - m4.0) * m3.1 + m2.0 * m4.1 - m2.1 * m4.0;
    let num_k3 = (m1.1 - m4.1) * m2.0 - (m1.0 - m4.0) * m2.1 + m1.0 * m4.1 - m1.1 * m4.0;
    let den_k3 = (m3.1 - m4.1) * m2.0 - (m3.0 - m4.0) * m2.1 + m3.0 * m4.1 - m3.1 * m4.0;
    if den_k2.abs() < 1e-9 || den_k3.abs() < 1e-9 {
        return None;
    }

    let k2 = num_k2 / den_k2;
    let k3 = num_k3 / den_k3;
    if (k2 - 1.0).abs() < 1e-3 || (k3 - 1.0).abs() < 1e-3 {
        return None;
    }

    let d = f64::from(src_w.max(src_h));
    let f2_est = -((k3 * m3.1 - m1.1) * (k2 * m2.1 - m1.1)
        + (k3 * m3.0 - m1.0) * (k2 * m2.0 - m1.0))
        / ((k3 - 1.0) * (k2 - 1.0));
    let f2_use = if f2_est.is_finite() && f2_est > 0.0 {
        let f = f2_est.sqrt();
        if f > 0.45 * d && f < 2.5 * d {
            f2_est
        } else if focal_px.is_finite() && focal_px > 0.0 {
            f64::from(focal_px) * f64::from(focal_px)
        } else {
            return None;
        }
    } else if focal_px.is_finite() && focal_px > 0.0 {
        f64::from(focal_px) * f64::from(focal_px)
    } else {
        return None;
    };

    let num =
        (k2 - 1.0).powi(2) + ((k2 * m2.0 - m1.0).powi(2) + (k2 * m2.1 - m1.1).powi(2)) / f2_use;
    let den =
        (k3 - 1.0).powi(2) + ((k3 * m3.0 - m1.0).powi(2) + (k3 * m3.1 - m1.1).powi(2)) / f2_use;
    if num <= 0.0 || den <= 0.0 {
        return None;
    }
    let ratio = (num / den).sqrt();
    ratio.is_finite().then_some(ratio)
}

fn normalize_points(pts: [(f64, f64); 4]) -> Option<([(f64, f64); 4], Mat3)> {
    let mx = 0.25 * (pts[0].0 + pts[1].0 + pts[2].0 + pts[3].0);
    let my = 0.25 * (pts[0].1 + pts[1].1 + pts[2].1 + pts[3].1);
    let mean_dist = 0.25
        * pts
            .iter()
            .map(|&(x, y)| (x - mx).hypot(y - my))
            .sum::<f64>();
    if mean_dist < 1e-6 {
        return None;
    }
    let s = SQRT_2 / mean_dist;
    let norm = pts.map(|(x, y)| ((x - mx) * s, (y - my) * s));
    let mat = [s, 0.0, -s * mx, 0.0, s, -s * my, 0.0, 0.0, 1.0];
    Some((norm, mat))
}

fn invert_similarity(t: &Mat3) -> Option<Mat3> {
    if t[0].abs() < 1e-12 {
        return None;
    }
    let inv_s = 1.0 / t[0];
    Some([
        inv_s,
        0.0,
        -t[2] * inv_s,
        0.0,
        inv_s,
        -t[5] * inv_s,
        0.0,
        0.0,
        1.0,
    ])
}

fn mul_3x3(a: &Mat3, b: &Mat3) -> Mat3 {
    let mut out = [0.0_f64; 9];
    for r in 0..3 {
        for c in 0..3 {
            out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
        }
    }
    out
}

fn solve_8x8(aug: &mut [[f64; 9]; 8]) -> Option<[f64; 8]> {
    for col in 0..8 {
        let mut pivot_row = col;
        let mut max_val = aug[col][col].abs();
        for (row, rdata) in aug.iter().enumerate().skip(col + 1) {
            let v = rdata[col].abs();
            if v > max_val {
                max_val = v;
                pivot_row = row;
            }
        }
        if max_val < 1e-10 {
            return None;
        }
        if pivot_row != col {
            aug.swap(col, pivot_row);
        }
        let pivot = aug[col][col];
        for entry in &mut aug[col][col..9] {
            *entry /= pivot;
        }
        for row in 0..8 {
            if row == col {
                continue;
            }
            let factor = aug[row][col];
            if factor.abs() < 1e-15 {
                continue;
            }
            for c in col..9 {
                aug[row][c] -= factor * aug[col][c];
            }
        }
    }
    let mut sol = [0.0_f64; 8];
    for i in 0..8 {
        sol[i] = aug[i][8];
    }
    Some(sol)
}

fn sample_bilinear_q15(src: &[u8], src_w: usize, src_h: usize, sx: f64, sy: f64) -> [u8; 4] {
    #[allow(clippy::cast_precision_loss)]
    let max_x = (src_w - 1) as f64;
    #[allow(clippy::cast_precision_loss)]
    let max_y = (src_h - 1) as f64;
    let cx = sx.clamp(0.0, max_x);
    let cy = sy.clamp(0.0, max_y);

    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let x0 = cx.floor() as usize;
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let y0 = cy.floor() as usize;
    let x1 = (x0 + 1).min(src_w - 1);
    let y1 = (y0 + 1).min(src_h - 1);

    #[allow(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        clippy::cast_precision_loss
    )]
    let fx = ((cx - x0 as f64) * 32_768.0).round() as u32;
    #[allow(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        clippy::cast_precision_loss
    )]
    let fy = ((cy - y0 as f64) * 32_768.0).round() as u32;
    let ix = 32_768_u32.saturating_sub(fx);
    let iy = 32_768_u32.saturating_sub(fy);

    let o00 = (y0 * src_w + x0) * 4;
    let o10 = (y0 * src_w + x1) * 4;
    let o01 = (y1 * src_w + x0) * 4;
    let o11 = (y1 * src_w + x1) * 4;

    let mut out = [0_u8; 4];
    for c in 0..4 {
        let top = (u64::from(src[o00 + c]) * u64::from(ix)
            + u64::from(src[o10 + c]) * u64::from(fx))
            >> 15;
        let bot = (u64::from(src[o01 + c]) * u64::from(ix)
            + u64::from(src[o11 + c]) * u64::from(fx))
            >> 15;
        let val = (top * u64::from(iy) + bot * u64::from(fy) + 16_384) >> 15;
        #[allow(clippy::cast_possible_truncation)]
        {
            out[c] = val.min(255) as u8;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn homography_round_trip_and_collinear_guard() {
        let src = [
            Point::new(30.0, 40.0),
            Point::new(280.0, 20.0),
            Point::new(300.0, 340.0),
            Point::new(15.0, 320.0),
        ];
        let dst = [
            Point::new(0.0, 0.0),
            Point::new(250.0, 0.0),
            Point::new(250.0, 300.0),
            Point::new(0.0, 300.0),
        ];
        let h = compute_homography(src, dst).expect("valid homography");
        for (s, d) in src.iter().zip(dst.iter()) {
            let proj = project_point(&h, *s).expect("projected point");
            assert!(proj.dist(*d) < 0.01, "err = {}", proj.dist(*d));
        }

        let collinear = [
            Point::new(0.0, 0.0),
            Point::new(10.0, 10.0),
            Point::new(20.0, 20.0),
            Point::new(30.0, 30.0),
        ];
        assert!(compute_homography(collinear, dst).is_none());
    }

    #[test]
    fn inverse_warp_preserves_quadrant_colors_and_dimensions() {
        let src_w = 80_usize;
        let src_h = 80_usize;
        let mut src = vec![0_u8; src_w * src_h * 4];
        for y in 0..src_h {
            for x in 0..src_w {
                let off = (y * src_w + x) * 4;
                let (r, g, b) = match (x >= 40, y >= 40) {
                    (false, false) => (255, 0, 0),
                    (true, false) => (0, 255, 0),
                    (true, true) => (0, 0, 255),
                    (false, true) => (255, 255, 0),
                };
                src[off..off + 4].copy_from_slice(&[r, g, b, 255]);
            }
        }
        let quad = [
            Point::new(0.0, 0.0),
            Point::new(79.0, 0.0),
            Point::new(79.0, 79.0),
            Point::new(0.0, 79.0),
        ];
        let (dw, dh) = estimate_output_dimensions(quad, 80, 80, 0.0, 200);
        assert_eq!((dw, dh), (79, 79));
        let warped = warp_perspective_rgba(&src, src_w, src_h, quad, 40, 40);
        assert_eq!(warped.len(), 40 * 40 * 4);
        assert_eq!(&warped[0..4], &[255, 0, 0, 255]);
        assert_eq!(&warped[39 * 4..39 * 4 + 4], &[0, 255, 0, 255]);
        assert_eq!(
            &warped[(39 * 40 + 39) * 4..(39 * 40 + 39) * 4 + 4],
            &[0, 0, 255, 255]
        );
        assert_eq!(
            &warped[(39 * 40) * 4..(39 * 40) * 4 + 4],
            &[255, 255, 0, 255]
        );
    }
}
