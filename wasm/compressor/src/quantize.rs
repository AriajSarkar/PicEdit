//! Perceptual Oklab color quantization with weighted histogram, variance-aware median-cut,
//! Oklab K-means refinement, optional serpentine Floyd-Steinberg dithering, and
//! Zeng-style greedy co-occurrence palette reordering for DEFLATE compression.

use crate::color::{oklab_dist_sq, oklab_to_srgb_u8, srgb_to_oklab, Oklab};
use crate::FastMap;

/// Indexed palette image ready for PNG color type 3 encoding (`PLTE` + optional `tRNS`).
#[derive(Debug, Clone)]
pub struct QuantizedImage {
    pub palette: Vec<[u8; 4]>,
    pub indices: Vec<u8>,
    pub width: usize,
    pub height: usize,
    pub has_transparency: bool,
}

impl QuantizedImage {
    /// Expands the indexed image back into RGBA bytes.
    #[must_use]
    pub fn to_rgba(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(self.indices.len() * 4);
        for &idx in &self.indices {
            let px = self.palette[usize::from(idx)];
            out.extend_from_slice(&px);
        }
        out
    }

    /// Returns trimmed PNG `tRNS` alpha bytes (omits trailing `255`s), or `None` if fully opaque.
    #[must_use]
    pub fn trns_bytes(&self) -> Option<Vec<u8>> {
        let last = self.palette.iter().rposition(|px| px[3] < 255)?;
        Some(self.palette[..=last].iter().map(|px| px[3]).collect())
    }
}

#[derive(Clone, Copy)]
struct HistItem {
    rgba: [u8; 4],
    lab: Oklab,
    alpha: f32, // 0.0..=1.0
    weight: f32,
}

struct Bucket {
    lo: usize,
    hi: usize,
    total_error: f64,
    avg: [f64; 4], // L, a, b, alpha
}

impl Bucket {
    fn new(items: &[HistItem], lo: usize, hi: usize) -> Self {
        let mut sw = 0.0_f64;
        let mut sl = 0.0_f64;
        let mut sa = 0.0_f64;
        let mut sb = 0.0_f64;
        let mut sal = 0.0_f64;
        for item in &items[lo..hi] {
            let w = f64::from(item.weight);
            sw += w;
            sl += f64::from(item.lab.l) * w;
            sa += f64::from(item.lab.a) * w;
            sb += f64::from(item.lab.b) * w;
            sal += f64::from(item.alpha) * w;
        }
        let inv = if sw > 0.0 { 1.0 / sw } else { 0.0 };
        let avg = [sl * inv, sa * inv, sb * inv, sal * inv];
        let mut err = 0.0_f64;
        for item in &items[lo..hi] {
            let w = f64::from(item.weight);
            let dl = f64::from(item.lab.l) - avg[0];
            let da = f64::from(item.lab.a) - avg[1];
            let db = f64::from(item.lab.b) - avg[2];
            let dal = f64::from(item.alpha) - avg[3];
            err += w * (dl * dl + da * da + db * db + 0.5 * dal * dal);
        }
        Self {
            lo,
            hi,
            total_error: err,
            avg,
        }
    }

    fn len(&self) -> usize {
        self.hi - self.lo
    }
}

#[inline]
fn rgba_key(r: u8, g: u8, b: u8, a: u8) -> u32 {
    u32::from(r) | (u32::from(g) << 8) | (u32::from(b) << 16) | (u32::from(a) << 24)
}

#[inline]
fn oklab_alpha_dist_sq(p: Oklab, pa: f32, q: Oklab, qa: f32) -> f32 {
    let da = pa - qa;
    oklab_dist_sq(p, q) + 0.5 * da * da
}

#[inline]
fn item_channel(item: &HistItem, axis: usize) -> f32 {
    match axis {
        0 => item.lab.l,
        1 => item.lab.a,
        2 => item.lab.b,
        _ => item.alpha,
    }
}

