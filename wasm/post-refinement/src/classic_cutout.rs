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
fn srgb_to_linear(s: f32) -> f32 {
    let c = s.clamp(0.0, 1.0);
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

#[inline]
fn linear_to_srgb(l: f32) -> f32 {
    let c = l.clamp(0.0, 1.0);
    if c <= 0.003_130_8 {
        c * 12.92
    } else {
        1.055 * c.powf(1.0 / 2.4) - 0.055
    }
}

#[inline]
fn pixel_lin(rgba: &[u8], off: usize, lin_lut: &[f32; 256]) -> [f32; 3] {
    [
        lin_lut[rgba[off] as usize],
        lin_lut[rgba[off + 1] as usize],
        lin_lut[rgba[off + 2] as usize],
    ]
}

#[inline]
#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
fn write_linear_rgb(out: &mut [u8], off: usize, lin: [f32; 3]) {
    out[off] = (linear_to_srgb(lin[0]) * 255.0).round().clamp(0.0, 255.0) as u8;
    out[off + 1] = (linear_to_srgb(lin[1]) * 255.0).round().clamp(0.0, 255.0) as u8;
    out[off + 2] = (linear_to_srgb(lin[2]) * 255.0).round().clamp(0.0, 255.0) as u8;
}

#[inline]
fn is_near_pure_white(rgb: [f32; 3]) -> bool {
    let min_c = rgb[0].min(rgb[1]).min(rgb[2]);
    let max_c = rgb[0].max(rgb[1]).max(rgb[2]);
    min_c >= 248.0 / 255.0 && (max_c - min_c) <= 6.0 / 255.0
}

#[inline]
fn has_chroma_spill(rgb_srgb: [f32; 3], chroma: ChromaKey) -> bool {
    match chroma {
        ChromaKey::Green => rgb_srgb[1] > rgb_srgb[0].max(rgb_srgb[2]),
        ChromaKey::Blue => rgb_srgb[2] > rgb_srgb[0].max(rgb_srgb[1]),
        ChromaKey::None => false,
    }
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

/// Exact Porter-Duff minimum legal alpha ensuring `F = (C - (1 - a) * B) / a` stays in `[0, 1]`.
#[inline]
fn min_legal_alpha(orig: [f32; 3], bg: [f32; 3]) -> f32 {
    let mut a_min = 0.0f32;
    for c in 0..3 {
        let diff = orig[c] - bg[c];
        let needed = if diff < 0.0 {
            (-diff) / bg[c].max(1e-4)
        } else if diff > 0.0 {
            diff / (1.0 - bg[c]).max(1e-4)
        } else {
            0.0
        };
        if needed > a_min {
            a_min = needed;
        }
    }
    a_min.clamp(0.0, 1.0)
}

/// Un-premultiplies a known background color `bg` from transition pixel `orig`
/// using `F = clamp((C - (1 - alpha) * B) / alpha, 0, 1)` with `alpha >= min_legal_alpha`
/// (prevents negative-clamp black crust on pale/pastel edges), plus optional chroma despill.
#[inline]
fn unmix_and_despill(
    orig: [f32; 3],
    bg: [f32; 3],
    alpha: f32,
    chroma: ChromaKey,
    despill_strength: f32,
) -> [f32; 3] {
    let safe_a = alpha.max(min_legal_alpha(orig, bg)).max(0.02);
    let inv_a = 1.0 - safe_a;
    let mut out = [
        ((orig[0] - inv_a * bg[0]) / safe_a).clamp(0.0, 1.0),
        ((orig[1] - inv_a * bg[1]) / safe_a).clamp(0.0, 1.0),
        ((orig[2] - inv_a * bg[2]) / safe_a).clamp(0.0, 1.0),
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

/// Flood-fills border-connected pixels with `field[i] <= thresh`.
fn flood_border_mask(field: &[f32], w: usize, h: usize, thresh: f32) -> Vec<bool> {
    let mut visited = vec![false; w * h];
    let mut queue = VecDeque::with_capacity((w + h) * 2);

    for x in 0..w {
        for y in [0, h - 1] {
            let idx = y * w + x;
            if !visited[idx] && field[idx] <= thresh {
                visited[idx] = true;
                queue.push_back(idx);
            }
        }
    }
    for y in 1..h.saturating_sub(1) {
        for x in [0, w - 1] {
            let idx = y * w + x;
            if !visited[idx] && field[idx] <= thresh {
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
            if !visited[ni] && field[ni] <= thresh {
                visited[ni] = true;
                queue.push_back(ni);
            }
        }
    }

    visited
}

/// 2-pixel BFS dilation into outer anti-aliased fringe where `delta-E > t_high`.
#[allow(clippy::too_many_arguments)]
fn dilate_aa_fringe(
    rgba: &[u8],
    visited: &[bool],
    dists: &[f32],
    w: usize,
    h: usize,
    bg_lin: [f32; 3],
    chroma: ChromaKey,
    fringe_max_de: f32,
    lin_lut: &[f32; 256],
) -> Vec<bool> {
    let npx = w * h;
    let inv255 = 1.0 / 255.0;
    let mut fringe = vec![false; npx];
    let mut frontier: Vec<usize> = visited
        .iter()
        .enumerate()
        .filter_map(|(i, &v)| v.then_some(i))
        .collect();

    for _ in 0..2 {
        let mut next = Vec::new();
        for idx in frontier {
            let x = idx % w;
            let y = idx / w;
            let neighbors = [
                if x > 0 { Some(idx - 1) } else { None },
                if x + 1 < w { Some(idx + 1) } else { None },
                if y > 0 { Some(idx - w) } else { None },
                if y + 1 < h { Some(idx + w) } else { None },
            ];
            for ni in neighbors.into_iter().flatten() {
                if visited[ni] || fringe[ni] {
                    continue;
                }
                let noff = ni * 4;
                let orig_lin = pixel_lin(rgba, noff, lin_lut);
                let orig_srgb = [
                    f32::from(rgba[noff]) * inv255,
                    f32::from(rgba[noff + 1]) * inv255,
                    f32::from(rgba[noff + 2]) * inv255,
                ];
                let a_legal = min_legal_alpha(orig_lin, bg_lin);
                if (dists[ni] <= fringe_max_de && a_legal < 0.95)
                    || has_chroma_spill(orig_srgb, chroma)
                {
                    fringe[ni] = true;
                    next.push(ni);
                }
            }
        }
        if next.is_empty() {
            break;
        }
        frontier = next;
    }

    fringe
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
    let bg_lin = [
        srgb_to_linear(bg_rgb[0]),
        srgb_to_linear(bg_rgb[1]),
        srgb_to_linear(bg_rgb[2]),
    ];
    let chroma = detect_chroma_key(bg_rgb);

    // Precompute delta-E distance to border background for every pixel.
    let mut dists = vec![0.0f32; npx];
    for (i, d) in dists.iter_mut().enumerate() {
        let off = i * 4;
        let lab = rgb_to_lab(rgba[off], rgba[off + 1], rgba[off + 2], &lin_lut);
        *d = delta_e76(lab, bg_lab);
    }

    // BFS flood-fill from perimeter pixels within t_high.
    let visited = flood_border_mask(&dists, w, h, t_high);

    let mut out = rgba.to_vec();
    let inv255 = 1.0 / 255.0;
    let fringe_max_de = t_high * 2.5;
    let fringe = dilate_aa_fringe(
        rgba,
        &visited,
        &dists,
        w,
        h,
        bg_lin,
        chroma,
        fringe_max_de,
        &lin_lut,
    );

    for i in 0..npx {
        let is_bg = visited[i] || (remove_holes && dists[i] <= t_high);
        let is_fringe = !is_bg && fringe[i];
        if !is_bg && !is_fringe {
            continue;
        }
        let off = i * 4;
        let orig_a = f32::from(rgba[off + 3]) * inv255;
        let orig_lin = pixel_lin(rgba, off, &lin_lut);
        let a_legal = min_legal_alpha(orig_lin, bg_lin);

        let new_a = if is_bg {
            let ramp_a = alpha_ramp(dists[i], t_low, t_high);
            if ramp_a <= 0.0 {
                0.0
            } else {
                // Never drop alpha below legal linear un-mix alpha (stops black crust).
                ramp_a.max(a_legal * 0.85).min(orig_a)
            }
        } else if dists[i] <= fringe_max_de && a_legal < 0.95 {
            a_legal.min(orig_a)
        } else {
            orig_a
        };

        out[off + 3] = (new_a * 255.0).round().clamp(0.0, 255.0) as u8;

        if new_a > 0.0 && despill > 0.0 && (is_fringe || new_a < 0.995) {
            let unmixed = unmix_and_despill(orig_lin, bg_lin, new_a, chroma, despill);
            write_linear_rgb(&mut out, off, unmixed);
        }
    }

    out
}

struct WandParams {
    t_low: f32,
    t_high: f32,
    seed_lin: [f32; 3],
    chroma: ChromaKey,
}

#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
fn apply_wand_pixel(
    rgba: &[u8],
    out: &mut [u8],
    off: usize,
    de: f32,
    params: &WandParams,
    lin_lut: &[f32; 256],
) {
    let inv255 = 1.0 / 255.0;
    let orig_a = f32::from(rgba[off + 3]) * inv255;
    let orig_lin = pixel_lin(rgba, off, lin_lut);
    let ramp_a = alpha_ramp(de, params.t_low, params.t_high);
    let new_a = if ramp_a <= 0.0 {
        0.0
    } else {
        ramp_a
            .max(min_legal_alpha(orig_lin, params.seed_lin) * 0.85)
            .min(orig_a)
    };
    out[off + 3] = (new_a * 255.0).round().clamp(0.0, 255.0) as u8;

    if new_a > 0.0 && new_a < 0.995 {
        let unmixed = unmix_and_despill(orig_lin, params.seed_lin, new_a, params.chroma, 1.0);
        write_linear_rgb(out, off, unmixed);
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
    let seed_lin = pixel_lin(rgba, seed_off, &lin_lut);
    let chroma = detect_chroma_key(seed_rgb);
    let params = WandParams {
        t_low,
        t_high,
        seed_lin,
        chroma,
    };
    let mut out = rgba.to_vec();

    if !contiguous {
        for i in 0..npx {
            let off = i * 4;
            let lab = rgb_to_lab(rgba[off], rgba[off + 1], rgba[off + 2], &lin_lut);
            let de = delta_e76(lab, seed_lab);
            if de <= t_high {
                apply_wand_pixel(rgba, &mut out, off, de, &params, &lin_lut);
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
        apply_wand_pixel(rgba, &mut out, off, de, &params, &lin_lut);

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

/// Builds an exterior reachability mask from image borders for `protect_interior_whites`,
/// stopping at opaque subject barriers (`a_min >= t_opaq`) while dilating 2 px into AA edges.
fn build_exterior_alpha_mask(
    a_mins: &[f32],
    w: usize,
    h: usize,
    flood_thresh: f32,
    t_opaq: f32,
) -> Vec<bool> {
    let mut exterior = flood_border_mask(a_mins, w, h, flood_thresh);

    // Two-pixel dilation into transition pixels (`a_min < t_opaq`); solid barriers block entry.
    let mut frontier: Vec<usize> = exterior
        .iter()
        .enumerate()
        .filter_map(|(i, &v)| v.then_some(i))
        .collect();
    for _ in 0..2 {
        let mut next = Vec::new();
        for idx in frontier {
            let x = idx % w;
            let y = idx / w;
            let neighbors = [
                if x > 0 { Some(idx - 1) } else { None },
                if x + 1 < w { Some(idx + 1) } else { None },
                if y > 0 { Some(idx - w) } else { None },
                if y + 1 < h { Some(idx + w) } else { None },
            ];
            for ni in neighbors.into_iter().flatten() {
                if !exterior[ni] && a_mins[ni] < t_opaq {
                    exterior[ni] = true;
                    next.push(ni);
                }
            }
        }
        if next.is_empty() {
            break;
        }
        frontier = next;
    }

    exterior
}

/// Smooth linear-RGB GEGL Color-to-Alpha background removal (0 MB model).
///
/// Uses linear-RGB `min_legal_alpha` and a continuous ramp
/// `alpha = clamp((a_min - t_trans) / (t_opaq - t_trans), 0, 1)` where
/// `t_trans = tolerance / 100` (`0.0..=0.9`) and `t_opaq = max(t_trans + 0.01, 1.0 - softness / 100)`.
/// `bg_mode`: `0` = auto (pure white only when border median is neutral `>= 248`, else border),
/// `1` = pure white `(255, 255, 255)`, `2` = border.
/// When `protect_interior_whites` is true, runs a border-connected flood fill so enclosed
/// whites (flag stripes, eyes, teeth, shirts) remain opaque while connected backdrops and
/// 2-px anti-aliased edges are smoothly unmixed.
#[must_use]
#[allow(
    clippy::too_many_arguments,
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss
)]
pub fn soft_alpha_remove_bg_v2(
    rgba: &[u8],
    w: usize,
    h: usize,
    tolerance: f32,
    softness: f32,
    bg_mode: u8,
    protect_interior_whites: bool,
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

    let lin_lut = build_srgb_to_linear_lut();
    let (_, border_rgb) = estimate_border_bg(rgba, w, h, &lin_lut);
    let bg_srgb = match bg_mode {
        1 => [1.0, 1.0, 1.0],
        2 => border_rgb,
        _ if is_near_pure_white(border_rgb) => [1.0, 1.0, 1.0],
        _ => border_rgb,
    };
    let bg_lin = [
        srgb_to_linear(bg_srgb[0]),
        srgb_to_linear(bg_srgb[1]),
        srgb_to_linear(bg_srgb[2]),
    ];
    let chroma = detect_chroma_key(bg_srgb);
    let inv255 = 1.0 / 255.0;
    let t_trans = if tolerance.is_finite() {
        (tolerance / 100.0).clamp(0.0, 0.90)
    } else {
        0.04
    };
    let t_opaq = if softness.is_finite() {
        (1.0 - (softness / 100.0).clamp(0.0, 0.90))
            .max(t_trans + 0.01)
            .min(1.0)
    } else {
        0.92f32.max(t_trans + 0.01).min(1.0)
    };
    let inv_span = 1.0 / (t_opaq - t_trans);
    let despill = if despill_strength.is_finite() {
        despill_strength.clamp(0.0, 1.0)
    } else {
        0.5
    };

    let a_mins: Vec<f32> = (0..npx)
        .map(|i| min_legal_alpha(pixel_lin(rgba, i * 4, &lin_lut), bg_lin))
        .collect();
    let exterior = if protect_interior_whites {
        let flood_thresh = (t_trans + 0.18).clamp(0.18, 0.40);
        Some(build_exterior_alpha_mask(
            &a_mins,
            w,
            h,
            flood_thresh,
            t_opaq,
        ))
    } else {
        None
    };

    let mut out = vec![0u8; expected];
    for (i, &a_min) in a_mins.iter().enumerate() {
        let off = i * 4;
        if exterior.as_deref().is_some_and(|ext| !ext[i]) {
            out[off..off + 4].copy_from_slice(&rgba[off..off + 4]);
            continue;
        }
        let orig_a = f32::from(rgba[off + 3]) * inv255;
        if orig_a <= 0.001 || a_min <= t_trans {
            continue;
        }
        if a_min >= t_opaq {
            out[off..off + 4].copy_from_slice(&rgba[off..off + 4]);
            continue;
        }
        let alpha = ((a_min - t_trans) * inv_span).clamp(0.0, 1.0);
        let out_a = alpha.min(orig_a);
        if out_a <= 0.002 {
            continue;
        }
        let orig_lin = pixel_lin(rgba, off, &lin_lut);
        let fg_lin = unmix_and_despill(orig_lin, bg_lin, out_a, chroma, despill);
        write_linear_rgb(&mut out, off, fg_lin);
        out[off + 3] = (out_a * 255.0).round().clamp(0.0, 255.0) as u8;
    }

    out
}

/// Legacy v1 wrapper preserving exact 6-argument ABI for `soft_alpha_remove_bg`.
#[must_use]
pub fn soft_alpha_remove_bg(
    rgba: &[u8],
    w: usize,
    h: usize,
    tolerance: f32,
    softness: f32,
    bg_mode: u8,
) -> Vec<u8> {
    soft_alpha_remove_bg_v2(rgba, w, h, tolerance, softness, bg_mode, false, 0.5)
}

#[allow(clippy::cast_precision_loss)]
fn compute_photo_features(rgba: &[u8], w: usize, h: usize, step: usize) -> (f32, bool) {
    let mut white_count = 0usize;
    let mut sample_count = 0usize;
    let mut edge_count = 0usize;
    let mut mid_grad_count = 0usize;
    let mut total_pairs = 0usize;
    let mut non_white_pairs = 0usize;
    // 12-bit quantized RGB color occupancy bitset (4 bits per channel, 4096 buckets).
    let mut palette = [0u64; 64];

    let is_white_rgb = |red: u8, green: u8, blue: u8| -> bool {
        if red >= 235 && green >= 235 && blue >= 235 {
            red.max(green).max(blue) - red.min(green).min(blue) <= 16
        } else {
            false
        }
    };

    for y in (0..h).step_by(step) {
        for x in (0..w).step_by(step) {
            let off = (y * w + x) * 4;
            let red = rgba[off];
            let green = rgba[off + 1];
            let blue = rgba[off + 2];
            sample_count += 1;
            let cur_white = is_white_rgb(red, green, blue);
            if cur_white {
                white_count += 1;
            }
            let bucket = (usize::from(red >> 4) << 8)
                | (usize::from(green >> 4) << 4)
                | usize::from(blue >> 4);
            palette[bucket >> 6] |= 1u64 << (bucket & 63);

            for (nx, ny) in [(x + step, y), (x, y + step)] {
                if nx >= w || ny >= h {
                    continue;
                }
                let noff = (ny * w + nx) * 4;
                let nr = rgba[noff];
                let ng = rgba[noff + 1];
                let nb = rgba[noff + 2];
                let grad = red
                    .abs_diff(nr)
                    .max(green.abs_diff(ng))
                    .max(blue.abs_diff(nb));
                total_pairs += 1;
                if grad >= 18 {
                    edge_count += 1;
                }
                if !cur_white || !is_white_rgb(nr, ng, nb) {
                    non_white_pairs += 1;
                    if (4..30).contains(&grad) {
                        mid_grad_count += 1;
                    }
                }
            }
        }
    }

    let unique_colors: usize = palette.iter().map(|word| word.count_ones() as usize).sum();
    let edge_density = if total_pairs > 0 {
        edge_count as f32 / total_pairs as f32
    } else {
        0.0
    };
    let non_white_mid_grad_frac = if non_white_pairs > 0 {
        mid_grad_count as f32 / non_white_pairs as f32
    } else {
        0.0
    };
    let is_photographic = (edge_density >= 0.08 && unique_colors >= 24)
        || (non_white_mid_grad_frac >= 0.28 && unique_colors >= 32)
        || (unique_colors >= 64 && non_white_mid_grad_frac >= 0.18)
        || (edge_density >= 0.10 && non_white_mid_grad_frac >= 0.25);
    let white_fraction = if sample_count > 0 {
        white_count as f32 / sample_count as f32
    } else {
        0.0
    };

    (white_fraction, is_photographic)
}

/// Fast 0-MB backdrop analyzer for Auto mode routing.
///
/// Returns `[mode, white_fraction, border_mad, bg_r, bg_g, bg_b]` where:
/// - `mode = 0.0`: `soft-alpha` (white/light graphic, watercolor, signature, logo)
/// - `mode = 1.0`: `classic` (uniform solid studio or green/blue chroma screen)
/// - `mode = 2.0`: `ai` (busy natural photo — people, hair, pets, outdoor scenes)
#[must_use]
#[allow(clippy::cast_precision_loss)]
pub fn analyze_backdrop(rgba: &[u8], w: usize, h: usize) -> Vec<f32> {
    let Some(npx) = w.checked_mul(h) else {
        return vec![2.0, 0.0, 99.0, 1.0, 1.0, 1.0];
    };
    let Some(expected) = npx.checked_mul(4) else {
        return vec![2.0, 0.0, 99.0, 1.0, 1.0, 1.0];
    };
    if w == 0 || h == 0 || rgba.len() != expected {
        return vec![2.0, 0.0, 99.0, 1.0, 1.0, 1.0];
    }

    let lin_lut = build_srgb_to_linear_lut();
    let (bg_lab, bg_rgb) = estimate_border_bg(rgba, w, h, &lin_lut);
    let ring = (w.min(h) / 32).clamp(1, 4);
    let mut border_des = Vec::new();
    let mut border_white = 0usize;
    let mut border_total = 0usize;
    let step = (w.max(h) / 160).max(1);

    for y in 0..h {
        let on_y = y < ring || y + ring >= h;
        for x in 0..w {
            if !on_y && x >= ring && x + ring < w {
                continue;
            }
            let off = (y * w + x) * 4;
            let red = rgba[off];
            let green = rgba[off + 1];
            let blue = rgba[off + 2];
            let lab = rgb_to_lab(red, green, blue, &lin_lut);
            border_des.push(delta_e76(lab, bg_lab));
            border_total += 1;
            if red >= 232 && green >= 232 && blue >= 232 {
                let spread = red.max(green).max(blue) - red.min(green).min(blue);
                if spread <= 18 {
                    border_white += 1;
                }
            }
        }
    }

    let border_mad = median_f32(&mut border_des);
    let (white_fraction, is_photographic) = compute_photo_features(rgba, w, h, step);
    let border_white_frac = if border_total > 0 {
        border_white as f32 / border_total as f32
    } else {
        0.0
    };
    let chroma = detect_chroma_key(bg_rgb);
    let is_chroma = !matches!(chroma, ChromaKey::None);
    let is_white_backdrop = (white_fraction >= 0.14 && border_white_frac >= 0.12)
        || (border_mad <= 4.5 && bg_lab.l >= 88.0);
    let mode = if is_chroma && border_mad <= 10.0 {
        1.0
    } else if is_white_backdrop {
        if is_photographic {
            2.0
        } else {
            0.0
        }
    } else if border_mad <= 6.5 {
        if is_photographic && bg_lab.l >= 80.0 {
            2.0
        } else {
            1.0
        }
    } else {
        2.0
    };

    vec![
        mode,
        white_fraction,
        border_mad,
        bg_rgb[0],
        bg_rgb[1],
        bg_rgb[2],
    ]
}
