//! Perceptual color conversions: sRGB <-> linear light, exact Björn Ottosson Oklab
//! (2021-01-25 matrices), and JPEG XL XYB helpers.

use std::sync::OnceLock;

/// Oklab coordinates (`L` in ~`[0, 1]`, `a` green-red, `b` blue-yellow).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Oklab {
    pub l: f32,
    pub a: f32,
    pub b: f32,
}

/// JPEG XL XYB opponent-cone coordinates (`b_rel = Sg - Y` for decorrelation).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Xyb {
    pub x: f32,
    pub y: f32,
    pub b: f32,
}

#[allow(clippy::excessive_precision)]
const XYB_BIAS: f32 = 0.003_793_073_255_275_449_3;

/// Returns the exact IEC 61966-2-1 sRGB-to-linear 256-entry lookup table.
#[must_use]
pub fn srgb_to_linear_lut() -> &'static [f32; 256] {
    static LUT: OnceLock<[f32; 256]> = OnceLock::new();
    LUT.get_or_init(|| {
        std::array::from_fn(|i| {
            #[allow(clippy::cast_precision_loss)]
            let s = i as f32 / 255.0;
            if s <= 0.04045 {
                s / 12.92
            } else {
                ((s + 0.055) / 1.055).powf(2.4)
            }
        })
    })
}

/// Converts an 8-bit sRGB channel value to linear light in `[0.0, 1.0]`.
#[inline]
#[must_use]
pub fn srgb_u8_to_linear(v: u8) -> f32 {
    srgb_to_linear_lut()[usize::from(v)]
}

/// Converts a linear-light channel value in `[0.0, 1.0]` back to 8-bit sRGB.
#[inline]
#[must_use]
pub fn linear_to_srgb_u8(v: f32) -> u8 {
    let clamped = v.clamp(0.0, 1.0);
    let s = if clamped <= 0.003_130_8 {
        clamped * 12.92
    } else {
        1.055 * clamped.powf(1.0 / 2.4) - 0.055
    };
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    {
        (s * 255.0).round().clamp(0.0, 255.0) as u8
    }
}

/// BT.709 luminance in `[0.0, 255.0]` from gamma sRGB bytes.
#[inline]
#[must_use]
pub fn bt709_luma_u8(r: u8, g: u8, b: u8) -> f32 {
    f32::from(r) * 0.2126 + f32::from(g) * 0.7152 + f32::from(b) * 0.0722
}

/// Converts linear sRGB `[0, 1]` to Oklab using Björn Ottosson's 2021-01-25 matrices.
#[inline]
#[must_use]
pub fn linear_srgb_to_oklab(red: f32, green: f32, blue: f32) -> Oklab {
    let l_cone = 0.412_221_47 * red + 0.536_332_55 * green + 0.051_445_993 * blue;
    let m_cone = 0.211_903_5 * red + 0.680_699_5 * green + 0.107_396_96 * blue;
    let s_cone = 0.088_302_46 * red + 0.281_718_85 * green + 0.629_978_7 * blue;

    let l_cbrt = l_cone.cbrt();
    let m_cbrt = m_cone.cbrt();
    let s_cbrt = s_cone.cbrt();

    Oklab {
        l: 0.210_454_26 * l_cbrt + 0.793_617_8 * m_cbrt - 0.004_072_047 * s_cbrt,
        a: 1.977_998_5 * l_cbrt - 2.428_592_2 * m_cbrt + 0.450_593_7 * s_cbrt,
        b: 0.025_904_037 * l_cbrt + 0.782_771_77 * m_cbrt - 0.808_675_77 * s_cbrt,
    }
}

/// Converts Oklab back to linear sRGB (may fall slightly outside `[0, 1]` for out-of-gamut inputs).
#[inline]
#[must_use]
pub fn oklab_to_linear_srgb(lab: Oklab) -> [f32; 3] {
    let l_ = lab.l + 0.396_337_78 * lab.a + 0.215_803_76 * lab.b;
    let m_ = lab.l - 0.105_561_346 * lab.a - 0.063_854_17 * lab.b;
    let s_ = lab.l - 0.089_484_18 * lab.a - 1.291_485_5 * lab.b;

    let l = l_ * l_ * l_;
    let m = m_ * m_ * m_;
    let s = s_ * s_ * s_;

    [
        4.076_741_7 * l - 3.307_711_6 * m + 0.230_969_93 * s,
        -1.268_438 * l + 2.609_757_4 * m - 0.341_319_4 * s,
        -0.004_196_086_4 * l - 0.703_418_6 * m + 1.707_614_7 * s,
    ]
}

/// Converts 8-bit sRGB directly to Oklab via the cached linear LUT.
#[inline]
#[must_use]
pub fn srgb_to_oklab(r: u8, g: u8, b: u8) -> Oklab {
    let lut = srgb_to_linear_lut();
    linear_srgb_to_oklab(
        lut[usize::from(r)],
        lut[usize::from(g)],
        lut[usize::from(b)],
    )
}

/// Converts Oklab back to clamped 8-bit sRGB.
#[inline]
#[must_use]
pub fn oklab_to_srgb_u8(lab: Oklab) -> [u8; 3] {
    let lin = oklab_to_linear_srgb(lab);
    [
        linear_to_srgb_u8(lin[0]),
        linear_to_srgb_u8(lin[1]),
        linear_to_srgb_u8(lin[2]),
    ]
}