fn build_histogram(rgba: &[u8], npx: usize, clear_transparent_rgb: bool) -> (Vec<HistItem>, bool) {
    let mut map: FastMap<u32, usize> = FastMap::default();
    let mut items: Vec<HistItem> = Vec::new();
    let mut has_zero_alpha = false;

    for i in 0..npx {
        let off = i * 4;
        let a = rgba[off + 3];
        if a == 0 && clear_transparent_rgb {
            has_zero_alpha = true;
            continue;
        }
        let r = rgba[off];
        let g = rgba[off + 1];
        let b = rgba[off + 2];
        let key = rgba_key(r, g, b, a);
        if let Some(&idx) = map.get(&key) {
            let item = &mut items[idx];
            let alpha_vis = item.alpha.max(0.05);
            item.weight += alpha_vis * (1.0 + item.lab.l * 0.5);
        } else {
            let lab = srgb_to_oklab(r, g, b);
            let alpha = f32::from(a) / 255.0;
            let weight = alpha.max(0.05) * (1.0 + lab.l * 0.5);
            let idx = items.len();
            items.push(HistItem {
                rgba: [r, g, b, a],
                lab,
                alpha,
                weight,
            });
            map.insert(key, idx);
        }
    }
    (items, has_zero_alpha)
}

fn split_bucket(items: &mut [HistItem], lo: usize, hi: usize) -> usize {
    if hi - lo <= 1 {
        return lo + 1;
    }
    let mut sum = [0.0_f64; 4];
    let mut sum2 = [0.0_f64; 4];
    let mut sw = 0.0_f64;
    for item in &items[lo..hi] {
        let w = f64::from(item.weight);
        sw += w;
        let vals = [
            f64::from(item.lab.l),
            f64::from(item.lab.a),
            f64::from(item.lab.b),
            f64::from(item.alpha),
        ];
        for c in 0..4 {
            sum[c] += vals[c] * w;
            sum2[c] += vals[c] * vals[c] * w;
        }
    }
    let inv = if sw > 0.0 { 1.0 / sw } else { 0.0 };
    let var = |c: usize| -> f64 {
        let mean = sum[c] * inv;
        (sum2[c] * inv - mean * mean).max(0.0)
    };
    let alpha_weight = if sum[3] * inv < 0.96 { 0.5 } else { 0.0 };
    let scores = [var(0), var(1), var(2), var(3) * alpha_weight];
    let axis = scores
        .iter()
        .enumerate()
        .max_by(|a, b| a.1.total_cmp(b.1))
        .map_or(0, |(i, _)| i);

    items[lo..hi].sort_unstable_by(|a, b| item_channel(a, axis).total_cmp(&item_channel(b, axis)));

    let half_w = sw * 0.5;
    let mut acc = 0.0_f64;
    let mut mid = lo + 1;
    for (offset, item) in items[lo..hi - 1].iter().enumerate() {
        acc += f64::from(item.weight);
        mid = lo + offset + 1;
        if acc >= half_w {
            break;
        }
    }
    mid
}

fn nearest_lab(pal_lab: &[(Oklab, f32)], lab: Oklab, alpha: f32) -> usize {
    let mut best = 0usize;
    let mut best_d = f32::INFINITY;
    for (j, &(pl, pa)) in pal_lab.iter().enumerate() {
        let d = oklab_alpha_dist_sq(lab, alpha, pl, pa);
        if d < best_d {
            best_d = d;
            best = j;
            if d == 0.0 {
                break;
            }
        }
    }
    best
}

