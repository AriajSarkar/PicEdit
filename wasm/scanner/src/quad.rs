//! Quad geometry, canonical corner ordering, validation, scoring, and temporal smoothing.

use std::f32::consts::PI;

/// 2D point in pixel or normalized coordinates.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Point {
    pub x: f32,
    pub y: f32,
}

impl Point {
    #[must_use]
    pub const fn new(x: f32, y: f32) -> Self {
        Self { x, y }
    }

    #[must_use]
    pub fn dist(self, other: Self) -> f32 {
        (self.x - other.x).hypot(self.y - other.y)
    }

    #[must_use]
    pub fn is_finite(self) -> bool {
        self.x.is_finite() && self.y.is_finite()
    }
}

/// Canonical clockwise document quad: `[TL, TR, BR, BL]`.
pub type Quad = [Point; 4];

/// Signed shoelace area (positive for clockwise quads in screen coordinates `+y` down).
#[must_use]
pub fn signed_area(quad: Quad) -> f32 {
    let mut sum = 0.0_f32;
    for i in 0..4 {
        let a = quad[i];
        let b = quad[(i + 1) % 4];
        sum += a.x * b.y - b.x * a.y;
    }
    0.5 * sum
}

/// Unsigned quad area.
#[must_use]
pub fn quad_area(quad: Quad) -> f32 {
    signed_area(quad).abs()
}

/// Sorts 4 points clockwise around their centroid and rotates so `TL` minimizes `x + y`.
#[must_use]
pub fn order_corners(pts: [Point; 4]) -> Quad {
    let cx = 0.25 * (pts[0].x + pts[1].x + pts[2].x + pts[3].x);
    let cy = 0.25 * (pts[0].y + pts[1].y + pts[2].y + pts[3].y);

    let mut sorted = pts;
    sorted.sort_by(|a, b| {
        let ang_a = (a.y - cy).atan2(a.x - cx);
        let ang_b = (b.y - cy).atan2(b.x - cx);
        ang_a.total_cmp(&ang_b)
    });

    if signed_area(sorted) < 0.0 {
        sorted.swap(1, 3);
    }

    let mut tl_idx = 0;
    let mut best_sum = sorted[0].x + sorted[0].y;
    for (idx, pt) in sorted.iter().enumerate().skip(1) {
        let sum = pt.x + pt.y;
        let tie_break = (sum - best_sum).abs() < 1e-4 && pt.y < sorted[tl_idx].y;
        if sum < best_sum - 1e-4 || tie_break {
            best_sum = sum;
            tl_idx = idx;
        }
    }

    sorted.rotate_left(tl_idx);
    sorted
}

/// Converts clockwise `[TL, TR, BR, BL]` into Zhang & He Z-order `[TL, TR, BL, BR]`.
#[must_use]
pub const fn to_z_order(quad: Quad) -> [Point; 4] {
    [quad[0], quad[1], quad[3], quad[2]]
}

/// Returns `true` when all 4 corners are finite and strictly convex.
#[must_use]
pub fn is_strictly_convex(quad: Quad) -> bool {
    if !quad.iter().all(|p| p.is_finite()) {
        return false;
    }

    let mut pos = 0_u8;
    let mut neg = 0_u8;
    for i in 0..4 {
        let a = quad[i];
        let b = quad[(i + 1) % 4];
        let c = quad[(i + 2) % 4];
        let cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
        if cross > 1e-3 {
            pos += 1;
        } else if cross < -1e-3 {
            neg += 1;
        } else {
            return false;
        }
    }

    pos == 4 || neg == 4
}

/// Returns interior angles in degrees at `[TL, TR, BR, BL]`.
#[must_use]
pub fn interior_angles_deg(quad: Quad) -> [f32; 4] {
    let mut angles = [0.0_f32; 4];
    for (i, slot) in angles.iter_mut().enumerate() {
        let prev = quad[(i + 3) % 4];
        let curr = quad[i];
        let next = quad[(i + 1) % 4];
        let ux = prev.x - curr.x;
        let uy = prev.y - curr.y;
        let vx = next.x - curr.x;
        let vy = next.y - curr.y;
        let denom = ux.hypot(uy) * vx.hypot(vy);
        if denom <= 1e-6 {
            *slot = 0.0;
        } else {
            let cos_t = ((ux * vx + uy * vy) / denom).clamp(-1.0, 1.0);
            *slot = cos_t.acos() * (180.0 / PI);
        }
    }
    angles
}

