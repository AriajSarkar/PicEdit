/// Separable Bilateral Filter — O(w*h*r) instead of O(w*h*r²).
///
/// Key insight from Paris & Durand: a bilateral filter can be approximated
/// by two 1D passes (horizontal then vertical) with range-weighted kernels.
/// This gives 2*r work per pixel instead of (2r+1)² — up to 10x faster for r=5.
///
/// Optimizations:
/// - Precomputed spatial weight LUT (no `exp()` in hot loop)
/// - Precomputed range weight LUT (256 entries, covers all u8 diffs)
/// - Two-pass separable: horizontal then vertical
/// - Process R,G,B together per neighbor (cache-friendly)
/// - Reciprocal multiply for normalization
#[allow(
    clippy::cast_precision_loss,
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss
)]
pub fn bilateral_separable(rgba: &mut [u8], w: usize, h: usize, radius: usize) {
    if w == 0 || h == 0 || radius == 0 {
        return;
    }
    let Some(expected) = w.checked_mul(h).and_then(|n| n.checked_mul(4)) else {
        return;
    };
    if rgba.len() != expected {
        return;
    }

    let r = radius.min(7); // Cap for WASM perf
    let sigma_s = r as f32;
    let sigma_r = 30.0f32;

    // Precompute spatial weights for 1D kernel: exp(-d²/(2σ²))
    let kernel_len = 2 * r + 1;
    let spatial_coeff = -0.5 / (sigma_s * sigma_s);
    let mut spatial_w = vec![0.0f32; kernel_len];
    for (i, w_out) in spatial_w.iter_mut().enumerate() {
        let d = i as f32 - r as f32;
        *w_out = (spatial_coeff * d * d).exp();
    }

    // Precompute range weights: exp(-diff²/(2σr²)) for diff in 0..256
    let range_coeff = -0.5 / (sigma_r * sigma_r);
    let mut range_w = [0.0f32; 256];
    for (d, w_out) in range_w.iter_mut().enumerate() {
        let df = d as f32;
        *w_out = (range_coeff * df * df).exp();
    }

    // --- Pass 1: Horizontal ---
    let mut tmp = rgba.to_vec();

    for y in 0..h {
        let row = y * w;
        for x in 0..w {
            let ci = (row + x) * 4;
            let cr = i32::from(rgba[ci]);
            let cg = i32::from(rgba[ci + 1]);
            let cb = i32::from(rgba[ci + 2]);

            let x0 = x.saturating_sub(r);
            let x1 = (x + r).min(w - 1);

            let mut sr = 0.0f32;
            let mut sg = 0.0f32;
            let mut sb = 0.0f32;
            let mut sw = 0.0f32;

            for sx in x0..=x1 {
                let ki = sx + r - x;
                let ni = (row + sx) * 4;
                let nr = i32::from(rgba[ni]);
                let ng = i32::from(rgba[ni + 1]);
                let nb = i32::from(rgba[ni + 2]);

                let diff = (cr - nr)
                    .unsigned_abs()
                    .max((cg - ng).unsigned_abs())
                    .max((cb - nb).unsigned_abs()) as usize;

                let wt = spatial_w[ki] * range_w[diff.min(255)];
                sr += f32::from(rgba[ni]) * wt;
                sg += f32::from(rgba[ni + 1]) * wt;
                sb += f32::from(rgba[ni + 2]) * wt;
                sw += wt;
            }

            if sw > 0.0 {
                let inv = 1.0 / sw;
                tmp[ci] = (sr * inv).round().clamp(0.0, 255.0) as u8;
                tmp[ci + 1] = (sg * inv).round().clamp(0.0, 255.0) as u8;
                tmp[ci + 2] = (sb * inv).round().clamp(0.0, 255.0) as u8;
            }
        }
    }

    // --- Pass 2: Vertical (read from tmp, write to rgba) ---
    for y in 0..h {
        let y0 = y.saturating_sub(r);
        let y1 = (y + r).min(h - 1);
        for x in 0..w {
            let ci = (y * w + x) * 4;
            let cr = i32::from(tmp[ci]);
            let cg = i32::from(tmp[ci + 1]);
            let cb = i32::from(tmp[ci + 2]);

            let mut sr = 0.0f32;
            let mut sg = 0.0f32;
            let mut sb = 0.0f32;
            let mut sw = 0.0f32;

            for sy in y0..=y1 {
                let ki = sy + r - y;
                let ni = (sy * w + x) * 4;
                let nr = i32::from(tmp[ni]);
                let ng = i32::from(tmp[ni + 1]);
                let nb = i32::from(tmp[ni + 2]);

                let diff = (cr - nr)
                    .unsigned_abs()
                    .max((cg - ng).unsigned_abs())
                    .max((cb - nb).unsigned_abs()) as usize;

                let wt = spatial_w[ki] * range_w[diff.min(255)];
                sr += f32::from(tmp[ni]) * wt;
                sg += f32::from(tmp[ni + 1]) * wt;
                sb += f32::from(tmp[ni + 2]) * wt;
                sw += wt;
            }

            if sw > 0.0 {
                let inv = 1.0 / sw;
                rgba[ci] = (sr * inv).round().clamp(0.0, 255.0) as u8;
                rgba[ci + 1] = (sg * inv).round().clamp(0.0, 255.0) as u8;
                rgba[ci + 2] = (sb * inv).round().clamp(0.0, 255.0) as u8;
            }
        }
    }
}