fn kmeans_refine(items: &[HistItem], pal_lab: &mut [(Oklab, f32)]) {
    let k = pal_lab.len();
    if items.is_empty() || k <= 1 {
        return;
    }
    let mut sum_l = vec![0.0_f64; k];
    let mut sum_a = vec![0.0_f64; k];
    let mut sum_b = vec![0.0_f64; k];
    let mut sum_alpha = vec![0.0_f64; k];
    let mut sum_w = vec![0.0_f64; k];

    for _ in 0..8 {
        sum_l.fill(0.0);
        sum_a.fill(0.0);
        sum_b.fill(0.0);
        sum_alpha.fill(0.0);
        sum_w.fill(0.0);

        for item in items {
            let best = nearest_lab(pal_lab, item.lab, item.alpha);
            let w = f64::from(item.weight);
            sum_l[best] += f64::from(item.lab.l) * w;
            sum_a[best] += f64::from(item.lab.a) * w;
            sum_b[best] += f64::from(item.lab.b) * w;
            sum_alpha[best] += f64::from(item.alpha) * w;
            sum_w[best] += w;
        }

        let mut max_shift_sq = 0.0_f32;
        for j in 0..k {
            if sum_w[j] > 0.0 {
                let inv = 1.0 / sum_w[j];
                #[allow(clippy::cast_possible_truncation)]
                let new_lab = Oklab {
                    l: (sum_l[j] * inv) as f32,
                    a: (sum_a[j] * inv) as f32,
                    b: (sum_b[j] * inv) as f32,
                };
                #[allow(clippy::cast_possible_truncation)]
                let new_al = (sum_alpha[j] * inv).clamp(0.0, 1.0) as f32;
                let shift = oklab_alpha_dist_sq(pal_lab[j].0, pal_lab[j].1, new_lab, new_al);
                if shift > max_shift_sq {
                    max_shift_sq = shift;
                }
                pal_lab[j] = (new_lab, new_al);
            }
        }
        if max_shift_sq < 1e-6 {
            break;
        }
    }
}

/// Attempts an exact lossless indexed conversion (returns `None` if > `max_colors` unique colors).
#[must_use]
pub fn try_exact_indexed(
    rgba: &[u8],
    width: usize,
    height: usize,
    max_colors: usize,
    clear_transparent_rgb: bool,
) -> Option<QuantizedImage> {
    let npx = width.checked_mul(height)?;
    if npx == 0 || rgba.len() != npx.checked_mul(4)? {
        return None;
    }
    let cap = max_colors.min(256);
    let mut map: FastMap<u32, u8> = FastMap::default();
    let mut palette: Vec<[u8; 4]> = Vec::with_capacity(cap.min(64));
    let mut indices = Vec::with_capacity(npx);
    let mut has_transparency = false;

    for i in 0..npx {
        let off = i * 4;
        let a = rgba[off + 3];
        let (r, g, b) = if a == 0 && clear_transparent_rgb {
            (0, 0, 0)
        } else {
            (rgba[off], rgba[off + 1], rgba[off + 2])
        };
        if a < 255 {
            has_transparency = true;
        }
        let key = rgba_key(r, g, b, a);
        let idx = if let Some(&existing) = map.get(&key) {
            existing
        } else {
            if palette.len() >= cap {
                return None;
            }
            #[allow(clippy::cast_possible_truncation)]
            let next = palette.len() as u8;
            palette.push([r, g, b, a]);
            map.insert(key, next);
            next
        };
        indices.push(idx);
    }

    Some(QuantizedImage {
        palette,
        indices,
        width,
        height,
        has_transparency,
    })
}

/// Quantizes `rgba` into an indexed Oklab palette image (`2..=256` colors).
///
/// Uses a fast exact-palette path when the input already fits within `max_colors`,
/// otherwise runs weighted variance-aware median-cut + Oklab K-means + optional
/// serpentine edge-sensitive Floyd-Steinberg dithering.
#[must_use]
pub fn quantize_to_indexed(
    rgba: &[u8],
    width: usize,
    height: usize,
    max_colors: usize,
    dither_strength: f32,
) -> QuantizedImage {
    let empty = QuantizedImage {
        palette: Vec::new(),
        indices: Vec::new(),
        width: 0,
        height: 0,
        has_transparency: false,
    };
    let Some(npx) = width.checked_mul(height) else {
        return empty;
    };
    if npx == 0 || rgba.len() != npx.saturating_mul(4) {
        return empty;
    }

    let target_k = max_colors.clamp(2, 256);
    if let Some(exact) = try_exact_indexed(rgba, width, height, target_k, true) {
        return exact;
    }

    let (mut items, has_zero_alpha) = build_histogram(rgba, npx, true);
    let (palette, pal_lab) = build_palette(&mut items, target_k, has_zero_alpha);
    let transparent_idx = has_zero_alpha.then_some(0u8);
    let remap_offset = usize::from(has_zero_alpha);
    let remap_slice = &pal_lab[remap_offset..];
    let dither = dither_strength.clamp(0.0, 1.0);
    let mut indices = vec![0u8; npx];
    let has_transparency = palette.iter().any(|p| p[3] < 255);

    if dither <= 0.0 || remap_slice.is_empty() {
        remap_nearest(
            rgba,
            npx,
            remap_slice,
            remap_offset,
            transparent_idx,
            &mut indices,
        );
    } else {
        remap_serpentine_fs(
            rgba,
            width,
            height,
            &palette,
            remap_slice,
            remap_offset,
            transparent_idx,
            dither,
            &mut indices,
        );
    }

    QuantizedImage {
        palette,
        indices,
        width,
        height,
        has_transparency,
    }
}

