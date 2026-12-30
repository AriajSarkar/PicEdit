/// Trimap generation via BFS distance transform — O(n) instead of O(n*r²).
///
/// Values: 0 = definite BG, 128 = unknown, 255 = definite FG.
use std::collections::VecDeque;

pub const DEFAULT_TRIMAP_SCALE: f32 = 0.008;
const FG_THRESH: f32 = 0.95;
const BG_THRESH: f32 = 0.05;

/// Computes a resolution-scaled trimap band radius: `max(2, round(min(w, h) * scale))`,
/// capped at 24 px so 4K+ images stay bounded and fast.
#[must_use]
#[allow(
    clippy::cast_precision_loss,
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss
)]
pub fn scaled_trimap_radius(width: usize, height: usize, scale: f32) -> usize {
    if !scale.is_finite() || scale <= 0.0 {
        return 2;
    }
    let min_dim = width.min(height) as f32;
    ((min_dim * scale).round() as usize).clamp(2, 24)
}

#[cfg(test)]
#[must_use]
pub fn generate_trimap_bfs(alpha: &[f32], width: usize, height: usize, radius: usize) -> Vec<u8> {
    generate_trimap_bfs_with_locks(alpha, width, height, radius, None, None)
}

/// Generates a trimap with optional user foreground/background lock masks.
/// Any pixel where `keep_mask[i] != 0` is pinned to `255` (definite FG).
/// Any pixel where `erase_mask[i] != 0` is pinned to `0` (definite BG).
/// If both flags are set for the same pixel, `keep_mask` takes precedence.
#[must_use]
#[allow(clippy::cast_possible_truncation)]
pub fn generate_trimap_bfs_with_locks(
    alpha: &[f32],
    width: usize,
    height: usize,
    radius: usize,
    keep_mask: Option<&[u8]>,
    erase_mask: Option<&[u8]>,
) -> Vec<u8> {
    let Some(npx) = width.checked_mul(height) else {
        return Vec::new();
    };
    if width == 0 || height == 0 || alpha.len() != npx {
        return Vec::new();
    }

    let keep = keep_mask.filter(|m| m.len() == npx);
    let erase = erase_mask.filter(|m| m.len() == npx);

    let max_dist = radius.min(u32::MAX as usize - 1) as u32;
    let mut trimap = vec![128u8; npx];
    let mut dist = vec![u32::MAX; npx];
    let mut queue: VecDeque<usize> = VecDeque::with_capacity(npx / 4);

    for row_idx in 0..height {
        let row_off = row_idx * width;
        for col_idx in 0..width {
            let idx = row_off + col_idx;
            let is_keep = keep.is_some_and(|m| m[idx] != 0);
            let is_erase = !is_keep && erase.is_some_and(|m| m[idx] != 0);
            if is_keep || is_erase {
                continue;
            }

            let val = alpha[idx];
            let mut is_edge = false;
            if col_idx > 0 && (alpha[idx - 1] - val).abs() > 0.3 {
                is_edge = true;
            }
            if col_idx + 1 < width && (alpha[idx + 1] - val).abs() > 0.3 {
                is_edge = true;
            }
            if row_idx > 0 && (alpha[idx - width] - val).abs() > 0.3 {
                is_edge = true;
            }
            if row_idx + 1 < height && (alpha[idx + width] - val).abs() > 0.3 {
                is_edge = true;
            }

            if (val > BG_THRESH && val < FG_THRESH) || is_edge {
                dist[idx] = 0;
                queue.push_back(idx);
            }
        }
    }

    while let Some(idx) = queue.pop_front() {
        let next_dist = dist[idx] + 1;
        if next_dist > max_dist {
            continue;
        }

        let col_idx = idx % width;
        let row_idx = idx / width;
        let neighbors = [
            if col_idx > 0 { Some(idx - 1) } else { None },
            if col_idx + 1 < width {
                Some(idx + 1)
            } else {
                None
            },
            if row_idx > 0 { Some(idx - width) } else { None },
            if row_idx + 1 < height {
                Some(idx + width)
            } else {
                None
            },
        ];

        for ni in neighbors.into_iter().flatten() {
            if keep.is_some_and(|m| m[ni] != 0) || erase.is_some_and(|m| m[ni] != 0) {
                continue;
            }
            if next_dist < dist[ni] {
                dist[ni] = next_dist;
                queue.push_back(ni);
            }
        }
    }

    for i in 0..npx {
        if keep.is_some_and(|m| m[i] != 0) {
            trimap[i] = 255;
        } else if erase.is_some_and(|m| m[i] != 0) {
            trimap[i] = 0;
        } else if dist[i] <= max_dist {
            trimap[i] = 128;
        } else if alpha[i] >= FG_THRESH {
            trimap[i] = 255;
        } else if alpha[i] <= BG_THRESH {
            trimap[i] = 0;
        }
    }

    trimap
}
