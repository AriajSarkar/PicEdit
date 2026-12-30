//! Document scan filters: Original, Magic Color, Shadow-Removed, Chan-Sauvola B&W, and Grayscale.

use crate::preprocess::{
    downscale_rgba_to_gray, gaussian_blur_5x5, luma_bt709, morph_close, rgba_len, GrayImage,
};

/// Scan enhancement presets matching `enhance_scan(..., preset, strength)`.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ScanPreset {
    Original = 0,
    MagicColor = 1,
    ShadowRemoved = 2,
    SauvolaBw = 3,
    Grayscale = 4,
}

impl ScanPreset {
    #[must_use]
    pub const fn from_u8(value: u8) -> Self {
        match value {
            1 => Self::MagicColor,
            2 => Self::ShadowRemoved,
            3 => Self::SauvolaBw,
            4 => Self::Grayscale,
            _ => Self::Original,
        }
    }
}

/// Applies the requested enhancement preset to an RGBA image.
#[must_use]
pub fn apply_enhance(
    rgba: &[u8],
    width: usize,
    height: usize,
    preset: ScanPreset,
    strength: f32,
) -> Vec<u8> {
    let Some(expected) = rgba_len(width, height) else {
        return Vec::new();
    };
    if width == 0 || height == 0 || rgba.len() < expected {
        return Vec::new();
    }
    let s = if strength.is_finite() {
        strength.clamp(0.0, 1.0)
    } else {
        0.5
    };

    match preset {
        ScanPreset::Original => rgba[..expected].to_vec(),
        ScanPreset::ShadowRemoved => apply_shadow_removed(&rgba[..expected], width, height, s),
        ScanPreset::MagicColor => apply_magic_color(&rgba[..expected], width, height, s),
        ScanPreset::SauvolaBw => apply_sauvola_bw(&rgba[..expected], width, height, s),
        ScanPreset::Grayscale => apply_grayscale(&rgba[..expected], width, height, s),
    }
}

fn estimate_illumination(rgba: &[u8], width: usize, height: usize) -> GrayImage {
    let max_side = (width.max(height) / 4).clamp(64, 256);
    let (low, _, _) = downscale_rgba_to_gray(rgba, width, height, max_side);
    let radius = (low.width.max(low.height) / 36).clamp(3, 9);
    // Morphological closing erases dark ink strokes without biasing illumination slopes upward.
    let closed = morph_close(&low, radius);
    gaussian_blur_5x5(&closed)
}

fn sample_illum_bilinear(
    illum: &GrayImage,
    x: usize,
    y: usize,
    width: usize,
    height: usize,
) -> f32 {
    if illum.is_empty() {
        return 255.0;
    }
    if illum.width == 1 && illum.height == 1 {
        return f32::from(illum.data[0]).max(24.0);
    }

    #[allow(clippy::cast_precision_loss)]
    let sx = if width <= 1 {
        0.0
    } else {
        x as f32 * (illum.width - 1) as f32 / (width - 1) as f32
    };
    #[allow(clippy::cast_precision_loss)]
    let sy = if height <= 1 {
        0.0
    } else {
        y as f32 * (illum.height - 1) as f32 / (height - 1) as f32
    };

    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let x0 = (sx.floor() as usize).min(illum.width - 1);
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let y0 = (sy.floor() as usize).min(illum.height - 1);
    let x1 = (x0 + 1).min(illum.width - 1);
    let y1 = (y0 + 1).min(illum.height - 1);
    #[allow(clippy::cast_precision_loss)]
    let fx = sx - x0 as f32;
    #[allow(clippy::cast_precision_loss)]
    let fy = sy - y0 as f32;

    let v00 = f32::from(illum.data[y0 * illum.width + x0]);
    let v10 = f32::from(illum.data[y0 * illum.width + x1]);
    let v01 = f32::from(illum.data[y1 * illum.width + x0]);
    let v11 = f32::from(illum.data[y1 * illum.width + x1]);
    let top = v00 + fx * (v10 - v00);
    let bot = v01 + fx * (v11 - v01);
    (top + fy * (bot - top)).max(24.0)
}

fn apply_shadow_removed(rgba: &[u8], width: usize, height: usize, strength: f32) -> Vec<u8> {
    let illum = estimate_illumination(rgba, width, height);
    let mut out = vec![0_u8; rgba.len()];
    let blend = 0.4 + 0.6 * strength;

    for y in 0..height {
        let row = y * width * 4;
        for x in 0..width {
            let off = row + x * 4;
            let l = sample_illum_bilinear(&illum, x, y, width, height);
            let gain = 1.0 + blend * (255.0 / l - 1.0);
            for c in 0..3 {
                #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                {
                    out[off + c] =
                        (f32::from(rgba[off + c]) * gain).round().clamp(0.0, 255.0) as u8;
                }
            }
            out[off + 3] = rgba[off + 3];
        }
    }
    out
}

