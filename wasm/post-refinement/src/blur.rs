/// Separable box blur, unknown-band feathering, and unknown-band choke/expand.
///
/// Running-sum horizontal -> vertical pass is O(1) per pixel regardless of radius.
#[must_use]
#[allow(clippy::cast_precision_loss)]
pub fn box_blur_separable(alpha: &[f32], w: usize, h: usize, radius: usize) -> Vec<f32> {
    let Some(npx) = w.checked_mul(h) else {
        return Vec::new();
    };
    if w == 0 || h == 0 || alpha.len() != npx {
        return alpha.to_vec();
    }
    if radius == 0 {
        return alpha.iter().map(|&v| v.clamp(0.0, 1.0)).collect();
    }

    // Horizontal pass
    let mut temp = vec![0.0f32; npx];
    for y in 0..h {
        let row = y * w;
        let mut sum = 0.0f32;
        let mut count = 0usize;

        for x in 0..=radius.min(w - 1) {
            sum += alpha[row + x];
            count += 1;
        }
        temp[row] = sum / count as f32;

        for x in 1..w {
            let add_x = x + radius;
            if add_x < w {
                sum += alpha[row + add_x];
                count += 1;
            }
            if let Some(rem_x) = x.checked_sub(radius + 1) {
                sum -= alpha[row + rem_x];
                count -= 1;
            }
            temp[row + x] = sum / count as f32;
        }
    }

    // Vertical pass
    let mut output = vec![0.0f32; npx];
    for x in 0..w {
        let mut sum = 0.0f32;
        let mut count = 0usize;

        for y in 0..=radius.min(h - 1) {
            sum += temp[y * w + x];
            count += 1;
        }
        output[x] = (sum / count as f32).clamp(0.0, 1.0);

        for y in 1..h {
            let add_y = y + radius;
            if add_y < h {
                sum += temp[add_y * w + x];
                count += 1;
            }
            if let Some(rem_y) = y.checked_sub(radius + 1) {
                sum -= temp[rem_y * w + x];
                count -= 1;
            }
            output[y * w + x] = (sum / count as f32).clamp(0.0, 1.0);
        }
    }

    output
}

/// Multi-pass separable box blur approximating a Gaussian kernel whose total support
/// stays within `±radius` pixels (avoiding the 3.8x over-blur of scaling each pass by `0.58 * radius`).
#[must_use]
pub fn gaussian_blur_3pass(alpha: &[f32], w: usize, h: usize, radius: usize) -> Vec<f32> {
    let Some(npx) = w.checked_mul(h) else {
        return Vec::new();
    };
    if w == 0 || h == 0 || alpha.len() != npx {
        return alpha.to_vec();
    }
    if radius == 0 {
        return alpha.iter().map(|&v| v.clamp(0.0, 1.0)).collect();
    }

    let r1 = radius / 3;
    let r2 = (radius - r1) / 2;
    let r3 = radius - r1 - r2;
    let mut cur = alpha.to_vec();
    for pass_r in [r1, r2, r3] {
        if pass_r > 0 {
            cur = box_blur_separable(&cur, w, h, pass_r);
        }
    }
    cur
}

/// Feathers `alpha` strictly inside the unknown trimap band (`trimap[i] == 128`),
/// leaving definite foreground (`255`) and background (`0`) pixels untouched.
pub fn feather_unknown_band(alpha: &mut [f32], trimap: &[u8], w: usize, h: usize, radius: usize) {
    let Some(npx) = w.checked_mul(h) else {
        return;
    };
    if w == 0 || h == 0 || radius == 0 || alpha.len() != npx || trimap.len() != npx {
        return;
    }

    let blurred = gaussian_blur_3pass(alpha, w, h, radius);
    for (i, &t) in trimap.iter().enumerate() {
        if t == 128 {
            alpha[i] = blurred[i];
        }
    }
}

/// Contracts (`choke_px < 0`) or expands (`choke_px > 0`) `alpha` strictly inside
/// the unknown trimap band (`trimap[i] == 128`) via separable min/max morphology.
pub fn choke_unknown_band(alpha: &mut [f32], trimap: &[u8], w: usize, h: usize, choke_px: i32) {
    let Some(npx) = w.checked_mul(h) else {
        return;
    };
    if w == 0 || h == 0 || choke_px == 0 || alpha.len() != npx || trimap.len() != npx {
        return;
    }

    let r = (choke_px.unsigned_abs() as usize).min(8);
    let dilate = choke_px > 0;

    // Horizontal pass
    let mut temp = vec![0.0f32; npx];
    for y in 0..h {
        let row = y * w;
        for x in 0..w {
            let x0 = x.saturating_sub(r);
            let x1 = (x + r).min(w - 1);
            let mut acc = alpha[row + x];
            for sx in x0..=x1 {
                let v = alpha[row + sx];
                acc = if dilate { acc.max(v) } else { acc.min(v) };
            }
            temp[row + x] = acc;
        }
    }

    // Vertical pass — write back only inside unknown band
    for y in 0..h {
        let y0 = y.saturating_sub(r);
        let y1 = (y + r).min(h - 1);
        let row = y * w;
        for x in 0..w {
            let idx = row + x;
            if trimap[idx] != 128 {
                continue;
            }
            let mut acc = temp[idx];
            for sy in y0..=y1 {
                let v = temp[sy * w + x];
                acc = if dilate { acc.max(v) } else { acc.min(v) };
            }
            alpha[idx] = acc.clamp(0.0, 1.0);
        }
    }
}
