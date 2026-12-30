mod clahe;
mod denoise;
mod sharpen;

use wasm_bindgen::prelude::*;

/// High-performance pre-processing pipeline.
///
/// Pipeline: Bilateral Denoise → CLAHE → Unsharp-Mask Sharpen
/// All in-place on a single buffer. Zero redundant allocations.
/// Every hot loop is branch-free and cache-line aligned.
#[wasm_bindgen]
#[must_use]
pub fn pre_process(
    rgba: &[u8],
    width: u32,
    height: u32,
    clahe_clip: f32,
    clahe_grid: u32,
    denoise_radius: u32,
    sharpen_strength: f32,
) -> Vec<u8> {
    let w = width as usize;
    let h = height as usize;
    let expected = w.checked_mul(h).and_then(|n| n.checked_mul(4));
    if w == 0 || h == 0 || expected != Some(rgba.len()) {
        return rgba.to_vec();
    }

    let mut buf = rgba.to_vec();

    // Stage 1: Edge-preserving bilateral denoise
    // Uses separable approximation: H-pass then V-pass (O(w*h*r) instead of O(w*h*r²))
    if denoise_radius > 0 {
        denoise::bilateral_separable(&mut buf, w, h, denoise_radius as usize);
    }

    // Stage 2: CLAHE with interpolated tile CDFs
    if clahe_clip > 1.0 && clahe_grid >= 2 {
        clahe::apply_clahe(&mut buf, w, h, clahe_clip, clahe_grid as usize);
    }

    // Stage 3: Unsharp mask via box-blur difference (faster than Laplacian, better quality)
    if sharpen_strength > 0.0 {
        sharpen::unsharp_mask(&mut buf, w, h, sharpen_strength);
    }

    buf
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sharpen_smooth_gradient_has_no_integer_banding() {
        // Dark smooth horizontal gradient (values 1..=64 across 64 pixels).
        // Old integer truncation `(new_lum as u32) << 16 / (old_lum as u32)` created
        // severe stair-step posterization jumps in dark tones.
        let w = 64usize;
        let h = 8usize;
        let mut rgba = vec![0u8; w * h * 4];
        for y in 0..h {
            for x in 0..w {
                let off = (y * w + x) * 4;
                let v = u8::try_from(x + 1).expect("gradient fits in u8");
                rgba[off] = v;
                rgba[off + 1] = v;
                rgba[off + 2] = v;
                rgba[off + 3] = 255;
            }
        }

        sharpen::unsharp_mask(&mut rgba, w, h, 1.5);

        let row = 4 * w;
        for x in 1..(w - 1) {
            let prev = i32::from(rgba[(row + x - 1) * 4]);
            let curr = i32::from(rgba[(row + x) * 4]);
            assert!(
                curr >= prev,
                "gradient must stay monotonic at x={x}: prev={prev}, curr={curr}"
            );
            assert!(
                curr - prev <= 2,
                "no banding spike allowed at x={x}: prev={prev}, curr={curr}"
            );
        }
        // Dark end (x=2, old_lum=3, blurred=3) must stay exact with zero truncation drift.
        assert_eq!(rgba[(row + 2) * 4], 3);
    }

    #[test]
    fn pre_process_handles_empty_single_odd_and_invalid_params() {
        assert_eq!(pre_process(&[], 0, 0, 2.0, 4, 2, 1.0), [] as [u8; 0]);
        assert_eq!(
            pre_process(&[10, 20, 30, 200], 1, 1, 2.0, 4, 2, 1.0),
            vec![10, 20, 30, 200]
        );
        // Mismatched buffer length returns clone safely without panic.
        assert_eq!(pre_process(&[1, 2, 3], 2, 2, 2.0, 4, 2, 1.0), vec![1, 2, 3]);

        // Odd sizes (3x5, 7x1, 1x7, 5x5) must run cleanly and preserve alpha.
        for &(w, h) in &[(3u32, 5u32), (7, 1), (1, 7), (5, 5)] {
            let npx = (w * h) as usize;
            let mut input = vec![0u8; npx * 4];
            for i in 0..npx {
                input[i * 4] = u8::try_from((i * 17) % 256).expect("byte");
                input[i * 4 + 1] = u8::try_from((i * 31) % 256).expect("byte");
                input[i * 4 + 2] = u8::try_from((i * 47) % 256).expect("byte");
                input[i * 4 + 3] = 180;
            }
            let out = pre_process(&input, w, h, 2.5, 4, 3, 1.0);
            assert_eq!(out.len(), input.len());
            for i in 0..npx {
                assert_eq!(out[i * 4 + 3], 180);
            }
        }

        // Direct internal boundary calls with zero radius / NaN clip must be no-ops.
        let mut px = vec![100u8, 120, 140, 255];
        denoise::bilateral_separable(&mut px, 1, 1, 0);
        assert_eq!(px, vec![100, 120, 140, 255]);
        clahe::apply_clahe(&mut px, 1, 1, f32::NAN, 4);
        assert_eq!(px, vec![100, 120, 140, 255]);
        sharpen::unsharp_mask(&mut px, 1, 1, f32::NAN);
        assert_eq!(px, vec![100, 120, 140, 255]);
    }
}