/// Checks convexity, bounds, area ratio, edge lengths, interior angles, and opposite-side ratio.
#[must_use]
pub fn validate_quad(quad: Quad, width: f32, height: f32) -> bool {
    if width <= 1.0 || height <= 1.0 || !is_strictly_convex(quad) {
        return false;
    }

    let margin_x = 0.15 * width;
    let margin_y = 0.15 * height;
    if !quad.iter().all(|p| {
        p.x >= -margin_x && p.x <= width + margin_x && p.y >= -margin_y && p.y <= height + margin_y
    }) {
        return false;
    }

    let area_ratio = quad_area(quad) / (width * height);
    if !(0.06..=0.985).contains(&area_ratio) {
        return false;
    }

    let min_dim = width.min(height);
    let edges = [
        quad[0].dist(quad[1]),
        quad[1].dist(quad[2]),
        quad[2].dist(quad[3]),
        quad[3].dist(quad[0]),
    ];
    if edges.iter().any(|&len| len < 0.10 * min_dim) {
        return false;
    }

    let horiz_ratio = edges[0].max(edges[2]) / edges[0].min(edges[2]).max(1e-4);
    let vert_ratio = edges[1].max(edges[3]) / edges[1].min(edges[3]).max(1e-4);
    if horiz_ratio > 4.0 || vert_ratio > 4.0 {
        return false;
    }

    interior_angles_deg(quad)
        .iter()
        .all(|&deg| (35.0..=145.0).contains(&deg))
}

