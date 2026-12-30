//! Suzuki-Abe external contour tracing, convex hull, and closed Ramer-Douglas-Peucker.

use crate::quad::Point;

// Clockwise 8-connected offsets in image coordinates (+row down, +col right), starting East.
const DIRS: [(isize, isize); 8] = [
    (0, 1),
    (1, 1),
    (1, 0),
    (1, -1),
    (0, -1),
    (-1, -1),
    (-1, 0),
    (-1, 1),
];

/// Traces 8-connected outer borders in-place using a 1-px zero-padded Suzuki-Abe label grid.
#[must_use]
pub fn trace_external_contours(
    mask: &[u8],
    width: usize,
    height: usize,
    min_points: usize,
) -> Vec<Vec<Point>> {
    if width == 0 || height == 0 || mask.len() != width.saturating_mul(height) {
        return Vec::new();
    }

    let pw = width + 2;
    let ph = height + 2;
    let mut grid = vec![0_i32; pw * ph];
    for y in 0..height {
        let src_row = y * width;
        let dst_row = (y + 1) * pw + 1;
        for x in 0..width {
            if mask[src_row + x] != 0 {
                grid[dst_row + x] = 1;
            }
        }
    }

    let mut contours = Vec::new();
    let mut nbd = 1_i32;
    let max_steps = (width * height).saturating_mul(4).max(16);

    for r in 1..=height {
        for c in 1..=width {
            let idx = r * pw + c;
            // Outer border starts on an unlabeled foreground pixel whose West neighbor is 0.
            if grid[idx] == 1 && grid[idx - 1] == 0 {
                nbd += 1;
                if let Some(pts) = follow_outer_border(&mut grid, pw, (r, c), nbd, max_steps) {
                    if pts.len() >= min_points {
                        contours.push(pts);
                    }
                }
            }
        }
    }

    contours
}

fn follow_outer_border(
    grid: &mut [i32],
    pw: usize,
    start: (usize, usize),
    nbd: i32,
    max_steps: usize,
) -> Option<Vec<Point>> {
    let (sr, sc) = start;
    let mut first_dir = None;
    for step in 0..8 {
        let dir = (4 + step) % 8; // Clockwise from West (4).
        let (nr, nc) = offset(sr, sc, dir);
        if grid[nr * pw + nc] != 0 {
            first_dir = Some((nr, nc));
            break;
        }
    }

    let Some((r1, c1)) = first_dir else {
        grid[sr * pw + sc] = -nbd;
        return None;
    };

    let mut pts = Vec::new();
    let (mut r2, mut c2) = (r1, c1);
    let (mut r3, mut c3) = (sr, sc);

    for _ in 0..max_steps {
        #[allow(clippy::cast_precision_loss)]
        pts.push(Point::new((c3 - 1) as f32, (r3 - 1) as f32));

        let back_dir = dir_index(
            r2.cast_signed() - r3.cast_signed(),
            c2.cast_signed() - c3.cast_signed(),
        );
        let mut next = None;
        let mut east_examined_zero = false;
        for step in 1..=8 {
            let dir = (back_dir + 8 - step) % 8; // Counter-clockwise from back_dir.
            let (nr, nc) = offset(r3, c3, dir);
            if dir == 0 && grid[nr * pw + nc] == 0 {
                east_examined_zero = true;
            }
            if grid[nr * pw + nc] != 0 {
                next = Some((nr, nc));
                break;
            }
        }

        let Some((r4, c4)) = next else {
            break;
        };

        let cur_idx = r3 * pw + c3;
        if east_examined_zero {
            grid[cur_idx] = -nbd;
        } else if grid[cur_idx] == 1 {
            grid[cur_idx] = nbd;
        }

        if r4 == sr && c4 == sc && r3 == r1 && c3 == c1 {
            break;
        }
        r2 = r3;
        c2 = c3;
        r3 = r4;
        c3 = c4;
    }

    Some(pts)
}

fn offset(r: usize, c: usize, dir: usize) -> (usize, usize) {
    let (dr, dc) = DIRS[dir];
    let nr = r.cast_signed() + dr;
    let nc = c.cast_signed() + dc;
    (
        usize::try_from(nr).unwrap_or(0),
        usize::try_from(nc).unwrap_or(0),
    )
}

fn dir_index(dr: isize, dc: isize) -> usize {
    DIRS.iter()
        .position(|&(r, c)| r == dr.signum() && c == dc.signum())
        .unwrap_or(4)
}

/// Andrew's monotone chain convex hull in `O(n log n)`.
#[must_use]
pub fn convex_hull(points: &[Point]) -> Vec<Point> {
    if points.len() <= 2 {
        return points.to_vec();
    }
    let mut pts = points.to_vec();
    pts.sort_by(|a, b| a.x.total_cmp(&b.x).then_with(|| a.y.total_cmp(&b.y)));
    pts.dedup_by(|a, b| (a.x - b.x).abs() < 1e-5 && (a.y - b.y).abs() < 1e-5);
    if pts.len() <= 2 {
        return pts;
    }

    let mut lower = Vec::with_capacity(pts.len());
    for &p in &pts {
        while lower.len() >= 2 && cross(lower[lower.len() - 2], lower[lower.len() - 1], p) <= 0.0 {
            lower.pop();
        }
        lower.push(p);
    }

    let mut upper = Vec::with_capacity(pts.len());
    for &p in pts.iter().rev() {
        while upper.len() >= 2 && cross(upper[upper.len() - 2], upper[upper.len() - 1], p) <= 0.0 {
            upper.pop();
        }
        upper.push(p);
    }

    lower.pop();
    upper.pop();
    lower.extend(upper);
    lower
}

