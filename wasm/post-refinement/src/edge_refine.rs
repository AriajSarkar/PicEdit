/// Edge refinement — Scharr operator (better isotropy than Sobel, same cost).
///
/// Opt-in **Hard Edge / Logo mode only**: pushes mid-transition alpha toward 0 or 1
/// at strong image gradients. Do NOT run in the default portrait/hair pipeline where
/// soft sub-pixel alpha ramps must be preserved.
pub fn refine_edges_scharr(
    alpha: &mut [f32],
    guide: &[f32],
    w: usize,
    h: usize,
    edge_threshold: f32,
) {
    let Some(npx) = w.checked_mul(h) else {
        return;
    };
    if h < 3 || w < 3 || alpha.len() != npx || guide.len() != npx {
        return;
    }

    let threshold = if edge_threshold.is_finite() {
        edge_threshold.clamp(0.0, 1.0)
    } else {
        0.15
    };

    let mut edges = vec![0.0f32; npx];
    let mut max_edge = 0.0f32;

    for y in 1..h - 1 {
        let yw = y * w;
        let yw_prev = (y - 1) * w;
        let yw_next = (y + 1) * w;

        for x in 1..w - 1 {
            let gx = -3.0 * guide[yw_prev + x - 1] + 3.0 * guide[yw_prev + x + 1]
                - 10.0 * guide[yw + x - 1]
                + 10.0 * guide[yw + x + 1]
                - 3.0 * guide[yw_next + x - 1]
                + 3.0 * guide[yw_next + x + 1];

            let gy = -3.0 * guide[yw_prev + x - 1]
                - 10.0 * guide[yw_prev + x]
                - 3.0 * guide[yw_prev + x + 1]
                + 3.0 * guide[yw_next + x - 1]
                + 10.0 * guide[yw_next + x]
                + 3.0 * guide[yw_next + x + 1];

            let mag = gx.abs() + gy.abs();
            edges[yw + x] = mag;
            if mag > max_edge {
                max_edge = mag;
            }
        }
    }

    if max_edge < 1e-6 {
        return;
    }

    let inv_max = 1.0 / max_edge;
    let thresh_inv = if threshold < 1.0 {
        1.0 / (1.0 - threshold)
    } else {
        1.0
    };

    for y in 1..h - 1 {
        let yw = y * w;
        for x in 1..w - 1 {
            let idx = yw + x;
            let a = alpha[idx];

            if a <= 0.05 || a >= 0.95 {
                continue;
            }

            let edge = edges[idx] * inv_max;
            if edge < threshold {
                continue;
            }

            let strength = ((edge - threshold) * thresh_inv).min(1.0);
            alpha[idx] = if a > 0.5 {
                a + (1.0 - a) * strength * 0.5
            } else {
                a * (1.0 - strength * 0.5)
            };
        }
    }
}
