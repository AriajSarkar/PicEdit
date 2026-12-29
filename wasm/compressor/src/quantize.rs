/// Color Quantization
///
/// Algorithm (libimagequant-inspired):
/// 1. Build a weighted histogram — collapse identical/near-identical pixels
///    into HistItems with perceptual weight (count * luminance_importance)
/// 2. Median-cut with variance-aware split criterion:
///    - Choose the bucket with the highest total weighted squared error (not just largest count)
///    - Sort by highest-variance channel (not just longest range)
///    - Split at weighted median for balanced perceptual coverage
/// 3. K-means palette refinement — iterate assignments + centroid recompute
///    until convergence (max 8 iterations or Δ < 0.5 per color)
/// 4. Transparency-aware remap:
///    - Fully transparent pixels map to a dedicated transparent palette slot
///    - Semi-transparent pixels blend alpha into the perceptual distance
/// 5. Floyd-Steinberg dithering with edge-sensitive strength (less on hard edges)
/// 6. Output: RGBA with quantized colors (palette applied in-place)

// ─── Perceptual helpers ────────────────────────────────────────────────────

/// Fast perceptual luminance weight: 0.2126R + 0.7152G + 0.0722B (BT.709)
#[inline(always)]
fn luminance(r: u8, g: u8, b: u8) -> f32 {
    r as f32 * 0.2126 + g as f32 * 0.7152 + b as f32 * 0.0722
}

/// Perceptual squared distance with alpha blending.
/// Weights: R=2, G=4, B=3 (matches human eye sensitivity), alpha=2.
#[inline(always)]
fn perceptual_dist_sq(r0: u8, g0: u8, b0: u8, a0: u8, r1: u8, g1: u8, b1: u8, a1: u8) -> u32 {
    let alpha_factor = (a0.min(a1) as u32 + 1) * 257 / 256; // ~1.0 for opaque
    let dr = r0 as i32 - r1 as i32;
    let dg = g0 as i32 - g1 as i32;
    let db = b0 as i32 - b1 as i32;
    let da = a0 as i32 - a1 as i32;
    let rgb_dist = ((2 * dr * dr + 4 * dg * dg + 3 * db * db) as u32) * alpha_factor / 256;
    rgb_dist + (2 * da * da) as u32
}

// ─── Histogram ────────────────────────────────────────────────────────────

/// Collapsed histogram entry: one unique (r,g,b,a) → count + perceptual weight
#[derive(Clone, Copy)]
struct HistItem {
    r: u8,
    g: u8,
    b: u8,
    a: u8,
    /// Number of original pixels with these exact RGBA values
    count: u32,
    /// perceptual weight = count * (1 + luminance_importance) for visibility
    weight: f32,
}

/// Build a weighted histogram from RGBA pixel data.
/// Maps (r,g,b,a) → HistItem. Collapses identical pixels to reduce median-cut work.
fn build_histogram(rgba: &[u8], npx: usize) -> Vec<HistItem> {
    // Use a flat hash map approximation: 4-byte key → index in items vec
    // We bin to u32 key = r|g<<8|b<<16|a<<24 for O(1) average lookup
    let mut map: std::collections::HashMap<u32, usize> = std::collections::HashMap::new();
    let mut items: Vec<HistItem> = Vec::new();

    for i in 0..npx {
        let off = i * 4;
        let r = rgba[off];
        let g = rgba[off + 1];
        let b = rgba[off + 2];
        let a = rgba[off + 3];
        let key = (r as u32) | ((g as u32) << 8) | ((b as u32) << 16) | ((a as u32) << 24);

        if let Some(&idx) = map.get(&key) {
            items[idx].count += 1;
            // Accumulate the same perceptual weight formula used on first insertion,
            // NOT a flat 1.0 — otherwise bright/opaque colors get underweighted as
            // their count rises and the median-cut variance model becomes inaccurate.
            let lum = luminance(r, g, b);
            let alpha_vis = a as f32 / 255.0;
            items[idx].weight += alpha_vis * (1.0 + lum / 512.0);
        } else {
            let lum = luminance(r, g, b);
            // Perceptual weight: brighter, more saturated colors get slightly more weight
            // Alpha-near-zero pixels get very low weight (invisible to viewer)
            let alpha_vis = a as f32 / 255.0;
            let weight = alpha_vis * (1.0 + lum / 512.0);
            let idx = items.len();
            items.push(HistItem { r, g, b, a, count: 1, weight });
            map.insert(key, idx);
        }
    }

    items
}