fn build_palette(
    items: &mut [HistItem],
    target_k: usize,
    has_zero_alpha: bool,
) -> (Vec<[u8; 4]>, Vec<(Oklab, f32)>) {
    let opaque_budget = if has_zero_alpha {
        target_k - 1
    } else {
        target_k
    };
    let mut palette: Vec<[u8; 4]> = Vec::with_capacity(target_k);
    let mut pal_lab: Vec<(Oklab, f32)> = Vec::with_capacity(target_k);
    if has_zero_alpha {
        palette.push([0, 0, 0, 0]);
        pal_lab.push((srgb_to_oklab(0, 0, 0), 0.0));
    }

    if items.len() <= opaque_budget {
        for item in items.iter() {
            palette.push(item.rgba);
            pal_lab.push((item.lab, item.alpha));
        }
        return (palette, pal_lab);
    }

    let mut buckets = vec![Bucket::new(items, 0, items.len())];
    while buckets.len() < opaque_budget {
        let Some(split_idx) = buckets
            .iter()
            .enumerate()
            .filter(|(_, b)| b.len() > 1)
            .max_by(|(_, a), (_, b)| a.total_error.total_cmp(&b.total_error))
            .map(|(i, _)| i)
        else {
            break;
        };
        let (lo, hi) = (buckets[split_idx].lo, buckets[split_idx].hi);
        let mid = split_bucket(items, lo, hi);
        buckets.swap_remove(split_idx);
        buckets.push(Bucket::new(items, lo, mid));
        buckets.push(Bucket::new(items, mid, hi));
    }

    let mut work_lab: Vec<(Oklab, f32)> = buckets
        .iter()
        .map(|b| {
            #[allow(clippy::cast_possible_truncation)]
            (
                Oklab {
                    l: b.avg[0] as f32,
                    a: b.avg[1] as f32,
                    b: b.avg[2] as f32,
                },
                b.avg[3].clamp(0.0, 1.0) as f32,
            )
        })
        .collect();

    kmeans_refine(items, &mut work_lab);

    for (lab, alpha) in work_lab {
        let rgb = oklab_to_srgb_u8(lab);
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        let a_u8 = (alpha * 255.0).round().clamp(0.0, 255.0) as u8;
        let final_a = if has_zero_alpha && a_u8 == 0 { 1 } else { a_u8 };
        palette.push([rgb[0], rgb[1], rgb[2], final_a]);
        pal_lab.push((
            srgb_to_oklab(rgb[0], rgb[1], rgb[2]),
            f32::from(final_a) / 255.0,
        ));
    }
    (palette, pal_lab)
}

fn remap_nearest(
    rgba: &[u8],
    npx: usize,
    remap_slice: &[(Oklab, f32)],
    remap_offset: usize,
    transparent_idx: Option<u8>,
    indices: &mut [u8],
) {
    let mut lookup_cache: FastMap<u32, u8> = FastMap::default();
    for (i, idx_slot) in indices.iter_mut().enumerate().take(npx) {
        let off = i * 4;
        let a = rgba[off + 3];
        if a == 0 {
            if let Some(ti) = transparent_idx {
                *idx_slot = ti;
                continue;
            }
        }
        let r = rgba[off];
        let g = rgba[off + 1];
        let b = rgba[off + 2];
        let key = rgba_key(r, g, b, a);
        let mapped = if let Some(&cached) = lookup_cache.get(&key) {
            cached
        } else {
            let lab = srgb_to_oklab(r, g, b);
            let local = nearest_lab(remap_slice, lab, f32::from(a) / 255.0);
            #[allow(clippy::cast_possible_truncation)]
            let global = (local + remap_offset) as u8;
            lookup_cache.insert(key, global);
            global
        };
        *idx_slot = mapped;
    }
}

