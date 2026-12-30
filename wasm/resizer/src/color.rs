// Exact IEC 61966-2-1 sRGB <-> linear-light conversion helpers.
//
// Fixes Eric Brasseur's gamma error by converting pixels into linear light
// before resampling and encoding back to sRGB afterward.

use std::sync::OnceLock;

const LINEAR_LUT_LEN: usize = 2049;
#[allow(clippy::cast_precision_loss)]
const LINEAR_LUT_MAX_IDX: f32 = (LINEAR_LUT_LEN - 1) as f32;
const SRGB_LINEAR_TOE_THRESHOLD: f32 = 0.003_130_8;

static SRGB_TO_LINEAR: OnceLock<[f32; 256]> = OnceLock::new();
static LINEAR_TO_SRGB: OnceLock<[f32; LINEAR_LUT_LEN]> = OnceLock::new();

#[inline]
fn srgb_to_linear_exact(c: f32) -> f32 {
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

#[inline]
fn linear_to_srgb_exact(l: f32) -> f32 {
    if l <= SRGB_LINEAR_TOE_THRESHOLD {
        12.92 * l
    } else {
        1.055 * l.powf(1.0 / 2.4) - 0.055
    }
}

/// Returns the lazily initialized 256-entry IEC 61966-2-1 sRGB -> linear `f32` LUT.
#[inline]
pub fn srgb_to_linear_lut() -> &'static [f32; 256] {
    SRGB_TO_LINEAR.get_or_init(|| {
        let mut lut = [0.0f32; 256];
        for (i, slot) in lut.iter_mut().enumerate() {
            #[allow(clippy::cast_precision_loss)]
            let c = i as f32 / 255.0;
            *slot = srgb_to_linear_exact(c);
        }
        lut
    })
}

/// Returns the lazily initialized linear -> sRGB `f32` interpolation LUT
/// spanning `[SRGB_LINEAR_TOE_THRESHOLD, 1.0]` so no segment straddles the toe kink.
#[inline]
fn linear_to_srgb_lut() -> &'static [f32; LINEAR_LUT_LEN] {
    LINEAR_TO_SRGB.get_or_init(|| {
        let mut lut = [0.0f32; LINEAR_LUT_LEN];
        let span = 1.0 - SRGB_LINEAR_TOE_THRESHOLD;
        for (i, slot) in lut.iter_mut().enumerate() {
            #[allow(clippy::cast_precision_loss)]
            let l = SRGB_LINEAR_TOE_THRESHOLD + span * (i as f32 / LINEAR_LUT_MAX_IDX);
            *slot = linear_to_srgb_exact(l);
        }
        lut
    })
}

/// Convert a linear-light sample in `[0, 1]` to sRGB `[0, 1]`.
///
/// Uses the exact linear toe below `0.0031308` and linear interpolation over a
/// 1025-entry LUT above it (max error < 0.0001 sRGB, avoiding per-pixel `powf`).
#[inline]
pub fn linear_to_srgb(l: f32) -> f32 {
    if l.is_nan() || l <= 0.0 {
        return 0.0;
    }
    if l >= 1.0 {
        return 1.0;
    }
    if l <= SRGB_LINEAR_TOE_THRESHOLD {
        return 12.92 * l;
    }
    let lut = linear_to_srgb_lut();
    let span = 1.0 - SRGB_LINEAR_TOE_THRESHOLD;
    let pos = ((l - SRGB_LINEAR_TOE_THRESHOLD) / span) * LINEAR_LUT_MAX_IDX;
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let idx = (pos as usize).min(LINEAR_LUT_LEN - 2);
    #[allow(clippy::cast_precision_loss)]
    let frac = pos - idx as f32;
    let a = lut[idx];
    let b = lut[idx + 1];
    a + (b - a) * frac
}

/// Convert a linear-light sample in `[0, 1]` to quantized sRGB `u8`.
#[inline]
pub fn linear_to_srgb_u8(l: f32) -> u8 {
    let s = linear_to_srgb(l);
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let v = (s * 255.0 + 0.5).clamp(0.0, 255.0) as u8;
    v
}

/// Rec.709 / sRGB luminance weights.
#[inline]
pub fn rec709_luminance(r: f32, g: f32, b: f32) -> f32 {
    0.2126 * r + 0.7152 * g + 0.0722 * b
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lut_round_trips_all_u8_values_exactly() {
        let lut = srgb_to_linear_lut();
        for v in 0u8..=255 {
            let lin = lut[usize::from(v)];
            assert_eq!(linear_to_srgb_u8(lin), v, "round-trip mismatch at {v}");
        }
    }

    #[test]
    fn linear_to_srgb_matches_exact_formula() {
        for i in 0..=2000 {
            #[allow(clippy::cast_precision_loss)]
            let l = i as f32 / 2000.0;
            let got = linear_to_srgb(l);
            let expected = linear_to_srgb_exact(l);
            assert!(
                (got - expected).abs() < 2e-4,
                "l={l}: got {got}, expected {expected}"
            );
        }
    }

    #[test]
    fn linear_midpoint_maps_to_expected_srgb() {
        let mid = linear_to_srgb_u8(0.5);
        assert!(
            (187..=188).contains(&mid),
            "expected ~188 sRGB for 0.5 linear, got {mid}"
        );
    }

    #[test]
    fn handles_out_of_range_and_non_finite() {
        assert_eq!(linear_to_srgb_u8(-1.0), 0);
        assert_eq!(linear_to_srgb_u8(2.0), 255);
        assert_eq!(linear_to_srgb_u8(f32::NAN), 0);
        assert_eq!(linear_to_srgb_u8(f32::NEG_INFINITY), 0);
        assert_eq!(linear_to_srgb_u8(f32::INFINITY), 255);
    }
}
