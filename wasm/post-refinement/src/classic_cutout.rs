/// Tier-0 Instant Classic background removal engine (0 MB model download).
///
/// Uses border-prior CIELAB (CIE76) delta-E estimation, boundary-connected BFS
/// flood fill with soft anti-alias ramp, optional interior-hole knockout,
/// closed-form solid-backdrop un-premultiply, green/blue chroma despill,
/// and interactive magic-wand tolerance cutout from `(seed_x, seed_y)`.
use std::collections::VecDeque;

#[derive(Clone, Copy)]
struct Lab {
    l: f32,
    a: f32,
    b: f32,
}

#[derive(Clone, Copy)]
enum ChromaKey {
    None,
    Green,
    Blue,
}

fn build_srgb_to_linear_lut() -> [f32; 256] {
    let mut lut = [0.0f32; 256];
    for (i, entry) in lut.iter_mut().enumerate() {
        #[allow(clippy::cast_precision_loss)]
        let s = i as f32 / 255.0;
        *entry = if s <= 0.04045 {
            s / 12.92
        } else {
            ((s + 0.055) / 1.055).powf(2.4)
        };
    }
    lut
}

#[inline]
fn lab_f(t: f32) -> f32 {
    if t > 0.008_856_452 {
        t.cbrt()
    } else {
        7.787_037 * t + 16.0 / 116.0
    }
}

/// Converts sRGB `u8` triplet to D65 CIELAB using precomputed linear LUT.
#[inline]
fn rgb_to_lab(red: u8, green: u8, blue: u8, lin_lut: &[f32; 256]) -> Lab {
    let rl = lin_lut[red as usize];
    let gl = lin_lut[green as usize];
    let bl = lin_lut[blue as usize];

    let xyz_x = (0.412_456_4 * rl + 0.357_576_1 * gl + 0.180_437_5 * bl) / 0.950_47;
    let xyz_y = 0.212_672_9 * rl + 0.715_152_2 * gl + 0.072_175_0 * bl;
    let xyz_z = (0.019_333_9 * rl + 0.119_192 * gl + 0.950_304_1 * bl) / 1.088_83;

    let fx = lab_f(xyz_x);
    let fy = lab_f(xyz_y);
    let fz = lab_f(xyz_z);

    Lab {
        l: 116.0 * fy - 16.0,
        a: 500.0 * (fx - fy),
        b: 200.0 * (fy - fz),
    }
}

#[inline]
fn delta_e76(p: Lab, q: Lab) -> f32 {
    let dl = p.l - q.l;
    let da = p.a - q.a;
    let db = p.b - q.b;
    (dl * dl + da * da + db * db).sqrt()
}

fn median_f32(vals: &mut [f32]) -> f32 {
    if vals.is_empty() {
        return 0.0;
    }
    vals.sort_by(f32::total_cmp);
    let mid = vals.len() / 2;
    if vals.len() % 2 == 1 {
        vals[mid]
    } else {
        f32::midpoint(vals[mid - 1], vals[mid])
    }
}