#[allow(clippy::too_many_arguments)]
fn remap_serpentine_fs(
    rgba: &[u8],
    width: usize,
    height: usize,
    palette: &[[u8; 4]],
    remap_slice: &[(Oklab, f32)],
    remap_offset: usize,
    transparent_idx: Option<u8>,
    dither: f32,
    indices: &mut [u8],
) {
    let mut lookup_cache: FastMap<u32, u8> = FastMap::default();
    let mut err_curr = vec![[0.0_f32; 4]; width + 2];
    let mut err_next = vec![[0.0_f32; 4]; width + 2];
    for y in 0..height {
        err_next.fill([0.0; 4]);
        let left_to_right = y % 2 == 0;
        for step in 0..width {
            let x = if left_to_right {
                step
            } else {
                width - 1 - step
            };
            let dir: isize = if left_to_right { 1 } else { -1 };
            let i = y * width + x;
            let off = i * 4;
            let a_orig = rgba[off + 3];
            if a_orig == 0 {
                if let Some(ti) = transparent_idx {
                    indices[i] = ti;
                    continue;
                }
            }
            let e = err_curr[x + 1];
            let or = (f32::from(rgba[off]) + e[0]).clamp(0.0, 255.0);
            let og = (f32::from(rgba[off + 1]) + e[1]).clamp(0.0, 255.0);
            let ob = (f32::from(rgba[off + 2]) + e[2]).clamp(0.0, 255.0);
            let oa = (f32::from(a_orig) + e[3]).clamp(0.0, 255.0);

            #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
            let (qr, qg, qb, qa) = (
                or.round() as u8,
                og.round() as u8,
                ob.round() as u8,
                oa.round() as u8,
            );
            let key = rgba_key(qr, qg, qb, qa);
            let global = if let Some(&cached) = lookup_cache.get(&key) {
                cached
            } else {
                let lab = srgb_to_oklab(qr, qg, qb);
                let local = nearest_lab(remap_slice, lab, f32::from(qa) / 255.0);
                #[allow(clippy::cast_possible_truncation)]
                let g_idx = (local + remap_offset) as u8;
                lookup_cache.insert(key, g_idx);
                g_idx
            };
            indices[i] = global;

            let pal_px = palette[usize::from(global)];
            let edge = if x > 0 && x + 1 < width {
                let l_lum = crate::color::bt709_luma_u8(
                    rgba[(i - 1) * 4],
                    rgba[(i - 1) * 4 + 1],
                    rgba[(i - 1) * 4 + 2],
                );
                let r_lum = crate::color::bt709_luma_u8(
                    rgba[(i + 1) * 4],
                    rgba[(i + 1) * 4 + 1],
                    rgba[(i + 1) * 4 + 2],
                );
                ((r_lum - l_lum).abs() / 255.0).clamp(0.0, 1.0)
            } else {
                0.0
            };
            let scale = dither * (1.0 - edge * 2.0).clamp(0.0, 1.0);
            let er = (or - f32::from(pal_px[0])) * scale;
            let eg = (og - f32::from(pal_px[1])) * scale;
            let eb = (ob - f32::from(pal_px[2])) * scale;
            let ea = (oa - f32::from(pal_px[3])) * scale;

            #[allow(clippy::cast_possible_wrap, clippy::cast_sign_loss)]
            let forward = ((x as isize + 1) + dir) as usize;
            #[allow(clippy::cast_possible_wrap, clippy::cast_sign_loss)]
            let back = ((x as isize + 1) - dir) as usize;
            add_err(&mut err_curr[forward], er, eg, eb, ea, 7.0 / 16.0);
            add_err(&mut err_next[back], er, eg, eb, ea, 3.0 / 16.0);
            add_err(&mut err_next[x + 1], er, eg, eb, ea, 5.0 / 16.0);
            add_err(&mut err_next[forward], er, eg, eb, ea, 1.0 / 16.0);
        }
        std::mem::swap(&mut err_curr, &mut err_next);
    }
}

