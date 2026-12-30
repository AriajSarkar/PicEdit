/// Fast RGB 3x3 Color Guided Filter (He et al. 2013; He & Sun 2015).
///
/// Subsamples guide RGB and input alpha by `s`, solves the regularized symmetric
/// 3x3 covariance system `(Sigma_k + eps * I) a_k = cov(I, p)` in `f64`, averages
/// `(a_r, a_g, a_b, b)` over the window, and applies the bilinearly upsampled
/// linear model onto the full-resolution RGB guidance image.
///
/// Uses separable `f64` running-sum box means instead of 13 full integral images,
/// cutting peak memory ~10x and eliminating subtraction cancellation on large images.
#[derive(Clone, Copy)]
struct BilinearTap {
    x0: usize,
    x1: usize,
    y0: usize,
    y1: usize,
    wx: f32,
    wy: f32,
}

#[allow(clippy::cast_precision_loss)]
fn downsample(data: &[f32], w: usize, h: usize, s: usize) -> (Vec<f32>, usize, usize) {
    let sw = w.div_ceil(s);
    let sh = h.div_ceil(s);
    let mut out = vec![0.0f32; sw * sh];

    for sy in 0..sh {
        let y0 = sy * s;
        let y1 = (y0 + s).min(h);
        for sx in 0..sw {
            let x0 = sx * s;
            let x1 = (x0 + s).min(w);
            let mut sum = 0.0f64;
            let count = ((y1 - y0) * (x1 - x0)) as f64;
            for y in y0..y1 {
                let row = y * w;
                for x in x0..x1 {
                    sum += f64::from(data[row + x]);
                }
            }
            #[allow(clippy::cast_possible_truncation)]
            {
                out[sy * sw + sx] = (sum / count) as f32;
            }
        }
    }

    (out, sw, sh)
}

/// Separable running-sum box mean computed in `f64` for numerical stability.
#[allow(clippy::cast_precision_loss, clippy::cast_possible_truncation)]
fn box_mean_into(src: &[f32], w: usize, h: usize, r: usize, temp: &mut [f64], dst: &mut [f32]) {
    if r == 0 {
        dst.copy_from_slice(src);
        return;
    }

    for y in 0..h {
        let row = y * w;
        let mut sum = 0.0f64;
        let mut count = 0usize;

        for x in 0..=r.min(w - 1) {
            sum += f64::from(src[row + x]);
            count += 1;
        }
        temp[row] = sum / count as f64;

        for x in 1..w {
            let add_x = x + r;
            if add_x < w {
                sum += f64::from(src[row + add_x]);
                count += 1;
            }
            if let Some(rem_x) = x.checked_sub(r + 1) {
                sum -= f64::from(src[row + rem_x]);
                count -= 1;
            }
            temp[row + x] = sum / count as f64;
        }
    }

    for x in 0..w {
        let mut sum = 0.0f64;
        let mut count = 0usize;

        for y in 0..=r.min(h - 1) {
            sum += temp[y * w + x];
            count += 1;
        }
        dst[x] = (sum / count as f64) as f32;

        for y in 1..h {
            let add_y = y + r;
            if add_y < h {
                sum += temp[add_y * w + x];
                count += 1;
            }
            if let Some(rem_y) = y.checked_sub(r + 1) {
                sum -= temp[rem_y * w + x];
                count -= 1;
            }
            dst[y * w + x] = (sum / count as f64) as f32;
        }
    }
}

#[inline]
fn bilinear_at(data: &[f32], sw: usize, tap: BilinearTap) -> f32 {
    let one_minus_x = 1.0 - tap.wx;
    let one_minus_y = 1.0 - tap.wy;
    let row0 = tap.y0 * sw;
    let row1 = tap.y1 * sw;
    let top = data[row0 + tap.x0] * one_minus_x + data[row0 + tap.x1] * tap.wx;
    let bot = data[row1 + tap.x0] * one_minus_x + data[row1 + tap.x1] * tap.wx;
    top * one_minus_y + bot * tap.wy
}