fn apply_magic_color(rgba: &[u8], width: usize, height: usize, strength: f32) -> Vec<u8> {
    let mut out = apply_shadow_removed(rgba, width, height, 0.55 + 0.45 * strength);
    let (low, high) = luma_percentiles(&out, 0.015, 0.975);
    let span = f32::from(high.saturating_sub(low)).max(1.0);
    let low_f = f32::from(low);
    let sat_boost = 1.0 + 0.25 * strength;

    for px in out.as_chunks_mut::<4>().0 {
        let y = f32::from(luma_bt709(px[0], px[1], px[2]));
        let stretched_y = ((y - low_f) * (255.0 / span)).clamp(0.0, 255.0);
        let scale = if y > 1.0 { stretched_y / y } else { 1.0 };
        for c in px.iter_mut().take(3) {
            let stretched = (f32::from(*c) * scale).clamp(0.0, 255.0);
            let sat = stretched_y + (stretched - stretched_y) * sat_boost;
            #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
            {
                *c = sat.round().clamp(0.0, 255.0) as u8;
            }
        }
    }

    if strength > 0.05 && width >= 3 && height >= 3 {
        let sharp_amt = 0.35 * strength;
        let orig = out.clone();
        for y in 1..(height - 1) {
            for x in 1..(width - 1) {
                let off = (y * width + x) * 4;
                let left = off - 4;
                let right = off + 4;
                let up = off - width * 4;
                let down = off + width * 4;
                for c in 0..3 {
                    let center = f32::from(orig[off + c]);
                    let avg = 0.25
                        * (f32::from(orig[left + c])
                            + f32::from(orig[right + c])
                            + f32::from(orig[up + c])
                            + f32::from(orig[down + c]));
                    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                    {
                        out[off + c] = (center + sharp_amt * (center - avg))
                            .round()
                            .clamp(0.0, 255.0) as u8;
                    }
                }
            }
        }
    }
    out
}

fn apply_grayscale(rgba: &[u8], width: usize, height: usize, strength: f32) -> Vec<u8> {
    let illum = estimate_illumination(rgba, width, height);
    let mut gray = vec![0_u8; width * height];
    let blend = 0.35 + 0.65 * strength;

    for y in 0..height {
        let row = y * width;
        for x in 0..width {
            let off = (row + x) * 4;
            let l = sample_illum_bilinear(&illum, x, y, width, height);
            let y_val = f32::from(luma_bt709(rgba[off], rgba[off + 1], rgba[off + 2]));
            let gain = 1.0 + blend * (255.0 / l - 1.0);
            #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
            {
                gray[row + x] = (y_val * gain).round().clamp(0.0, 255.0) as u8;
            }
        }
    }

    let mut hist = [0_u32; 256];
    for &g in &gray {
        hist[usize::from(g)] += 1;
    }
    let (low, high) = percentiles_from_hist(&hist, gray.len(), 0.02, 0.98);
    let span = f32::from(high.saturating_sub(low)).max(1.0);
    let low_f = f32::from(low);

    let mut out = vec![0_u8; rgba.len()];
    for (idx, &g) in gray.iter().enumerate() {
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        let stretched = ((f32::from(g) - low_f) * (255.0 / span))
            .round()
            .clamp(0.0, 255.0) as u8;
        let off = idx * 4;
        out[off] = stretched;
        out[off + 1] = stretched;
        out[off + 2] = stretched;
        out[off + 3] = rgba[off + 3];
    }
    out
}

/// Memory-efficient sliding-window Sauvola binarization (Chan 2019, arXiv:1905.13038v3).
/// Runs in `O(W * H)` window-size-independent time with `6 * min(W, H)` bytes auxiliary RAM
/// and zero `sqrt()` per pixel.
fn apply_sauvola_bw(rgba: &[u8], width: usize, height: usize, strength: f32) -> Vec<u8> {
    let mut gray = vec![0_u8; width * height];
    for (idx, px) in rgba.as_chunks::<4>().0.iter().enumerate() {
        gray[idx] = luma_bt709(px[0], px[1], px[2]);
    }

    let min_dim = width.min(height);
    let win = if min_dim <= 3 {
        min_dim | 1
    } else {
        let target = (min_dim / 40).clamp(15, 65).min(min_dim);
        (target | 1).min(255)
    };
    let k = 0.10 + 0.30 * f64::from(strength); // 0.25 at strength = 0.5
    let binary = sauvola_chan2019(&gray, width, height, win, k);

    let mut out = vec![0_u8; rgba.len()];
    for (idx, &v) in binary.iter().enumerate() {
        let off = idx * 4;
        out[off] = v;
        out[off + 1] = v;
        out[off + 2] = v;
        out[off + 3] = rgba[off + 3];
    }
    out
}