/// Weighted Chan-style geometric score in `[0.0, 1.0]`.
#[must_use]
pub fn score_quad(quad: Quad, width: f32, height: f32, edge_score: f32) -> f32 {
    if !validate_quad(quad, width, height) {
        return 0.0;
    }

    let area_ratio = quad_area(quad) / (width * height);
    let s_area = if area_ratio < 0.35 {
        ((area_ratio - 0.06) / (0.35 - 0.06)).clamp(0.0, 1.0)
    } else if area_ratio <= 0.90 {
        1.0
    } else {
        (1.0 - (area_ratio - 0.90) / 0.12).clamp(0.35, 1.0)
    };

    let angles = interior_angles_deg(quad);
    let max_dev = angles
        .iter()
        .map(|&a| (a - 90.0).abs())
        .fold(0.0_f32, f32::max);
    let s_angle = (1.0 - max_dev / 55.0).clamp(0.0, 1.0);

    let top_bottom = f32::midpoint(quad[0].dist(quad[1]), quad[2].dist(quad[3]));
    let left_right = f32::midpoint(quad[1].dist(quad[2]), quad[3].dist(quad[0]));
    let raw_aspect = top_bottom / left_right.max(1e-4);
    let aspect = if raw_aspect >= 1.0 {
        raw_aspect
    } else {
        1.0 / raw_aspect.max(1e-4)
    };
    let s_aspect = if aspect <= 1.85 {
        1.0
    } else if aspect <= 3.0 {
        (1.0 - 0.45 * (aspect - 1.85) / 1.15).clamp(0.55, 1.0)
    } else {
        0.35
    };

    let cx = 0.25 * (quad[0].x + quad[1].x + quad[2].x + quad[3].x) / width;
    let cy = 0.25 * (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / height;
    let center_dist = (cx - 0.5).hypot(cy - 0.5);
    let s_center = (1.0 - center_dist / 0.707_106_77).clamp(0.0, 1.0);

    let s_edge = edge_score.clamp(0.0, 1.0);
    let mut score =
        0.30 * s_area + 0.25 * s_edge + 0.20 * s_angle + 0.15 * s_aspect + 0.10 * s_center;

    // Slightly penalize quads hugging >= 3 outer frame borders unless edge evidence is very strong.
    let border_sides = (0..4)
        .filter(|&i| {
            let a = quad[i];
            let b = quad[(i + 1) % 4];
            let pad = 2.0;
            (a.x <= pad && b.x <= pad)
                || (a.y <= pad && b.y <= pad)
                || (a.x >= width - 1.0 - pad && b.x >= width - 1.0 - pad)
                || (a.y >= height - 1.0 - pad && b.y >= height - 1.0 - pad)
        })
        .count();
    if border_sides >= 3 && s_edge < 0.75 {
        score *= 0.80;
    }

    score.clamp(0.0, 1.0)
}

/// Computes exact convex-quad intersection-over-union via Sutherland-Hodgman clipping.
#[must_use]
pub fn quad_iou(a: Quad, b: Quad) -> f32 {
    let area_a = quad_area(a);
    let area_b = quad_area(b);
    if area_a <= 1e-6 || area_b <= 1e-6 {
        return 0.0;
    }

    let mut poly = a.to_vec();
    for i in 0..4 {
        let p1 = b[i];
        let p2 = b[(i + 1) % 4];
        poly = clip_half_plane(&poly, p1, p2);
        if poly.is_empty() {
            return 0.0;
        }
    }

    let inter = polygon_area(&poly);
    let union = area_a + area_b - inter;
    if union <= 1e-6 {
        0.0
    } else {
        (inter / union).clamp(0.0, 1.0)
    }
}

/// Smooths consecutive detections and snaps immediately when `IoU < reset_iou`.
#[must_use]
pub fn smooth_quad_temporal(prev: Quad, curr: Quad, alpha: f32, reset_iou: f32) -> (Quad, bool) {
    let a = alpha.clamp(0.0, 1.0);
    if quad_iou(prev, curr) < reset_iou {
        return (curr, true);
    }

    let mut out = curr;
    for i in 0..4 {
        out[i] = Point::new(
            prev[i].x + a * (curr[i].x - prev[i].x),
            prev[i].y + a * (curr[i].y - prev[i].y),
        );
    }
    (order_corners(out), false)
}

fn clip_half_plane(poly: &[Point], edge_start: Point, edge_end: Point) -> Vec<Point> {
    let mut out = Vec::with_capacity(poly.len() + 1);
    let len = poly.len();
    if len == 0 {
        return out;
    }

    let inside = |p: Point| {
        (edge_end.x - edge_start.x) * (p.y - edge_start.y)
            - (edge_end.y - edge_start.y) * (p.x - edge_start.x)
            >= 0.0
    };

    let intersect = |s: Point, e: Point| {
        let dx1 = e.x - s.x;
        let dy1 = e.y - s.y;
        let dx2 = edge_end.x - edge_start.x;
        let dy2 = edge_end.y - edge_start.y;
        let denom = dx1 * dy2 - dy1 * dx2;
        if denom.abs() <= 1e-9 {
            return e;
        }
        let t = ((edge_start.x - s.x) * dy2 - (edge_start.y - s.y) * dx2) / denom;
        Point::new(s.x + t * dx1, s.y + t * dy1)
    };

    let mut prev = poly[len - 1];
    let mut prev_in = inside(prev);
    for &curr in poly {
        let curr_in = inside(curr);
        if curr_in {
            if !prev_in {
                out.push(intersect(prev, curr));
            }
            out.push(curr);
        } else if prev_in {
            out.push(intersect(prev, curr));
        }
        prev = curr;
        prev_in = curr_in;
    }

    out
}

fn polygon_area(poly: &[Point]) -> f32 {
    if poly.len() < 3 {
        return 0.0;
    }
    let mut sum = 0.0_f32;
    for i in 0..poly.len() {
        let a = poly[i];
        let b = poly[(i + 1) % poly.len()];
        sum += a.x * b.y - b.x * a.y;
    }
    0.5 * sum.abs()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn order_corners_is_permutation_invariant() {
        let expected = [
            Point::new(10.0, 15.0),
            Point::new(190.0, 20.0),
            Point::new(180.0, 260.0),
            Point::new(5.0, 250.0),
        ];
        let permutations = [
            [expected[0], expected[1], expected[2], expected[3]],
            [expected[2], expected[0], expected[3], expected[1]],
            [expected[3], expected[2], expected[1], expected[0]],
            [expected[1], expected[3], expected[0], expected[2]],
        ];

        for perm in permutations {
            let ordered = order_corners(perm);
            for (got, want) in ordered.iter().zip(expected.iter()) {
                assert!(got.dist(*want) < 1e-4, "got {ordered:?}, want {expected:?}");
            }
        }
    }

    #[test]
    fn quad_validation_and_iou_behave_accurately() {
        let q = order_corners([
            Point::new(50.0, 50.0),
            Point::new(350.0, 60.0),
            Point::new(340.0, 440.0),
            Point::new(40.0, 430.0),
        ]);
        assert!(validate_quad(q, 400.0, 500.0));
        assert!((quad_iou(q, q) - 1.0).abs() < 1e-4);

        let shifted = q.map(|p| Point::new(p.x + 2.0, p.y));
        let (smoothed, reset) = smooth_quad_temporal(q, shifted, 0.5, 0.5);
        assert!(!reset);
        assert!((smoothed[0].x - 51.0).abs() < 1e-3);

        let far = order_corners([
            Point::new(200.0, 200.0),
            Point::new(390.0, 200.0),
            Point::new(390.0, 480.0),
            Point::new(200.0, 480.0),
        ]);
        let (snapped, did_reset) = smooth_quad_temporal(q, far, 0.5, 0.6);
        assert!(did_reset);
        assert_eq!(snapped, far);

        let bowtie = [
            Point::new(20.0, 20.0),
            Point::new(180.0, 180.0),
            Point::new(180.0, 20.0),
            Point::new(20.0, 180.0),
        ];
        assert!(!is_strictly_convex(bowtie));
    }
}
