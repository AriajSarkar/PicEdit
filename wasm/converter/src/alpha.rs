// ═══════════════════════════════════════════════════════════════════
// PicEdit — Gamma-Correct Alpha Compositing
//
// Implements the Porter-Duff "over" operator in linear light space,
// following the sRGB IEC 61966-2-1 transfer function.
//
// Naive compositing (operating directly in sRGB gamma space) produces
// visible dark fringing around semi-transparent edges. By converting
// to linear light before blending and back to sRGB after, we get
// perceptually correct results.
//
// References:
//   Porter & Duff, "Compositing Digital Images", SIGGRAPH 1984
//   IEC 61966-2-1:1999 — Multimedia systems and equipment — Colour
//   measurement and management — Part 2-1: Default RGB colour space — sRGB
// ═══════════════════════════════════════════════════════════════════

/// Build the sRGB → linear lookup table (256 entries).
///
/// Transfer function (IEC 61966-2-1):
///   if `C_srgb` ≤ 0.04045 → `C_linear` = `C_srgb` / 12.92
///   else                → `C_linear` = ((`C_srgb` + 0.055) / 1.055)^2.4
fn build_srgb_to_linear_lut() -> [f32; 256] {
    let mut lut = [0.0f32; 256];
    for i in 0..=u8::MAX {
        let s = f32::from(i) / 255.0;
        lut[usize::from(i)] = if s <= 0.04045 {
            s / 12.92
        } else {
            pow_f32((s + 0.055) / 1.055, 2.4)
        };
    }
    lut
}

/// Linear → sRGB conversion for a single channel.
///
/// Inverse transfer function:
///   if `C_linear` ≤ 0.0031308 → `C_srgb` = 12.92 × `C_linear`
///   else                    → `C_srgb` = 1.055 × `C_linear`^(1/2.4) − 0.055
#[inline]
fn linear_to_srgb(c: f32) -> u8 {
    let s = if c <= 0.003_130_8 {
        12.92 * c
    } else {
        1.055 * pow_f32(c, 1.0 / 2.4) - 0.055
    };
    // Value is clamped to [0.0, 255.0], so truncation and sign loss cannot occur.
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let out = (s * 255.0 + 0.5).clamp(0.0, 255.0) as u8;
    out
}

/// Compute `base^exp` for non-negative bases using `f32::powf`.
#[inline]
fn pow_f32(base: f32, exp: f32) -> f32 {
    if base <= 0.0 {
        return 0.0;
    }
    base.powf(exp)
}

/// Composite RGBA over a solid background using gamma-correct blending.
///
/// For each pixel:
///   1. Convert sRGB source and background to linear light
///   2. Blend: `C_out` = `C_src` × α + `C_bg` × (1 − α)
///   3. Convert result back to sRGB
///
/// Fast paths for fully opaque (α = 255) and fully transparent (α = 0)
/// pixels avoid the expensive linearization/delinearization round-trip.
pub fn composite_over(
    rgba: &[u8],
    width: usize,
    height: usize,
    bg_r: u8,
    bg_g: u8,
    bg_b: u8,
) -> Vec<u8> {
    let lut = build_srgb_to_linear_lut();
    let bg_red_lin = lut[bg_r as usize];
    let bg_green_lin = lut[bg_g as usize];
    let bg_blue_lin = lut[bg_b as usize];

    let npx = width * height;
    let mut out = vec![0u8; npx * 4];

    for i in 0..npx {
        let off = i * 4;
        let a = rgba[off + 3];

        if a == 255 {
            // Fully opaque — direct copy (no blending needed)
            out[off] = rgba[off];
            out[off + 1] = rgba[off + 1];
            out[off + 2] = rgba[off + 2];
            out[off + 3] = 255;
        } else if a == 0 {
            // Fully transparent — pure background
            out[off] = bg_r;
            out[off + 1] = bg_g;
            out[off + 2] = bg_b;
            out[off + 3] = 255;
        } else {
            // Semi-transparent — gamma-correct blend in linear light
            let alpha = f32::from(a) / 255.0;
            let inv_alpha = 1.0 - alpha;

            let sr = lut[rgba[off] as usize];
            let sg = lut[rgba[off + 1] as usize];
            let sb = lut[rgba[off + 2] as usize];

            let r = sr * alpha + bg_red_lin * inv_alpha;
            let g = sg * alpha + bg_green_lin * inv_alpha;
            let b = sb * alpha + bg_blue_lin * inv_alpha;

            out[off] = linear_to_srgb(r);
            out[off + 1] = linear_to_srgb(g);
            out[off + 2] = linear_to_srgb(b);
            out[off + 3] = 255;
        }
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_fully_opaque_passthrough() {
        let rgba = vec![200, 100, 50, 255, 0, 0, 0, 255];
        let out = composite_over(&rgba, 2, 1, 255, 255, 255);
        assert_eq!(out[0], 200);
        assert_eq!(out[1], 100);
        assert_eq!(out[2], 50);
        assert_eq!(out[3], 255);
    }

    #[test]
    fn test_fully_transparent_uses_bg() {
        let rgba = vec![200, 100, 50, 0];
        let out = composite_over(&rgba, 1, 1, 128, 64, 32);
        assert_eq!(out[0], 128);
        assert_eq!(out[1], 64);
        assert_eq!(out[2], 32);
        assert_eq!(out[3], 255);
    }

    #[test]
    fn test_half_transparent_blending() {
        // 50% alpha red over white background
        let rgba = vec![255, 0, 0, 128];
        let out = composite_over(&rgba, 1, 1, 255, 255, 255);
        // Result should be pinkish (blended in linear space)
        assert!(out[0] > 200); // R high
        assert!(out[1] > 100 && out[1] < 200); // G moderate
        assert!(out[2] > 100 && out[2] < 200); // B moderate
        assert_eq!(out[3], 255);
    }

    #[test]
    fn test_srgb_roundtrip() {
        let lut = build_srgb_to_linear_lut();
        for i in 0..=255u8 {
            let linear = lut[i as usize];
            let back = linear_to_srgb(linear);
            assert!(
                (i16::from(back) - i16::from(i)).unsigned_abs() <= 1,
                "sRGB roundtrip failed for {i}: got {back}"
            );
        }
    }
}