/// Chan (2019) sliding-window Sauvola returning `0` (ink) or `255` (background).
/// Exposed `pub(crate)` for bit-exact validation against the naive `O(H*W*win^2)` definition.
#[must_use]
pub(crate) fn sauvola_chan2019(
    gray: &[u8],
    width: usize,
    height: usize,
    win: usize,
    k: f64,
) -> Vec<u8> {
    if width == 0 || height == 0 || gray.len() != width.saturating_mul(height) {
        return Vec::new();
    }
    let w_side = (win.max(1) | 1).min(255);
    let mut out = vec![255_u8; gray.len()];

    // Transpose scan axis when height < width so stripe arrays occupy 6 * min(W, H) bytes.
    let transpose = height < width;
    let (rows, cols) = if transpose {
        (width, height)
    } else {
        (height, width)
    };
    let sample = |r: usize, c: usize| -> u8 {
        if transpose {
            gray[c * width + r]
        } else {
            gray[r * width + c]
        }
    };
    let set_out = |out: &mut [u8], r: usize, c: usize, val: u8| {
        if transpose {
            out[c * width + r] = val;
        } else {
            out[r * width + c] = val;
        }
    };

    let left_off = w_side.div_ceil(2);
    let rad = w_side / 2;
    let top_off = left_off;
    let bot_off = rad;

    let mut col_sum = vec![0_u16; cols];
    let mut col_sq = vec![0_u32; cols];
    for r in 0..bot_off.min(rows) {
        for c in 0..cols {
            let val = sample(r, c);
            col_sum[c] += u16::from(val);
            col_sq[c] += u32::from(val) * u32::from(val);
        }
    }

    let k2_inv_r2 = (k * k) / (128.0 * 128.0);
    let k_minus_1 = k - 1.0;

    for i in 0..rows {
        let add_row = i + bot_off;
        let sub_row = i.checked_sub(top_off);
        for c in 0..cols {
            if add_row < rows {
                let val = sample(add_row, c);
                col_sum[c] += u16::from(val);
                col_sq[c] += u32::from(val) * u32::from(val);
            }
            if let Some(sr) = sub_row {
                let val = sample(sr, c);
                col_sum[c] -= u16::from(val);
                col_sq[c] -= u32::from(val) * u32::from(val);
            }
        }

        let r_start = i.saturating_sub(rad);
        let r_end = (i + bot_off).min(rows - 1);
        let h_cnt = (r_end - r_start) + 1;

        let mut win_sum = 0_u64;
        let mut win_sq = 0_u64;
        for c in 0..rad.min(cols) {
            win_sum += u64::from(col_sum[c]);
            win_sq += u64::from(col_sq[c]);
        }

        for j in 0..cols {
            let add_col = j + rad;
            if add_col < cols {
                win_sum += u64::from(col_sum[add_col]);
                win_sq += u64::from(col_sq[add_col]);
            }
            if let Some(sc) = j.checked_sub(left_off) {
                win_sum -= u64::from(col_sum[sc]);
                win_sq -= u64::from(col_sq[sc]);
            }
            let c_start = j.saturating_sub(rad);
            let c_end = (j + rad).min(cols - 1);
            let win_pixels = h_cnt * ((c_end - c_start) + 1);
            #[allow(clippy::cast_precision_loss)]
            let nf = win_pixels as f64;
            #[allow(clippy::cast_precision_loss)]
            let mean = win_sum as f64 / nf;
            #[allow(clippy::cast_precision_loss)]
            let var = (win_sq as f64 / nf - mean * mean).max(0.0);
            let px = f64::from(sample(i, j));
            let lhs = px + mean * k_minus_1;
            let is_ink = lhs <= 0.0 || (lhs * lhs) <= k2_inv_r2 * mean * mean * var;
            set_out(&mut out, i, j, if is_ink { 0 } else { 255 });
        }
    }

    out
}

fn luma_percentiles(rgba: &[u8], lo_frac: f32, hi_frac: f32) -> (u8, u8) {
    let mut hist = [0_u32; 256];
    let chunks = rgba.as_chunks::<4>().0;
    for px in chunks {
        hist[usize::from(luma_bt709(px[0], px[1], px[2]))] += 1;
    }
    percentiles_from_hist(&hist, chunks.len(), lo_frac, hi_frac)
}

