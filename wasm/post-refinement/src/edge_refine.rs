/// Edge refinement — isotropic RGB Scharr operator with fixed analytical normalization.
///
/// Opt-in **Hard Edge / Logo mode only**: pushes mid-transition alpha toward 0 or 1
/// at strong RGB image gradients (detecting isoluminant chromatic edges without letting
/// a single specular highlight suppress gradients elsewhere). Do NOT run in the default
/// portrait/hair pipeline where soft sub-pixel alpha ramps must be preserved.
const SCHARR_FULL_SCALE: f32 = 16.0;
const RGB_NORM_SCALE: f32 = 1.732_050_8; // sqrt(3)

#[inline]
fn scharr_channel_sq(ch: &[f32], yw_prev: usize, yw: usize, yw_next: usize, x: usize) -> f32 {
    let gx = -3.0 * ch[yw_prev + x - 1] + 3.0 * ch[yw_prev + x + 1] - 10.0 * ch[yw + x - 1]
        + 10.0 * ch[yw + x + 1]
        - 3.0 * ch[yw_next + x - 1]
        + 3.0 * ch[yw_next + x + 1];

    let gy = -3.0 * ch[yw_prev + x - 1] - 10.0 * ch[yw_prev + x] - 3.0 * ch[yw_prev + x + 1]
        + 3.0 * ch[yw_next + x - 1]
        + 10.0 * ch[yw_next + x]
        + 3.0 * ch[yw_next + x + 1];

    gx * gx + gy * gy
}

pub fn refine_edges_scharr_rgb(
    alpha: &mut [f32],
    guide_r: &[f32],
    guide_g: &[f32],
    guide_b: &[f32],
    w: usize,
    h: usize,
    edge_threshold: f32,
) {
    let Some(npx) = w.checked_mul(h) else {
        return;
    };
    if h < 3
        || w < 3
        || alpha.len() != npx
        || guide_r.len() != npx
        || guide_g.len() != npx
        || guide_b.len() != npx
    {
        return;
    }

    let threshold = if edge_threshold.is_finite() {
        edge_threshold.clamp(0.0, 1.0)
    } else {
        0.15
    };

    let inv_full_scale = 1.0 / (SCHARR_FULL_SCALE * RGB_NORM_SCALE);
    let thresh_inv = if threshold < 1.0 {
        1.0 / (1.0 - threshold)
    } else {
        1.0
    };

    for y in 1..h - 1 {
        let yw = y * w;
        let yw_prev = (y - 1) * w;
        let yw_next = (y + 1) * w;

        for x in 1..w - 1 {
            let idx = yw + x;
            let a = alpha[idx];
            if a <= 0.05 || a >= 0.95 {
                continue;
            }

            let sum_sq = scharr_channel_sq(guide_r, yw_prev, yw, yw_next, x)
                + scharr_channel_sq(guide_g, yw_prev, yw, yw_next, x)
                + scharr_channel_sq(guide_b, yw_prev, yw, yw_next, x);
            let edge = sum_sq.sqrt() * inv_full_scale;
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