#[allow(
    clippy::too_many_arguments,
    clippy::cast_precision_loss,
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss
)]
fn compute_rgb_coefficients(
    guide_red: &[f32],
    guide_green: &[f32],
    guide_blue: &[f32],
    input: &[f32],
    w: usize,
    h: usize,
    r: usize,
    eps: f32,
) -> ([Vec<f32>; 4], Vec<f64>) {
    let npx = w * h;
    let mut temp = vec![0.0f64; npx];
    let mut prod = vec![0.0f32; npx];

    let mut mean_r = vec![0.0f32; npx];
    let mut mean_g = vec![0.0f32; npx];
    let mut mean_b = vec![0.0f32; npx];
    let mut mean_p = vec![0.0f32; npx];
    box_mean_into(guide_red, w, h, r, &mut temp, &mut mean_r);
    box_mean_into(guide_green, w, h, r, &mut temp, &mut mean_g);
    box_mean_into(guide_blue, w, h, r, &mut temp, &mut mean_b);
    box_mean_into(input, w, h, r, &mut temp, &mut mean_p);

    let mut compute_mean_prod = |a: &[f32], b: &[f32]| -> Vec<f32> {
        for i in 0..npx {
            prod[i] = a[i] * b[i];
        }
        let mut out = vec![0.0f32; npx];
        box_mean_into(&prod, w, h, r, &mut temp, &mut out);
        out
    };

    // Upper-triangle symmetric RGB moments: [rr, rg, rb, gg, gb, bb]
    let moments = [
        compute_mean_prod(guide_red, guide_red),
        compute_mean_prod(guide_red, guide_green),
        compute_mean_prod(guide_red, guide_blue),
        compute_mean_prod(guide_green, guide_green),
        compute_mean_prod(guide_green, guide_blue),
        compute_mean_prod(guide_blue, guide_blue),
    ];
    // Cross-moments with alpha input: [rp, gp, bp]
    let cross = [
        compute_mean_prod(guide_red, input),
        compute_mean_prod(guide_green, input),
        compute_mean_prod(guide_blue, input),
    ];

    let eps_d = f64::from(eps.max(1e-6));
    let mut coef_r = vec![0.0f32; npx];
    let mut coef_g = vec![0.0f32; npx];
    let mut coef_b = vec![0.0f32; npx];
    let mut bias = vec![0.0f32; npx];

    for i in 0..npx {
        let mr = f64::from(mean_r[i]);
        let mg = f64::from(mean_g[i]);
        let mb = f64::from(mean_b[i]);
        let mp = f64::from(mean_p[i]);

        // Symmetric regularized covariance Sigma + eps * I
        let a00 = (f64::from(moments[0][i]) - mr * mr).max(0.0) + eps_d;
        let a01 = f64::from(moments[1][i]) - mr * mg;
        let a02 = f64::from(moments[2][i]) - mr * mb;
        let a11 = (f64::from(moments[3][i]) - mg * mg).max(0.0) + eps_d;
        let a12 = f64::from(moments[4][i]) - mg * mb;
        let a22 = (f64::from(moments[5][i]) - mb * mb).max(0.0) + eps_d;

        let c0 = f64::from(cross[0][i]) - mr * mp;
        let c1 = f64::from(cross[1][i]) - mg * mp;
        let c2 = f64::from(cross[2][i]) - mb * mp;

        // Cofactors of symmetric 3x3 matrix
        let cof00 = a11 * a22 - a12 * a12;
        let cof01 = a02 * a12 - a01 * a22;
        let cof02 = a01 * a12 - a02 * a11;
        let cof11 = a00 * a22 - a02 * a02;
        let cof12 = a01 * a02 - a00 * a12;
        let cof22 = a00 * a11 - a01 * a01;

        let det = a00 * cof00 + a01 * cof01 + a02 * cof02;
        if det.abs() < 1e-18 {
            bias[i] = mp as f32;
            continue;
        }

        let inv_det = 1.0 / det;
        let ar = (cof00 * c0 + cof01 * c1 + cof02 * c2) * inv_det;
        let ag = (cof01 * c0 + cof11 * c1 + cof12 * c2) * inv_det;
        let ab = (cof02 * c0 + cof12 * c1 + cof22 * c2) * inv_det;

        coef_r[i] = ar as f32;
        coef_g[i] = ag as f32;
        coef_b[i] = ab as f32;
        bias[i] = (mp - (ar * mr + ag * mg + ab * mb)) as f32;
    }

    ([coef_r, coef_g, coef_b, bias], temp)
}