fn percentiles_from_hist(hist: &[u32; 256], total: usize, lo_frac: f32, hi_frac: f32) -> (u8, u8) {
    if total == 0 {
        return (0, 255);
    }
    #[allow(
        clippy::cast_precision_loss,
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss
    )]
    let lo_target = (total as f32 * lo_frac).round() as u64;
    #[allow(
        clippy::cast_precision_loss,
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss
    )]
    let hi_target = (total as f32 * hi_frac).round() as u64;

    let mut acc = 0_u64;
    let mut lo = 0_u8;
    let mut hi = 255_u8;
    let mut found_lo = false;
    for (val, &cnt) in hist.iter().enumerate() {
        acc += u64::from(cnt);
        #[allow(clippy::cast_possible_truncation)]
        let v = val as u8;
        if !found_lo && acc >= lo_target {
            lo = v;
            found_lo = true;
        }
        if acc >= hi_target {
            hi = v;
            break;
        }
    }
    (lo, hi.max(lo.saturating_add(1)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn naive_sauvola(gray: &[u8], w: usize, h: usize, win: usize, k: f64) -> Vec<u8> {
        let rad = win / 2;
        let mut out = vec![255_u8; w * h];
        for y in 0..h {
            for x in 0..w {
                let y0 = y.saturating_sub(rad);
                let y1 = (y + rad).min(h - 1);
                let x0 = x.saturating_sub(rad);
                let x1 = (x + rad).min(w - 1);
                let mut sum = 0_f64;
                let mut sq = 0_f64;
                let mut cnt = 0_f64;
                for ny in y0..=y1 {
                    for nx in x0..=x1 {
                        let v = f64::from(gray[ny * w + nx]);
                        sum += v;
                        sq += v * v;
                        cnt += 1.0;
                    }
                }
                let mean = sum / cnt;
                let std = (sq / cnt - mean * mean).max(0.0).sqrt();
                let thresh = mean * (1.0 + k * (std / 128.0 - 1.0));
                out[y * w + x] = if f64::from(gray[y * w + x]) <= thresh {
                    0
                } else {
                    255
                };
            }
        }
        out
    }

    #[test]
    fn chan_sauvola_matches_naive_reference_wide_and_tall() {
        for (w, h) in [(37_usize, 23_usize), (21, 35)] {
            let mut gray = vec![0_u8; w * h];
            for y in 0..h {
                for x in 0..w {
                    let bg = u8::try_from((90 + (x * 140) / w.max(1)).min(255)).unwrap_or(255);
                    let is_text = (x % 7 == 2 || x % 7 == 3) && (y % 9 >= 2 && y % 9 <= 5);
                    gray[y * w + x] = if is_text { bg / 4 } else { bg };
                }
            }
            let fast = sauvola_chan2019(&gray, w, h, 15, 0.25);
            let ref_out = naive_sauvola(&gray, w, h, 15, 0.25);
            assert_eq!(fast, ref_out, "mismatch for {w}x{h}");
        }
    }

    #[test]
    fn magic_color_and_shadow_removed_flatten_gradient() {
        let w = 128_usize;
        let h = 64_usize;
        let mut rgba = vec![0_u8; w * h * 4];
        for y in 0..h {
            for x in 0..w {
                #[allow(
                    clippy::cast_precision_loss,
                    clippy::cast_possible_truncation,
                    clippy::cast_sign_loss
                )]
                let shade = (0.35 + 0.65 * (x as f32 / (w - 1) as f32)).clamp(0.0, 1.0);
                let is_ink = (x % 16 == 6 || x % 16 == 7) && (20..44).contains(&y);
                let base = if is_ink { 25.0 } else { 240.0 };
                #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                let v = (base * shade).round() as u8;
                let off = (y * w + x) * 4;
                rgba[off..off + 4].copy_from_slice(&[v, v, v, 255]);
            }
        }
        let enhanced = apply_enhance(&rgba, w, h, ScanPreset::MagicColor, 1.0);
        let left_bg = enhanced[(10 * w + 10) * 4];
        let right_bg = enhanced[(10 * w + 115) * 4];
        assert!(
            left_bg.abs_diff(right_bg) <= 18,
            "gradient not flattened: left={left_bg}, right={right_bg}"
        );
        let ink_px = enhanced[(30 * w + 6) * 4];
        assert!(ink_px < 90, "expected crisp dark ink, got {ink_px}");
    }
}