/// Estimates border background color `(Lab, [f32; 3] sRGB in 0..1)` via perimeter median + inlier mean.
#[allow(clippy::cast_precision_loss)]
fn estimate_border_bg(rgba: &[u8], w: usize, h: usize, lin_lut: &[f32; 256]) -> (Lab, [f32; 3]) {
    let ring = (w.min(h) / 32).clamp(1, 4);
    let mut ls = Vec::new();
    let mut as_ = Vec::new();
    let mut bs = Vec::new();
    let mut samples: Vec<(Lab, [f32; 3])> = Vec::new();
    let inv255 = 1.0 / 255.0;

    for y in 0..h {
        let on_y = y < ring || y + ring >= h;
        let row = y * w;
        for x in 0..w {
            if !on_y && x >= ring && x + ring < w {
                continue;
            }
            let off = (row + x) * 4;
            let lab = rgb_to_lab(rgba[off], rgba[off + 1], rgba[off + 2], lin_lut);
            let rgb = [
                f32::from(rgba[off]) * inv255,
                f32::from(rgba[off + 1]) * inv255,
                f32::from(rgba[off + 2]) * inv255,
            ];
            ls.push(lab.l);
            as_.push(lab.a);
            bs.push(lab.b);
            samples.push((lab, rgb));
        }
    }

    let med_lab = Lab {
        l: median_f32(&mut ls),
        a: median_f32(&mut as_),
        b: median_f32(&mut bs),
    };

    let mut des: Vec<f32> = samples
        .iter()
        .map(|&(lab, _)| delta_e76(lab, med_lab))
        .collect();
    let mad = median_f32(&mut des);
    let inlier_thresh = (3.0 * mad + 4.0).max(6.0);

    let mut sum_rgb = [0.0f32; 3];
    let mut count = 0.0f32;
    for &(lab, rgb) in &samples {
        if delta_e76(lab, med_lab) <= inlier_thresh {
            sum_rgb[0] += rgb[0];
            sum_rgb[1] += rgb[1];
            sum_rgb[2] += rgb[2];
            count += 1.0;
        }
    }

    let bg_rgb = if count > 0.0 {
        [sum_rgb[0] / count, sum_rgb[1] / count, sum_rgb[2] / count]
    } else if let Some(&(_, first)) = samples.first() {
        first
    } else {
        [1.0, 1.0, 1.0]
    };

    (med_lab, bg_rgb)
}

fn detect_chroma_key(bg_rgb: [f32; 3]) -> ChromaKey {
    let [r, g, b] = bg_rgb;
    if g > r + 0.14 && g > b + 0.14 {
        ChromaKey::Green
    } else if b > r + 0.14 && b > g + 0.14 {
        ChromaKey::Blue
    } else {
        ChromaKey::None
    }
}

/// Un-premultiplies a known background color `bg` from transition pixel `orig`
/// using `F = clamp((C - (1 - alpha) * B) / max(alpha, 0.05), 0, 1)`, and optionally
/// suppresses excess green/blue chroma spill.
#[inline]
fn unmix_and_despill(
    orig: [f32; 3],
    bg: [f32; 3],
    alpha: f32,
    chroma: ChromaKey,
    despill_strength: f32,
) -> [f32; 3] {
    let inv_a = 1.0 - alpha;
    let denom = alpha.max(0.05);
    let mut out = [
        ((orig[0] - inv_a * bg[0]) / denom).clamp(0.0, 1.0),
        ((orig[1] - inv_a * bg[1]) / denom).clamp(0.0, 1.0),
        ((orig[2] - inv_a * bg[2]) / denom).clamp(0.0, 1.0),
    ];

    if despill_strength > 0.0 {
        match chroma {
            ChromaKey::Green => {
                let limit = out[0].max(out[2]);
                if out[1] > limit {
                    out[1] += (limit - out[1]) * despill_strength;
                }
            }
            ChromaKey::Blue => {
                let limit = out[0].max(out[1]);
                if out[2] > limit {
                    out[2] += (limit - out[2]) * despill_strength;
                }
            }
            ChromaKey::None => {}
        }
    }

    out
}

#[inline]
fn alpha_ramp(de: f32, t_low: f32, t_high: f32) -> f32 {
    if de <= t_low {
        0.0
    } else if de >= t_high || t_high <= t_low {
        1.0
    } else {
        ((de - t_low) / (t_high - t_low)).clamp(0.0, 1.0)
    }
}