#[inline]
fn add_err(dst: &mut [f32; 4], er: f32, eg: f32, eb: f32, ea: f32, w: f32) {
    dst[0] += er * w;
    dst[1] += eg * w;
    dst[2] += eb * w;
    dst[3] += ea * w;
}

/// Reorders palette by Oklab luminance (keeping non-opaque entries first to minimize `tRNS`).
pub fn reorder_palette_luminance(img: &mut QuantizedImage) {
    let k = img.palette.len();
    if k <= 2 {
        return;
    }
    let mut order: Vec<usize> = (0..k).collect();
    order.sort_by(|&a, &b| {
        let pa = img.palette[a];
        let pb = img.palette[b];
        let trans_a = pa[3] < 255;
        let trans_b = pb[3] < 255;
        trans_b
            .cmp(&trans_a)
            .then_with(|| pa[3].cmp(&pb[3]))
            .then_with(|| {
                let la = srgb_to_oklab(pa[0], pa[1], pa[2]).l;
                let lb = srgb_to_oklab(pb[0], pb[1], pb[2]).l;
                la.total_cmp(&lb)
            })
    });
    apply_palette_permutation(img, &order);
}

/// Reorders palette using Zeng-style greedy co-occurrence adjacency while keeping
/// non-opaque entries packed at the front (minimizes PNG `tRNS` length and improves
/// filtered-scanline DEFLATE compression).
pub fn reorder_palette_zeng(img: &mut QuantizedImage) {
    let pal_len = img.palette.len();
    if pal_len <= 2 || img.indices.is_empty() {
        return;
    }
    let mut trans: Vec<usize> = Vec::new();
    let mut opaque: Vec<usize> = Vec::new();
    for (i, px) in img.palette.iter().enumerate() {
        if px[3] < 255 {
            trans.push(i);
        } else {
            opaque.push(i);
        }
    }
    trans.sort_by_key(|&i| img.palette[i][3]);

    if opaque.len() > 2 {
        opaque = zeng_order_opaque(img, opaque, pal_len);
    }

    let mut order = Vec::with_capacity(pal_len);
    order.extend(trans);
    order.extend(opaque);
    apply_palette_permutation(img, &order);
}

fn zeng_order_opaque(img: &QuantizedImage, mut opaque: Vec<usize>, pal_len: usize) -> Vec<usize> {
    let mut weights = vec![0u32; pal_len * pal_len];
    let mut counts = vec![0u32; pal_len];
    let width = img.width;
    let height = img.height;
    for y in 0..height {
        let row = y * width;
        for x in 0..width {
            let cur = usize::from(img.indices[row + x]);
            counts[cur] += 1;
            if x + 1 < width {
                let right = usize::from(img.indices[row + x + 1]);
                if cur != right {
                    weights[cur * pal_len + right] += 1;
                    weights[right * pal_len + cur] += 1;
                }
            }
            if y + 1 < height {
                let down = usize::from(img.indices[row + width + x]);
                if cur != down {
                    weights[cur * pal_len + down] += 1;
                    weights[down * pal_len + cur] += 1;
                }
            }
        }
    }

    let mut best_pair = (opaque[0], opaque[1]);
    let mut best_w = 0u32;
    for (idx_a, &a_idx) in opaque.iter().enumerate() {
        for &b_idx in &opaque[idx_a + 1..] {
            let cw = weights[a_idx * pal_len + b_idx];
            if cw > best_w {
                best_w = cw;
                best_pair = (a_idx, b_idx);
            }
        }
    }
    if best_w == 0 {
        opaque.sort_by(|&a_idx, &b_idx| counts[b_idx].cmp(&counts[a_idx]));
        return opaque;
    }

    let mut used = vec![false; pal_len];
    let mut chain = std::collections::VecDeque::with_capacity(opaque.len());
    chain.push_back(best_pair.0);
    chain.push_back(best_pair.1);
    used[best_pair.0] = true;
    used[best_pair.1] = true;

    while chain.len() < opaque.len() {
        let left_end = chain.front().copied().unwrap_or(0);
        let right_end = chain.back().copied().unwrap_or(0);
        let mut best_cand = opaque[0];
        let mut best_score = 0u64;
        let mut push_left = false;
        let mut found = false;

        for &cand in &opaque {
            if used[cand] {
                continue;
            }
            let total: u64 = chain
                .iter()
                .map(|&member| u64::from(weights[cand * pal_len + member]))
                .sum();
            if !found || total > best_score {
                found = true;
                best_score = total;
                best_cand = cand;
                push_left =
                    weights[cand * pal_len + left_end] > weights[cand * pal_len + right_end];
            }
        }
        if !found {
            break;
        }
        used[best_cand] = true;
        if push_left {
            chain.push_front(best_cand);
        } else {
            chain.push_back(best_cand);
        }
    }
    chain.into_iter().collect()
}