// ─── Median-Cut buckets ───────────────────────────────────────────────────

struct Bucket {
    /// Indices into the shared items slice (lo..hi after sort)
    lo: usize,
    hi: usize,
    /// Cached total weighted squared error (drives which bucket to split next)
    total_error: f64,
    /// Cached weighted-average centroid
    avg_r: f32,
    avg_g: f32,
    avg_b: f32,
    avg_a: f32,
}

impl Bucket {
    fn new(items: &[HistItem], lo: usize, hi: usize) -> Self {
        let (avg_r, avg_g, avg_b, avg_a, total_error) = Self::stats(items, lo, hi);
        Bucket { lo, hi, total_error, avg_r, avg_g, avg_b, avg_a }
    }

    fn stats(items: &[HistItem], lo: usize, hi: usize) -> (f32, f32, f32, f32, f64) {
        let mut sw = 0.0f64;
        let mut sr = 0.0f64;
        let mut sg = 0.0f64;
        let mut sb = 0.0f64;
        let mut sa = 0.0f64;
        for item in &items[lo..hi] {
            let w = item.weight as f64;
            sw += w;
            sr += item.r as f64 * w;
            sg += item.g as f64 * w;
            sb += item.b as f64 * w;
            sa += item.a as f64 * w;
        }
        let inv_sw = if sw > 0.0 { 1.0 / sw } else { 0.0 };
        let avg_r = (sr * inv_sw) as f32;
        let avg_g = (sg * inv_sw) as f32;
        let avg_b = (sb * inv_sw) as f32;
        let avg_a = (sa * inv_sw) as f32;

        // Weighted squared error: sum_i weight_i * perceptual_dist(i, avg)
        let mut err = 0.0f64;
        for item in &items[lo..hi] {
            let w = item.weight as f64;
            let dr = item.r as f64 - avg_r as f64;
            let dg = item.g as f64 - avg_g as f64;
            let db = item.b as f64 - avg_b as f64;
            let da = item.a as f64 - avg_a as f64;
            err += w * (2.0 * dr * dr + 4.0 * dg * dg + 3.0 * db * db + 2.0 * da * da);
        }
        (avg_r, avg_g, avg_b, avg_a, err)
    }

    fn len(&self) -> usize {
        self.hi - self.lo
    }
}