/// Removes a uniform studio/white/chroma backdrop using border-prior LAB delta-E
/// flood fill, optional interior-hole removal, closed-form un-premultiply, and
/// green/blue chroma despill.
#[must_use]
#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
pub fn classic_remove_bg(
    rgba: &[u8],
    w: usize,
    h: usize,
    tolerance: f32,
    softness: f32,
    remove_holes: bool,
    despill_strength: f32,
) -> Vec<u8> {
    let Some(npx) = w.checked_mul(h) else {
        return Vec::new();
    };
    let Some(expected) = npx.checked_mul(4) else {
        return Vec::new();
    };
    if w == 0 || h == 0 || rgba.len() != expected {
        return rgba.to_vec();
    }

    let t_low = if tolerance.is_finite() {
        tolerance.clamp(0.0, 100.0)
    } else {
        18.0
    };
    let soft = if softness.is_finite() {
        softness.clamp(0.0, 60.0)
    } else {
        8.0
    };
    let t_high = t_low + soft;
    let despill = if despill_strength.is_finite() {
        despill_strength.clamp(0.0, 1.0)
    } else {
        0.0
    };

    let lin_lut = build_srgb_to_linear_lut();
    let (bg_lab, bg_rgb) = estimate_border_bg(rgba, w, h, &lin_lut);
    let chroma = detect_chroma_key(bg_rgb);

    // Precompute delta-E distance to border background for every pixel.
    let mut dists = vec![0.0f32; npx];
    for (i, d) in dists.iter_mut().enumerate() {
        let off = i * 4;
        let lab = rgb_to_lab(rgba[off], rgba[off + 1], rgba[off + 2], &lin_lut);
        *d = delta_e76(lab, bg_lab);
    }

    // BFS flood-fill from perimeter pixels within t_high.
    let mut visited = vec![false; npx];
    let mut queue = VecDeque::with_capacity((w + h) * 2);

    for x in 0..w {
        for y in [0, h - 1] {
            let idx = y * w + x;
            if !visited[idx] && dists[idx] <= t_high {
                visited[idx] = true;
                queue.push_back(idx);
            }
        }
    }
    for y in 1..h.saturating_sub(1) {
        for x in [0, w - 1] {
            let idx = y * w + x;
            if !visited[idx] && dists[idx] <= t_high {
                visited[idx] = true;
                queue.push_back(idx);
            }
        }
    }

    while let Some(idx) = queue.pop_front() {
        let x = idx % w;
        let y = idx / w;
        let neighbors = [
            if x > 0 { Some(idx - 1) } else { None },
            if x + 1 < w { Some(idx + 1) } else { None },
            if y > 0 { Some(idx - w) } else { None },
            if y + 1 < h { Some(idx + w) } else { None },
        ];
        for ni in neighbors.into_iter().flatten() {
            if !visited[ni] && dists[ni] <= t_high {
                visited[ni] = true;
                queue.push_back(ni);
            }
        }
    }

    let mut out = rgba.to_vec();
    let inv255 = 1.0 / 255.0;

    for i in 0..npx {
        let is_bg = visited[i] || (remove_holes && dists[i] <= t_high);
        if !is_bg {
            continue;
        }
        let off = i * 4;
        let orig_a = f32::from(rgba[off + 3]) * inv255;
        let new_a = alpha_ramp(dists[i], t_low, t_high).min(orig_a);
        out[off + 3] = (new_a * 255.0).round().clamp(0.0, 255.0) as u8;

        if new_a > 0.0 && new_a < 0.995 && despill > 0.0 {
            let orig = [
                f32::from(rgba[off]) * inv255,
                f32::from(rgba[off + 1]) * inv255,
                f32::from(rgba[off + 2]) * inv255,
            ];
            let unmixed = unmix_and_despill(orig, bg_rgb, new_a, chroma, despill);
            for c in 0..3 {
                let blended = orig[c] + (unmixed[c] - orig[c]) * despill;
                out[off + c] = (blended * 255.0).round().clamp(0.0, 255.0) as u8;
            }
        }
    }

    out
}

struct WandParams {
    t_low: f32,
    t_high: f32,
    seed_rgb: [f32; 3],
    chroma: ChromaKey,
}