fn apply_palette_permutation(img: &mut QuantizedImage, new_to_old: &[usize]) {
    let k = img.palette.len();
    debug_assert_eq!(new_to_old.len(), k);
    let mut old_to_new = vec![0u8; k];
    let mut new_palette = Vec::with_capacity(k);
    for (new_idx, &old_idx) in new_to_old.iter().enumerate() {
        #[allow(clippy::cast_possible_truncation)]
        {
            old_to_new[old_idx] = new_idx as u8;
        }
        new_palette.push(img.palette[old_idx]);
    }
    for px in &mut img.indices {
        *px = old_to_new[usize::from(*px)];
    }
    img.palette = new_palette;
}

/// Legacy compatible RGBA-returning quantization entry point.
#[must_use]
pub fn median_cut_quantize(rgba: &[u8], w: usize, h: usize, max_colors: usize) -> Vec<u8> {
    if rgba.len() != w.saturating_mul(h).saturating_mul(4) || w == 0 || h == 0 {
        return rgba.to_vec();
    }
    quantize_to_indexed(rgba, w, h, max_colors, 0.85).to_rgba()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zeng_and_luminance_reorder_preserve_exact_pixels() {
        let w = 16usize;
        let h = 16usize;
        let mut rgba = Vec::with_capacity(w * h * 4);
        let colors = [
            [255u8, 0, 0, 255],
            [0, 255, 0, 255],
            [0, 0, 255, 255],
            [255, 255, 0, 255],
            [12, 34, 56, 128],
            [0, 0, 0, 0],
        ];
        for y in 0..h {
            for x in 0..w {
                let c = colors[(x / 4 + y / 3) % colors.len()];
                rgba.extend_from_slice(&c);
            }
        }
        let mut q = quantize_to_indexed(&rgba, w, h, 16, 0.0);
        let before = q.to_rgba();
        assert_eq!(before, rgba);

        reorder_palette_zeng(&mut q);
        assert_eq!(q.to_rgba(), before);
        // Non-opaque entries must remain at the front to minimize tRNS.
        assert!(q.palette[0][3] < 255);
        assert!(q.palette[1][3] < 255);

        reorder_palette_luminance(&mut q);
        assert_eq!(q.to_rgba(), before);
    }

    #[test]
    fn quantize_reduces_colors_and_handles_transparent_pixels() {
        let w = 32usize;
        let h = 32usize;
        let mut rgba = Vec::with_capacity(w * h * 4);
        for y in 0..h {
            for x in 0..w {
                let a = if x < 4 { 0 } else { 255 };
                #[allow(clippy::cast_possible_truncation)]
                rgba.extend_from_slice(&[(x * 8) as u8, (y * 8) as u8, ((x + y) * 4) as u8, a]);
            }
        }
        let q = quantize_to_indexed(&rgba, w, h, 16, 0.6);
        assert!(q.palette.len() <= 16);
        assert!(q.has_transparency);
        assert_eq!(q.indices.len(), w * h);
        for i in 0..w * h {
            if rgba[i * 4 + 3] == 0 {
                assert_eq!(q.palette[usize::from(q.indices[i])][3], 0);
            }
        }
    }
}