/// Squared Euclidean distance in Oklab space.
#[inline]
#[must_use]
pub fn oklab_dist_sq(p: Oklab, q: Oklab) -> f32 {
    let dl = p.l - q.l;
    let da = p.a - q.a;
    let db = p.b - q.b;
    dl * dl + da * da + db * db
}

/// Converts linear sRGB `[0, 1]` to JPEG XL XYB opponent space (biased cube root).
#[inline]
#[must_use]
pub fn linear_srgb_to_xyb(red: f32, green: f32, blue: f32) -> Xyb {
    let cbrt_b = XYB_BIAS.cbrt();
    let lm = 0.3 * red + 0.622 * green + 0.078 * blue + XYB_BIAS;
    let mm = 0.23 * red + 0.692 * green + 0.078 * blue + XYB_BIAS;
    let sm = 0.243_422_7 * red + 0.204_767_4 * green + 0.551_809_9 * blue + XYB_BIAS;

    let lg = lm.cbrt() - cbrt_b;
    let mg = mm.cbrt() - cbrt_b;
    let sg = sm.cbrt() - cbrt_b;

    let x_chan = (lg - mg) * 0.5;
    let y_chan = f32::midpoint(lg, mg);
    Xyb {
        x: x_chan,
        y: y_chan,
        b: sg - y_chan,
    }
}

/// Converts JPEG XL XYB back to linear sRGB.
/// Uses the exact inverse of the 3x3 opsin matrix computed at compile-time precision.
#[inline]
#[must_use]
pub fn xyb_to_linear_srgb(xyb: Xyb) -> [f32; 3] {
    let cbrt_b = XYB_BIAS.cbrt();
    let lg = xyb.y + xyb.x + cbrt_b;
    let mg = xyb.y - xyb.x + cbrt_b;
    let sg = xyb.b + xyb.y + cbrt_b;

    let lm = f64::from(lg * lg * lg - XYB_BIAS);
    let mm = f64::from(mg * mg * mg - XYB_BIAS);
    let sm = f64::from(sg * sg * sg - XYB_BIAS);

    // Solve M * [r, g, b]^T = [lm, mm, sm]^T with M from JPEG XL eq. (1).
    let m = [
        [0.3_f64, 0.622, 0.078],
        [0.23, 0.692, 0.078],
        [0.243_422_7, 0.204_767_4, 0.551_809_9],
    ];
    let det = m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
        - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
        + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    let inv_det = 1.0 / det;

    let r = ((m[1][1] * m[2][2] - m[1][2] * m[2][1]) * lm
        + (m[0][2] * m[2][1] - m[0][1] * m[2][2]) * mm
        + (m[0][1] * m[1][2] - m[0][2] * m[1][1]) * sm)
        * inv_det;
    let g = ((m[1][2] * m[2][0] - m[1][0] * m[2][2]) * lm
        + (m[0][0] * m[2][2] - m[0][2] * m[2][0]) * mm
        + (m[0][2] * m[1][0] - m[0][0] * m[1][2]) * sm)
        * inv_det;
    let b = ((m[1][0] * m[2][1] - m[1][1] * m[2][0]) * lm
        + (m[0][1] * m[2][0] - m[0][0] * m[2][1]) * mm
        + (m[0][0] * m[1][1] - m[0][1] * m[1][0]) * sm)
        * inv_det;

    #[allow(clippy::cast_possible_truncation)]
    [r as f32, g as f32, b as f32]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn srgb_linear_round_trip_exact_u8() {
        for v in 0..=255u8 {
            let lin = srgb_u8_to_linear(v);
            assert!((0.0..=1.0).contains(&lin));
            assert_eq!(linear_to_srgb_u8(lin), v);
        }
    }

    #[test]
    fn oklab_matches_ottosson_primaries_and_round_trips() {
        let white = srgb_to_oklab(255, 255, 255);
        assert!((white.l - 1.0).abs() < 1e-4);
        assert!(white.a.abs() < 1e-4);
        assert!(white.b.abs() < 1e-4);

        let black = srgb_to_oklab(0, 0, 0);
        assert!(black.l.abs() < 1e-5);

        // Sample dense 3D grid across sRGB gamut.
        for r in (0..=255u8).step_by(17) {
            for g in (0..=255u8).step_by(17) {
                for b in (0..=255u8).step_by(17) {
                    let lab = srgb_to_oklab(r, g, b);
                    let rt = oklab_to_srgb_u8(lab);
                    assert!(
                        rt[0].abs_diff(r) <= 1 && rt[1].abs_diff(g) <= 1 && rt[2].abs_diff(b) <= 1,
                        "mismatch for ({r},{g},{b}) -> {rt:?}"
                    );
                }
            }
        }
    }

    #[test]
    fn xyb_round_trip_accurate() {
        for r in (0..=255u8).step_by(51) {
            for g in (0..=255u8).step_by(51) {
                for b in (0..=255u8).step_by(51) {
                    let lr = srgb_u8_to_linear(r);
                    let lg = srgb_u8_to_linear(g);
                    let lb = srgb_u8_to_linear(b);
                    let xyb = linear_srgb_to_xyb(lr, lg, lb);
                    let rt = xyb_to_linear_srgb(xyb);
                    assert!(
                        (rt[0] - lr).abs() < 1e-4
                            && (rt[1] - lg).abs() < 1e-4
                            && (rt[2] - lb).abs() < 1e-4,
                        "XYB mismatch for ({r},{g},{b}): {rt:?} vs ({lr},{lg},{lb})"
                    );
                }
            }
        }
    }
}