/// Sort items in `lo..hi` by highest-variance channel, then split at weighted median.
/// Returns the split index `mid` such that `lo..mid` and `mid..hi`.
fn split_bucket(items: &mut [HistItem], lo: usize, hi: usize) -> usize {
    if hi - lo <= 1 {
        return lo + 1;
    }

    // Find the channel with highest weighted variance
    let mut sr = 0.0f64; let mut sg = 0.0f64; let mut sb = 0.0f64; let mut sa = 0.0f64;
    let mut sr2 = 0.0f64; let mut sg2 = 0.0f64; let mut sb2 = 0.0f64; let mut sa2 = 0.0f64;
    let mut sw = 0.0f64;
    for item in &items[lo..hi] {
        let w = item.weight as f64;
        sw += w;
        sr += item.r as f64 * w; sg += item.g as f64 * w;
        sb += item.b as f64 * w; sa += item.a as f64 * w;
        sr2 += item.r as f64 * item.r as f64 * w;
        sg2 += item.g as f64 * item.g as f64 * w;
        sb2 += item.b as f64 * item.b as f64 * w;
        sa2 += item.a as f64 * item.a as f64 * w;
    }
    let inv = if sw > 0.0 { 1.0 / sw } else { 0.0 };
    // Var = E[x²] - E[x]²
    let var_r = sr2 * inv - (sr * inv) * (sr * inv);
    let var_g = sg2 * inv - (sg * inv) * (sg * inv);
    let var_b = sb2 * inv - (sb * inv) * (sb * inv);
    // Weight G×2 (most perceptually important), apply alpha variance only if significant
    let var_a_adj = if (sa * inv) < 240.0 { sa2 * inv - (sa * inv) * (sa * inv) } else { 0.0 };

    let scores = [var_r * 2.0, var_g * 4.0, var_b * 3.0, var_a_adj * 2.0];
    let axis = scores.iter().enumerate().max_by(|a, b| a.1.partial_cmp(b.1).unwrap()).map(|(i, _)| i).unwrap_or(1);

    // Sort by chosen axis
    items[lo..hi].sort_unstable_by(|a, b| {
        let va = match axis { 0 => a.r as u32, 1 => a.g as u32, 2 => a.b as u32, _ => a.a as u32 };
        let vb = match axis { 0 => b.r as u32, 1 => b.g as u32, 2 => b.b as u32, _ => b.a as u32 };
        va.cmp(&vb)
    });

    // Weighted median split: walk from lo until accumulated weight >= total/2
    let half_w = sw * 0.5;
    let mut acc = 0.0f64;
    let mut mid = lo + 1;
    for i in lo..hi - 1 {
        acc += items[i].weight as f64;
        mid = i + 1;
        if acc >= half_w {
            break;
        }
    }
    mid
}

// ─── K-means refinement ───────────────────────────────────────────────────

/// One K-means iteration: reassign each histogram entry to nearest palette color,
/// then recompute weighted centroids. Returns mean palette shift (convergence signal).
fn kmeans_iteration(
    items: &[HistItem],
    palette: &mut [(u8, u8, u8, u8)],
    assignments: &mut Vec<usize>,
) -> f32 {
    let k = palette.len();
    let n = items.len();
    if n == 0 || k == 0 {
        return 0.0;
    }

    // Accumulate weighted sums per cluster
    let mut sum_r = vec![0.0f64; k];
    let mut sum_g = vec![0.0f64; k];
    let mut sum_b = vec![0.0f64; k];
    let mut sum_a = vec![0.0f64; k];
    let mut sum_w = vec![0.0f64; k];

    for (i, item) in items.iter().enumerate() {
        // Find nearest palette entry
        let mut best = assignments[i];
        let mut best_d = u32::MAX;
        for (j, &(pr, pg, pb, pa)) in palette.iter().enumerate() {
            let d = perceptual_dist_sq(item.r, item.g, item.b, item.a, pr, pg, pb, pa);
            if d < best_d {
                best_d = d;
                best = j;
            }
        }
        assignments[i] = best;
        let w = item.weight as f64;
        sum_r[best] += item.r as f64 * w;
        sum_g[best] += item.g as f64 * w;
        sum_b[best] += item.b as f64 * w;
        sum_a[best] += item.a as f64 * w;
        sum_w[best] += w;
    }

    // Update palette and measure shift
    let mut total_shift = 0.0f32;
    for j in 0..k {
        if sum_w[j] > 0.0 {
            let inv = 1.0 / sum_w[j];
            let nr = (sum_r[j] * inv).clamp(0.0, 255.0) as u8;
            let ng = (sum_g[j] * inv).clamp(0.0, 255.0) as u8;
            let nb = (sum_b[j] * inv).clamp(0.0, 255.0) as u8;
            let na = (sum_a[j] * inv).clamp(0.0, 255.0) as u8;
            let dr = palette[j].0 as f32 - nr as f32;
            let dg = palette[j].1 as f32 - ng as f32;
            let db = palette[j].2 as f32 - nb as f32;
            let da = palette[j].3 as f32 - na as f32;
            total_shift += (dr * dr + dg * dg + db * db + da * da).sqrt();
            palette[j] = (nr, ng, nb, na);
        }
    }
    total_shift / k as f32
}

// ─── Entry point ──────────────────────────────────────────────────────────