#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
fn apply_wand_pixel(rgba: &[u8], out: &mut [u8], off: usize, de: f32, params: &WandParams) {
    let inv255 = 1.0 / 255.0;
    let orig_a = f32::from(rgba[off + 3]) * inv255;
    let new_a = alpha_ramp(de, params.t_low, params.t_high).min(orig_a);
    out[off + 3] = (new_a * 255.0).round().clamp(0.0, 255.0) as u8;

    if new_a > 0.0 && new_a < 0.995 {
        let orig = [
            f32::from(rgba[off]) * inv255,
            f32::from(rgba[off + 1]) * inv255,
            f32::from(rgba[off + 2]) * inv255,
        ];
        let unmixed = unmix_and_despill(orig, params.seed_rgb, new_a, params.chroma, 1.0);
        for c in 0..3 {
            out[off + c] = (unmixed[c] * 255.0).round().clamp(0.0, 255.0) as u8;
        }
    }
}

/// Magic-wand LAB delta-E cutout seeded at `(seed_x, seed_y)`.
/// When `contiguous` is true, BFS stops at pixels with `delta_E > tolerance + softness`.
/// When `contiguous` is false, all matching pixels across the image are erased.
#[must_use]
#[allow(clippy::too_many_arguments)]
pub fn magic_wand_cutout(
    rgba: &[u8],
    w: usize,
    h: usize,
    seed_x: usize,
    seed_y: usize,
    tolerance: f32,
    softness: f32,
    contiguous: bool,
) -> Vec<u8> {
    let Some(npx) = w.checked_mul(h) else {
        return Vec::new();
    };
    let Some(expected) = npx.checked_mul(4) else {
        return Vec::new();
    };
    if w == 0 || h == 0 || seed_x >= w || seed_y >= h || rgba.len() != expected {
        return rgba.to_vec();
    }

    let t_low = if tolerance.is_finite() {
        tolerance.clamp(0.0, 100.0)
    } else {
        15.0
    };
    let soft = if softness.is_finite() {
        softness.clamp(0.0, 60.0)
    } else {
        5.0
    };
    let t_high = t_low + soft;

    let lin_lut = build_srgb_to_linear_lut();
    let seed_off = (seed_y * w + seed_x) * 4;
    let seed_lab = rgb_to_lab(
        rgba[seed_off],
        rgba[seed_off + 1],
        rgba[seed_off + 2],
        &lin_lut,
    );
    let inv255 = 1.0 / 255.0;
    let seed_rgb = [
        f32::from(rgba[seed_off]) * inv255,
        f32::from(rgba[seed_off + 1]) * inv255,
        f32::from(rgba[seed_off + 2]) * inv255,
    ];
    let chroma = detect_chroma_key(seed_rgb);
    let params = WandParams {
        t_low,
        t_high,
        seed_rgb,
        chroma,
    };
    let mut out = rgba.to_vec();

    if !contiguous {
        for i in 0..npx {
            let off = i * 4;
            let lab = rgb_to_lab(rgba[off], rgba[off + 1], rgba[off + 2], &lin_lut);
            let de = delta_e76(lab, seed_lab);
            if de <= t_high {
                apply_wand_pixel(rgba, &mut out, off, de, &params);
            }
        }
        return out;
    }

    let mut visited = vec![false; npx];
    let mut queue = VecDeque::new();
    let seed_idx = seed_y * w + seed_x;
    visited[seed_idx] = true;
    queue.push_back(seed_idx);

    while let Some(idx) = queue.pop_front() {
        let off = idx * 4;
        let lab = rgb_to_lab(rgba[off], rgba[off + 1], rgba[off + 2], &lin_lut);
        let de = delta_e76(lab, seed_lab);
        apply_wand_pixel(rgba, &mut out, off, de, &params);

        let x = idx % w;
        let y = idx / w;
        let neighbors = [
            if x > 0 { Some(idx - 1) } else { None },
            if x + 1 < w { Some(idx + 1) } else { None },
            if y > 0 { Some(idx - w) } else { None },
            if y + 1 < h { Some(idx + w) } else { None },
        ];
        for ni in neighbors.into_iter().flatten() {
            if visited[ni] {
                continue;
            }
            let noff = ni * 4;
            let nlab = rgb_to_lab(rgba[noff], rgba[noff + 1], rgba[noff + 2], &lin_lut);
            if delta_e76(nlab, seed_lab) <= t_high {
                visited[ni] = true;
                queue.push_back(ni);
            }
        }
    }

    out
}