/// Applies the fast RGB 3x3 color guided filter to `input` using planar RGB guidance
/// slices `(guide_r, guide_g, guide_b)` normalized to `[0, 1]`.
#[must_use]
#[allow(
    clippy::too_many_arguments,
    clippy::cast_precision_loss,
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss
)]
pub fn fast_color_guided_filter(
    guide_r: &[f32],
    guide_g: &[f32],
    guide_b: &[f32],
    input: &[f32],
    w: usize,
    h: usize,
    radius: usize,
    eps: f32,
    subsample: usize,
) -> Vec<f32> {
    let Some(npx) = w.checked_mul(h) else {
        return Vec::new();
    };
    if w == 0
        || h == 0
        || guide_r.len() != npx
        || guide_g.len() != npx
        || guide_b.len() != npx
        || input.len() != npx
    {
        return input.to_vec();
    }
    if radius == 0 {
        return input.iter().map(|&v| v.clamp(0.0, 1.0)).collect();
    }

    let eps_safe = if eps.is_finite() { eps.max(1e-6) } else { 1e-6 };
    let s = if radius < 4 { 1 } else { subsample.max(1) };

    let (mean_coefs, sw, sh) = if s == 1 {
        let ([ar, ag, ab, bias], mut temp) =
            compute_rgb_coefficients(guide_r, guide_g, guide_b, input, w, h, radius, eps_safe);
        let mut smoothed = [
            vec![0.0f32; npx],
            vec![0.0f32; npx],
            vec![0.0f32; npx],
            vec![0.0f32; npx],
        ];
        box_mean_into(&ar, w, h, radius, &mut temp, &mut smoothed[0]);
        box_mean_into(&ag, w, h, radius, &mut temp, &mut smoothed[1]);
        box_mean_into(&ab, w, h, radius, &mut temp, &mut smoothed[2]);
        box_mean_into(&bias, w, h, radius, &mut temp, &mut smoothed[3]);
        (smoothed, w, h)
    } else {
        let (sub_r, sw, sh) = downsample(guide_r, w, h, s);
        let (sub_g, _, _) = downsample(guide_g, w, h, s);
        let (sub_b, _, _) = downsample(guide_b, w, h, s);
        let (sub_in, _, _) = downsample(input, w, h, s);
        let r_s = ((radius + s / 2) / s).max(1);

        let ([ar, ag, ab, bias], mut temp) =
            compute_rgb_coefficients(&sub_r, &sub_g, &sub_b, &sub_in, sw, sh, r_s, eps_safe);
        let npx_s = sw * sh;
        let mut smoothed = [
            vec![0.0f32; npx_s],
            vec![0.0f32; npx_s],
            vec![0.0f32; npx_s],
            vec![0.0f32; npx_s],
        ];
        box_mean_into(&ar, sw, sh, r_s, &mut temp, &mut smoothed[0]);
        box_mean_into(&ag, sw, sh, r_s, &mut temp, &mut smoothed[1]);
        box_mean_into(&ab, sw, sh, r_s, &mut temp, &mut smoothed[2]);
        box_mean_into(&bias, sw, sh, r_s, &mut temp, &mut smoothed[3]);
        (smoothed, sw, sh)
    };

    let mut out = vec![0.0f32; npx];
    if sw == w && sh == h {
        for i in 0..npx {
            out[i] = (mean_coefs[0][i] * guide_r[i]
                + mean_coefs[1][i] * guide_g[i]
                + mean_coefs[2][i] * guide_b[i]
                + mean_coefs[3][i])
                .clamp(0.0, 1.0);
        }
        return out;
    }

    let scale_x = sw as f32 / w as f32;
    let scale_y = sh as f32 / h as f32;
    let last_col = sw - 1;
    let last_row = sh - 1;

    for y in 0..h {
        let fy = (y as f32 + 0.5) * scale_y - 0.5;
        let y0 = (fy.max(0.0) as usize).min(last_row);
        let y1 = (y0 + 1).min(last_row);
        let wy = (fy - y0 as f32).clamp(0.0, 1.0);
        let row = y * w;

        for x in 0..w {
            let fx = (x as f32 + 0.5) * scale_x - 0.5;
            let x0 = (fx.max(0.0) as usize).min(last_col);
            let x1 = (x0 + 1).min(last_col);
            let wx = (fx - x0 as f32).clamp(0.0, 1.0);
            let tap = BilinearTap {
                x0,
                x1,
                y0,
                y1,
                wx,
                wy,
            };

            let coef_r = bilinear_at(&mean_coefs[0], sw, tap);
            let coef_g = bilinear_at(&mean_coefs[1], sw, tap);
            let coef_b = bilinear_at(&mean_coefs[2], sw, tap);
            let bias = bilinear_at(&mean_coefs[3], sw, tap);

            let i = row + x;
            out[i] = (coef_r * guide_r[i] + coef_g * guide_g[i] + coef_b * guide_b[i] + bias)
                .clamp(0.0, 1.0);
        }
    }

    out
}