pub fn median_cut_quantize(rgba: &[u8], w: usize, h: usize, max_colors: usize) -> Vec<u8> {
    let npx = w * h;
    let max_colors = max_colors.clamp(2, 256);

    // ── Step 1: Build weighted histogram ──────────────────────────────────
    let mut items = build_histogram(rgba, npx);

    // If fewer unique colors than palette size, no quantization needed
    if items.len() <= max_colors {
        return rgba.to_vec();
    }

    // ── Step 2: Median-cut into max_colors buckets ─────────────────────────
    // We maintain a flat list of buckets, each referencing a contiguous slice
    // of `items` (which we sort in-place during splitting).
    let n_items = items.len();
    let root = Bucket::new(&items, 0, n_items);
    let mut buckets: Vec<Bucket> = vec![root];

    while buckets.len() < max_colors {
        // Find bucket with highest total weighted error to split next
        let Some(split_idx) = buckets.iter().enumerate()
            .filter(|(_, b)| b.len() > 1)
            .max_by(|(_, a), (_, b)| a.total_error.partial_cmp(&b.total_error).unwrap())
            .map(|(i, _)| i)
        else {
            break;
        };

        let (lo, hi) = (buckets[split_idx].lo, buckets[split_idx].hi);
        let mid = split_bucket(&mut items, lo, hi);

        buckets.swap_remove(split_idx);
        buckets.push(Bucket::new(&items, lo, mid));
        buckets.push(Bucket::new(&items, mid, hi));
    }

    // ── Step 3: Build initial palette from weighted centroids ──────────────
    let mut palette: Vec<(u8, u8, u8, u8)> = buckets
        .iter()
        .map(|b| {
            (
                b.avg_r.round().clamp(0.0, 255.0) as u8,
                b.avg_g.round().clamp(0.0, 255.0) as u8,
                b.avg_b.round().clamp(0.0, 255.0) as u8,
                b.avg_a.round().clamp(0.0, 255.0) as u8,
            )
        })
        .collect();

    // ── Step 4: K-means refinement (up to 8 iterations) ───────────────────
    let mut assignments = vec![0usize; items.len()];
    // Initialize assignments greedily
    for (i, item) in items.iter().enumerate() {
        let mut best = 0;
        let mut best_d = u32::MAX;
        for (j, &(pr, pg, pb, pa)) in palette.iter().enumerate() {
            let d = perceptual_dist_sq(item.r, item.g, item.b, item.a, pr, pg, pb, pa);
            if d < best_d {
                best_d = d;
                best = j;
            }
        }
        assignments[i] = best;
    }
    for _ in 0..8 {
        let shift = kmeans_iteration(&items, &mut palette, &mut assignments);
        if shift < 0.5 {
            break; // Converged
        }
    }

    // ── Step 5: Build a reverse lookup: HistItem index → palette entry ─────
    // (assignments array already holds this from K-means)

    // ── Step 6: Build pixel→palette mapping via histogram lookup ──────────
    // For each pixel, find its histogram entry, then look up the palette index.
    // For speed, rebuild a flat hash from pixel key → palette RGBA
    let mut color_map: std::collections::HashMap<u32, (u8, u8, u8, u8)> =
        std::collections::HashMap::with_capacity(items.len());
    for (i, item) in items.iter().enumerate() {
        let key = (item.r as u32)
            | ((item.g as u32) << 8)
            | ((item.b as u32) << 16)
            | ((item.a as u32) << 24);
        let pal = palette[assignments[i]];
        color_map.insert(key, pal);
    }

    // ── Step 7: Floyd-Steinberg dithering with edge sensitivity ───────────
    // Edge strength from local gradient — dither less on sharp edges.
    let mut result = rgba.to_vec();
    let mut errors_r = vec![0.0f32; npx];
    let mut errors_g = vec![0.0f32; npx];
    let mut errors_b = vec![0.0f32; npx];
    let mut errors_a = vec![0.0f32; npx];

    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            let off = i * 4;

            // Transparent pixels: set to transparent palette entry (skip dither)
            let orig_a = rgba[off + 3];
            if orig_a == 0 {
                result[off] = 0;
                result[off + 1] = 0;
                result[off + 2] = 0;
                result[off + 3] = 0;
                continue;
            }

            // Apply accumulated dither error
            let or = (result[off] as f32 + errors_r[i]).clamp(0.0, 255.0);
            let og = (result[off + 1] as f32 + errors_g[i]).clamp(0.0, 255.0);
            let ob = (result[off + 2] as f32 + errors_b[i]).clamp(0.0, 255.0);
            let oa = (result[off + 3] as f32 + errors_a[i]).clamp(0.0, 255.0);

            // Look up nearest palette color via optimized nearest search
            let (pr, pg, pb, pa) = nearest_palette_color(
                &palette,
                or as u8, og as u8, ob as u8, oa as u8,
            );

            result[off] = pr;
            result[off + 1] = pg;
            result[off + 2] = pb;
            result[off + 3] = pa;

            // Edge sensitivity: compute local gradient magnitude (cheap Sobel approx)
            // High gradient → reduce dither strength (preserve sharp edges)
            let edge_strength = if x > 0 && x + 1 < w {
                let left_lum = luminance(rgba[(i - 1) * 4], rgba[(i - 1) * 4 + 1], rgba[(i - 1) * 4 + 2]);
                let right_lum = luminance(rgba[(i + 1) * 4], rgba[(i + 1) * 4 + 1], rgba[(i + 1) * 4 + 2]);
                ((right_lum - left_lum).abs() / 255.0).clamp(0.0, 1.0)
            } else {
                0.0
            };
            // dither_strength approaches 0.0 on hard edges, 1.0 on flat regions
            let dither_strength = (1.0 - edge_strength * 2.0).clamp(0.0, 1.0);

            // Compute quantization error
            let er = (or - pr as f32) * dither_strength;
            let eg = (og - pg as f32) * dither_strength;
            let eb = (ob - pb as f32) * dither_strength;
            let ea = (oa - pa as f32) * dither_strength;

            // Floyd-Steinberg error diffusion
            // Right: 7/16, Down-left: 3/16, Down: 5/16, Down-right: 1/16
            if x + 1 < w {
                let ni = i + 1;
                errors_r[ni] += er * (7.0 / 16.0);
                errors_g[ni] += eg * (7.0 / 16.0);
                errors_b[ni] += eb * (7.0 / 16.0);
                errors_a[ni] += ea * (7.0 / 16.0);
            }
            if y + 1 < h {
                if x > 0 {
                    let ni = (y + 1) * w + x - 1;
                    errors_r[ni] += er * (3.0 / 16.0);
                    errors_g[ni] += eg * (3.0 / 16.0);
                    errors_b[ni] += eb * (3.0 / 16.0);
                    errors_a[ni] += ea * (3.0 / 16.0);
                }
                let ni = (y + 1) * w + x;
                errors_r[ni] += er * (5.0 / 16.0);
                errors_g[ni] += eg * (5.0 / 16.0);
                errors_b[ni] += eb * (5.0 / 16.0);
                errors_a[ni] += ea * (5.0 / 16.0);
                if x + 1 < w {
                    let ni = (y + 1) * w + x + 1;
                    errors_r[ni] += er * (1.0 / 16.0);
                    errors_g[ni] += eg * (1.0 / 16.0);
                    errors_b[ni] += eb * (1.0 / 16.0);
                    errors_a[ni] += ea * (1.0 / 16.0);
                }
            }
        }
    }

    result
}

/// Find nearest palette color using perceptual distance (early-exit when dist=0).
#[inline]
fn nearest_palette_color(palette: &[(u8, u8, u8, u8)], r: u8, g: u8, b: u8, a: u8) -> (u8, u8, u8, u8) {
    let mut best = palette[0];
    let mut best_dist = u32::MAX;

    for &(pr, pg, pb, pa) in palette {
        let d = perceptual_dist_sq(r, g, b, a, pr, pg, pb, pa);
        if d < best_dist {
            best_dist = d;
            best = (pr, pg, pb, pa);
            if d == 0 {
                break;
            }
        }
    }

    best
}

