/// CLAHE — Contrast Limited Adaptive Histogram Equalization.
///
/// Optimizations:
/// - Single luminance extraction pass (BT.709 fixed-point: `54R+183G+19B >> 8`)
/// - Per-tile histogram build with clip & redistribute
/// - CDF stored as u8 LUT (no `f32` during LUT lookup)
/// - Bilinear interpolation between tile CDFs using precomputed reciprocals
/// - `f32` luminance-ratio RGB rescale (avoids dark-tone integer truncation banding)
#[inline]
#[allow(clippy::cast_possible_truncation)]
fn rgb_to_lum(r: u8, g: u8, b: u8) -> u8 {
    // BT.709 weights (0.2126, 0.7152, 0.0722) scaled to sum to 256.
    // Max: (255*54 + 255*183 + 255*19) >> 8 == 255.
    ((u32::from(r) * 54 + u32::from(g) * 183 + u32::from(b) * 19) >> 8) as u8
}

#[allow(
    clippy::cast_precision_loss,
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss
)]
fn build_tile_cdfs(
    lum: &[u8],
    w: usize,
    h: usize,
    grid: usize,
    tile_w: usize,
    tile_h: usize,
    clip_limit: f32,
) -> Vec<[u8; 256]> {
    let mut cdf_lut: Vec<[u8; 256]> = vec![[0u8; 256]; grid * grid];

    for ty in 0..grid {
        for tx in 0..grid {
            let x0 = tx * tile_w;
            let y0 = ty * tile_h;
            let x1 = (x0 + tile_w).min(w);
            let y1 = (y0 + tile_h).min(h);

            let mut hist = [0u32; 256];
            let mut count = 0u32;

            for y in y0..y1 {
                let row_off = y * w;
                for x in x0..x1 {
                    hist[lum[row_off + x] as usize] += 1;
                    count += 1;
                }
            }

            let tile_idx = ty * grid + tx;
            if count <= 1 {
                for (i, entry) in cdf_lut[tile_idx].iter_mut().enumerate() {
                    *entry = i as u8;
                }
                continue;
            }

            let clip = (clip_limit * count as f32 / 256.0).max(1.0) as u32;
            let mut excess = 0u32;
            for bin in &mut hist {
                if *bin > clip {
                    excess += *bin - clip;
                    *bin = clip;
                }
            }
            let per_bin = excess / 256;
            let remainder = (excess % 256) as usize;
            for (i, bin) in hist.iter_mut().enumerate() {
                *bin += per_bin;
                if i < remainder {
                    *bin += 1;
                }
            }

            let inv_count = 255.0 / count as f32;
            let mut cumulative = 0u32;
            for (i, &h_val) in hist.iter().enumerate() {
                cumulative += h_val;
                cdf_lut[tile_idx][i] =
                    (cumulative as f32 * inv_count).round().clamp(0.0, 255.0) as u8;
            }
        }
    }

    cdf_lut
}

#[allow(
    clippy::cast_precision_loss,
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss
)]
pub fn apply_clahe(rgba: &mut [u8], w: usize, h: usize, clip_limit: f32, grid_size: usize) {
    if w == 0 || h == 0 || !clip_limit.is_finite() || clip_limit <= 0.0 {
        return;
    }
    let Some(expected) = w.checked_mul(h).and_then(|n| n.checked_mul(4)) else {
        return;
    };
    if rgba.len() != expected {
        return;
    }

    let grid = grid_size.max(2);
    let tile_w = w.div_ceil(grid);
    let tile_h = h.div_ceil(grid);
    let npx = w * h;

    let mut lum = vec![0u8; npx];
    for (i, dst) in lum.iter_mut().enumerate() {
        let off = i * 4;
        *dst = rgb_to_lum(rgba[off], rgba[off + 1], rgba[off + 2]);
    }

    let cdf_lut = build_tile_cdfs(&lum, w, h, grid, tile_w, tile_h, clip_limit);

    let inv_tile_w = 1.0 / tile_w as f32;
    let inv_tile_h = 1.0 / tile_h as f32;

    for y in 0..h {
        let fy = (y as f32 + 0.5) * inv_tile_h - 0.5;
        let ty0 = fy.floor().max(0.0) as usize;
        let ty1 = (ty0 + 1).min(grid - 1);
        let weight_y = (fy - ty0 as f32).clamp(0.0, 1.0);
        let one_minus_y = 1.0 - weight_y;

        let row0 = ty0 * grid;
        let row1 = ty1 * grid;

        for x in 0..w {
            let fx = (x as f32 + 0.5) * inv_tile_w - 0.5;
            let tx0 = fx.floor().max(0.0) as usize;
            let tx1 = (tx0 + 1).min(grid - 1);
            let weight_x = (fx - tx0 as f32).clamp(0.0, 1.0);
            let one_minus_x = 1.0 - weight_x;

            let idx = y * w + x;
            let l = lum[idx] as usize;

            let c00 = f32::from(cdf_lut[row0 + tx0][l]);
            let c10 = f32::from(cdf_lut[row0 + tx1][l]);
            let c01 = f32::from(cdf_lut[row1 + tx0][l]);
            let c11 = f32::from(cdf_lut[row1 + tx1][l]);

            let new_lum = (c00 * one_minus_x + c10 * weight_x) * one_minus_y
                + (c01 * one_minus_x + c11 * weight_x) * weight_y;

            let off = idx * 4;
            let old_lum = lum[idx];
            if old_lum > 0 {
                let scale = new_lum / f32::from(old_lum);
                rgba[off] = (f32::from(rgba[off]) * scale).round().clamp(0.0, 255.0) as u8;
                rgba[off + 1] = (f32::from(rgba[off + 1]) * scale).round().clamp(0.0, 255.0) as u8;
                rgba[off + 2] = (f32::from(rgba[off + 2]) * scale).round().clamp(0.0, 255.0) as u8;
            } else if new_lum > 0.0 {
                let val = new_lum.round().clamp(0.0, 255.0) as u8;
                rgba[off] = val;
                rgba[off + 1] = val;
                rgba[off + 2] = val;
            }
        }
    }
}