/// Closed-polygon Ramer-Douglas-Peucker simplification (iterative, stack-safe).
#[must_use]
pub fn douglas_peucker_closed(poly: &[Point], epsilon: f32) -> Vec<Point> {
    let n = poly.len();
    if n <= 4 || epsilon <= 0.0 {
        return poly.to_vec();
    }

    // Pick a diameter-like pair (farthest from vertex 0, then farthest from that vertex)
    // so both forced endpoints lie on sharp corners rather than flat edge segments.
    let mut a_idx = 0_usize;
    let mut max_d = -1.0_f32;
    for (idx, &p) in poly.iter().enumerate().skip(1) {
        let d = poly[0].dist(p);
        if d > max_d {
            max_d = d;
            a_idx = idx;
        }
    }
    let mut b_idx = (a_idx + 1) % n;
    let mut max_d2 = -1.0_f32;
    for (idx, &p) in poly.iter().enumerate() {
        let d = poly[a_idx].dist(p);
        if d > max_d2 {
            max_d2 = d;
            b_idx = idx;
        }
    }

    let (start_idx, end_idx) = if a_idx < b_idx {
        (a_idx, b_idx)
    } else {
        (b_idx, a_idx)
    };

    let mut chain_a = Vec::with_capacity(end_idx - start_idx + 1);
    chain_a.extend_from_slice(&poly[start_idx..=end_idx]);

    let mut chain_b = Vec::with_capacity(n - (end_idx - start_idx) + 1);
    chain_b.extend_from_slice(&poly[end_idx..]);
    chain_b.extend_from_slice(&poly[..=start_idx]);

    let mut sim_a = rdp_open(&chain_a, epsilon);
    let mut sim_b = rdp_open(&chain_b, epsilon);
    sim_a.pop();
    sim_b.pop();
    sim_a.extend(sim_b);
    sim_a
}

/// Closed polygon perimeter length.
#[must_use]
pub fn polygon_perimeter(poly: &[Point]) -> f32 {
    if poly.len() < 2 {
        return 0.0;
    }
    let mut total = 0.0_f32;
    for i in 0..poly.len() {
        total += poly[i].dist(poly[(i + 1) % poly.len()]);
    }
    total
}

/// Unsigned polygon area using shoelace formula.
#[must_use]
pub fn contour_area(poly: &[Point]) -> f32 {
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

fn rdp_open(pts: &[Point], epsilon: f32) -> Vec<Point> {
    let n = pts.len();
    if n <= 2 {
        return pts.to_vec();
    }

    let mut keep = vec![false; n];
    keep[0] = true;
    keep[n - 1] = true;
    let mut stack = vec![(0_usize, n - 1)];

    while let Some((start, end)) = stack.pop() {
        if end <= start + 1 {
            continue;
        }
        let a = pts[start];
        let b = pts[end];
        let mut best_dist = -1.0_f32;
        let mut best_idx = start;
        for (idx, &p) in pts.iter().enumerate().take(end).skip(start + 1) {
            let d = perpendicular_dist(p, a, b);
            if d > best_dist {
                best_dist = d;
                best_idx = idx;
            }
        }
        if best_dist > epsilon {
            keep[best_idx] = true;
            stack.push((start, best_idx));
            stack.push((best_idx, end));
        }
    }

    pts.iter()
        .enumerate()
        .filter_map(|(i, &p)| keep[i].then_some(p))
        .collect()
}

fn perpendicular_dist(p: Point, a: Point, b: Point) -> f32 {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let len = dx.hypot(dy);
    if len <= 1e-6 {
        return p.dist(a);
    }
    ((dy * p.x - dx * p.y + b.x * a.y - b.y * a.x).abs()) / len
}

fn cross(o: Point, a: Point, b: Point) -> f32 {
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn traces_hollow_rectangle_and_simplifies_to_quad() {
        let w = 64_usize;
        let h = 64_usize;
        let mut mask = vec![0_u8; w * h];
        for x in 10..54 {
            mask[12 * w + x] = 255;
            mask[52 * w + x] = 255;
        }
        for y in 12..=52 {
            mask[y * w + 10] = 255;
            mask[y * w + 53] = 255;
        }

        let contours = trace_external_contours(&mask, w, h, 8);
        assert_ne!(contours.len(), 0);
        let best = contours
            .iter()
            .max_by(|a, b| contour_area(a).total_cmp(&contour_area(b)))
            .expect("largest contour");
        let hull = convex_hull(best);
        let peri = polygon_perimeter(&hull);
        let approx = douglas_peucker_closed(&hull, 0.03 * peri);
        assert_eq!(approx.len(), 4, "expected 4 vertices, got {approx:?}");
    }
}
