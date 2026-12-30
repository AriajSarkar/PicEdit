/// Shared Matting — optional unknown-band confidence-weighted alpha blend.
///
/// Upgraded from single-pair selection (which produced speckle noise) to a
/// confidence-weighted average across up to `K = 3` nearest FG/BG samples per side,
/// followed by a lightweight 3x3 unknown-band spatial smoothing pass.
const MAX_SAMPLES: usize = 3;
const MIN_SEARCH: usize = 12;
const MAX_SEARCH: usize = 28;
const MIN_FG_BG_DENOM: f32 = 100.0;

struct ColorSample {
    r: f32,
    g: f32,
    b: f32,
    dist_sq: i32,
}

#[allow(
    clippy::too_many_arguments,
    clippy::cast_possible_wrap,
    clippy::cast_sign_loss
)]
fn collect_samples(
    rgba: &[u8],
    trimap: &[u8],
    spiral: &[(isize, isize, i32)],
    w: usize,
    h: usize,
    col: usize,
    row: usize,
    fg_samples: &mut Vec<ColorSample>,
    bg_samples: &mut Vec<ColorSample>,
) {
    fg_samples.clear();
    bg_samples.clear();
    let wi = w as isize;
    let hi = h as isize;
    let xi = col as isize;
    let yi = row as isize;

    for &(dx, dy, d2) in spiral {
        if fg_samples.len() >= MAX_SAMPLES && bg_samples.len() >= MAX_SAMPLES {
            break;
        }
        let sx = xi + dx;
        let sy = yi + dy;
        if sx < 0 || sx >= wi || sy < 0 || sy >= hi {
            continue;
        }
        let si = sy as usize * w + sx as usize;
        let off = si * 4;
        if fg_samples.len() < MAX_SAMPLES && trimap[si] == 255 {
            fg_samples.push(ColorSample {
                r: f32::from(rgba[off]),
                g: f32::from(rgba[off + 1]),
                b: f32::from(rgba[off + 2]),
                dist_sq: d2,
            });
        } else if bg_samples.len() < MAX_SAMPLES && trimap[si] == 0 {
            bg_samples.push(ColorSample {
                r: f32::from(rgba[off]),
                g: f32::from(rgba[off + 1]),
                b: f32::from(rgba[off + 2]),
                dist_sq: d2,
            });
        }
    }
}

#[allow(clippy::cast_precision_loss)]
fn estimate_pixel_alpha(
    cr: f32,
    cg: f32,
    cb: f32,
    prior: f32,
    fg_samples: &[ColorSample],
    bg_samples: &[ColorSample],
) -> f32 {
    let mut weight_sum = 0.0f32;
    let mut alpha_sum = 0.0f32;
    let mut best_cost = f32::MAX;

    for fg in fg_samples {
        for bg in bg_samples {
            let dr = fg.r - bg.r;
            let dg = fg.g - bg.g;
            let db = fg.b - bg.b;
            let denom = dr * dr + dg * dg + db * db;
            if denom < MIN_FG_BG_DENOM {
                continue;
            }

            let numer = (cr - bg.r) * dr + (cg - bg.g) * dg + (cb - bg.b) * db;
            let a = (numer / denom).clamp(0.0, 1.0);
            let rr = a * fg.r + (1.0 - a) * bg.r;
            let rg = a * fg.g + (1.0 - a) * bg.g;
            let rb = a * fg.b + (1.0 - a) * bg.b;
            let err = (cr - rr) * (cr - rr) + (cg - rg) * (cg - rg) + (cb - rb) * (cb - rb);
            let dist_penalty = (fg.dist_sq + bg.dist_sq) as f32 * 0.01;
            let cost = err + dist_penalty;
            let wt = 1.0 / (1.0 + cost * 0.01);

            weight_sum += wt;
            alpha_sum += wt * a;
            if cost < best_cost {
                best_cost = cost;
            }
        }
    }

    if weight_sum <= 0.0 {
        return prior;
    }

    let est_alpha = alpha_sum / weight_sum;
    let confidence = 1.0 / (1.0 + best_cost * 0.001);
    let blend = (0.25 + 0.55 * confidence.min(1.0)).clamp(0.0, 0.8);
    (prior * (1.0 - blend) + est_alpha * blend).clamp(0.0, 1.0)
}

#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    clippy::cast_possible_wrap
)]
pub fn shared_matting(
    alpha: &mut [f32],
    rgba: &[u8],
    trimap: &[u8],
    w: usize,
    h: usize,
    trimap_radius: usize,
) {
    let Some(npx) = w.checked_mul(h) else {
        return;
    };
    let Some(expected_rgba) = npx.checked_mul(4) else {
        return;
    };
    if w == 0 || h == 0 || alpha.len() != npx || trimap.len() != npx || rgba.len() != expected_rgba
    {
        return;
    }

    let max_search = (trimap_radius.saturating_add(4)).clamp(MIN_SEARCH, MAX_SEARCH) as isize;
    let side = (2 * max_search + 1) as usize;
    let mut spiral: Vec<(isize, isize, i32)> = Vec::with_capacity(side * side);
    for dy in -max_search..=max_search {
        for dx in -max_search..=max_search {
            if dx == 0 && dy == 0 {
                continue;
            }
            spiral.push((dx, dy, (dx * dx + dy * dy) as i32));
        }
    }
    spiral.sort_unstable_by_key(|s| s.2);

    let mut fg_samples = Vec::with_capacity(MAX_SAMPLES);
    let mut bg_samples = Vec::with_capacity(MAX_SAMPLES);
    let mut updated = alpha.to_vec();

    for row in 0..h {
        let row_off = row * w;
        for col in 0..w {
            let idx = row_off + col;
            if trimap[idx] != 128 {
                continue;
            }
            collect_samples(
                rgba,
                trimap,
                &spiral,
                w,
                h,
                col,
                row,
                &mut fg_samples,
                &mut bg_samples,
            );
            if fg_samples.is_empty() || bg_samples.is_empty() {
                continue;
            }
            let off = idx * 4;
            updated[idx] = estimate_pixel_alpha(
                f32::from(rgba[off]),
                f32::from(rgba[off + 1]),
                f32::from(rgba[off + 2]),
                alpha[idx],
                &fg_samples,
                &bg_samples,
            );
        }
    }

    // Light 3x3 spatial smoothing restricted strictly to the unknown band.
    for row in 0..h {
        let y0 = row.saturating_sub(1);
        let y1 = (row + 1).min(h - 1);
        let row_off = row * w;
        for col in 0..w {
            let idx = row_off + col;
            if trimap[idx] != 128 {
                continue;
            }
            let x0 = col.saturating_sub(1);
            let x1 = (col + 1).min(w - 1);
            let mut sum = 0.0f32;
            let mut count = 0.0f32;
            for sy in y0..=y1 {
                let srow = sy * w;
                for sx in x0..=x1 {
                    sum += updated[srow + sx];
                    count += 1.0;
                }
            }
            let smooth = sum / count;
            alpha[idx] = (0.5 * updated[idx] + 0.5 * smooth).clamp(0.0, 1.0);
        }
    }
}
