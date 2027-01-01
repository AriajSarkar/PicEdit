mod blur;
mod classic_cutout;
mod color_guided_filter;
mod decontaminate;
mod edge_refine;
mod shared_matting;
mod trimap;

use wasm_bindgen::prelude::*;

const DEFAULT_DECONTAM_STRENGTH: f32 = 0.85;

/// Extracts alpha `[0, 1]` and planar RGB `[0, 1]` guidance from RGBA slices.
fn extract_alpha_and_rgb(
    mask_rgba: &[u8],
    original_rgba: &[u8],
    npx: usize,
) -> (Vec<f32>, Vec<f32>, Vec<f32>, Vec<f32>) {
    let mut alpha = vec![0.0f32; npx];
    let mut gr = vec![0.0f32; npx];
    let mut gg = vec![0.0f32; npx];
    let mut gb = vec![0.0f32; npx];
    let inv255 = 1.0 / 255.0;

    for i in 0..npx {
        let off = i * 4;
        alpha[i] = f32::from(mask_rgba[off + 3]) * inv255;
        gr[i] = f32::from(original_rgba[off]) * inv255;
        gg[i] = f32::from(original_rgba[off + 1]) * inv255;
        gb[i] = f32::from(original_rgba[off + 2]) * inv255;
    }

    (alpha, gr, gg, gb)
}

fn compose_refined_output(
    mask_rgba: &[u8],
    original_rgba: &[u8],
    refined: &[f32],
    w: usize,
    h: usize,
    decontam_strength: f32,
    preserve_rgb: bool,
) -> Vec<u8> {
    let mut output = original_rgba.to_vec();
    if preserve_rgb {
        for i in 0..(w * h) {
            let off = i * 4;
            if mask_rgba[off + 3] > 0 {
                output[off] = mask_rgba[off];
                output[off + 1] = mask_rgba[off + 1];
                output[off + 2] = mask_rgba[off + 2];
            }
        }
    } else {
        decontaminate::decontaminate_rgba(&mut output, refined, w, h, decontam_strength);
    }

    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    for (i, &a) in refined.iter().enumerate() {
        output[i * 4 + 3] = (a * 255.0).round().clamp(0.0, 255.0) as u8;
    }
    output
}

#[allow(clippy::too_many_arguments)]
fn run_post_process_pipeline(
    mask_rgba: &[u8],
    original_rgba: &[u8],
    lock_mask: &[u8],
    width: u32,
    height: u32,
    guide_radius: u32,
    guide_eps: f32,
    feather_radius: u32,
    choke_px: i32,
    decontam_strength: f32,
    hard_edge_logo: bool,
    edge_threshold: u32,
    use_shared_matting: bool,
    preserve_rgb: bool,
) -> Vec<u8> {
    let w = width as usize;
    let h = height as usize;
    let Some(npx) = w.checked_mul(h) else {
        return mask_rgba.to_vec();
    };
    let Some(expected) = npx.checked_mul(4) else {
        return mask_rgba.to_vec();
    };
    if w == 0 || h == 0 || mask_rgba.len() != expected || original_rgba.len() != expected {
        return mask_rgba.to_vec();
    }

    let (mut alpha, gr, gg, gb) = extract_alpha_and_rgb(mask_rgba, original_rgba, npx);

    // Optional tri-state lock mask: 0 = auto, 1 = lock_bg, 2 = lock_fg.
    let (keep_mask, erase_mask) = if lock_mask.len() == npx {
        let mut fg = vec![0u8; npx];
        let mut bg = vec![0u8; npx];
        for (i, &v) in lock_mask.iter().enumerate() {
            if v == 2 {
                fg[i] = 1;
                alpha[i] = 1.0;
            } else if v == 1 {
                bg[i] = 1;
                alpha[i] = 0.0;
            }
        }
        (Some(fg), Some(bg))
    } else {
        (None, None)
    };

    // Step 1: Resolution-scaled trimap with optional user locks.
    let base_radius = trimap::scaled_trimap_radius(w, h, trimap::DEFAULT_TRIMAP_SCALE);
    let choke_abs = (choke_px.unsigned_abs() as usize).min(8);
    let trimap_radius = base_radius.max(choke_abs);
    let trimap = trimap::generate_trimap_bfs_with_locks(
        &alpha,
        w,
        h,
        trimap_radius,
        keep_mask.as_deref(),
        erase_mask.as_deref(),
    );

    // Step 2: RGB 3x3 Fast Color Guided Filter (force subsample=1 for r < 4; blend inside unknown band).
    let eff_radius = if hard_edge_logo {
        (guide_radius as usize).min(2)
    } else {
        guide_radius as usize
    };
    let mut refined = if eff_radius > 0 {
        let subsample = if eff_radius < 4 {
            1
        } else {
            4usize.min(w.min(h) / 8).max(1)
        };
        let gf = color_guided_filter::fast_color_guided_filter(
            &gr, &gg, &gb, &alpha, w, h, eff_radius, guide_eps, subsample,
        );
        let mut out = alpha;
        for (i, &t) in trimap.iter().enumerate() {
            if t == 128 {
                out[i] = gf[i];
            }
        }
        out
    } else {
        alpha
    };

    // Step 3: Optional upgraded Shared Matting (unknown band only, opt-in).
    if use_shared_matting {
        shared_matting::shared_matting(&mut refined, original_rgba, &trimap, w, h, trimap_radius);
    }

    // Step 4: Opt-in Hard Edge / Logo RGB Scharr sharpening (disabled by default for hair/portraits).
    if hard_edge_logo {
        #[allow(clippy::cast_precision_loss)]
        let edge_thresh = edge_threshold as f32 / 255.0;
        edge_refine::refine_edges_scharr_rgb(&mut refined, &gr, &gg, &gb, w, h, edge_thresh);
    }

    // Step 5: Band-only choke/expand and feather (never softens definite FG/BG interiors).
    if choke_px != 0 {
        blur::choke_unknown_band(&mut refined, &trimap, w, h, choke_px);
    }
    if feather_radius > 0 {
        blur::feather_unknown_band(&mut refined, &trimap, w, h, feather_radius as usize);
    }

    // Re-enforce user locks after all alpha filtering stages.
    if lock_mask.len() == npx {
        for (i, &v) in lock_mask.iter().enumerate() {
            if v == 2 {
                refined[i] = 1.0;
            } else if v == 1 {
                refined[i] = 0.0;
            }
        }
    }

    // Step 6: Preserve classic/soft-alpha unmixed RGB when requested, else run Germer et al. (2020).
    compose_refined_output(
        mask_rgba,
        original_rgba,
        &refined,
        w,
        h,
        decontam_strength,
        preserve_rgb,
    )
}

/// Legacy v1 post-processing export preserved for ABI compatibility.
///
/// Now runs the physics-based portrait/hair default pipeline:
/// resolution-scaled trimap -> RGB 3x3 fast guided filter -> unknown-band feather
/// -> Germer et al. (2020) foreground color decontamination.
/// `edge_threshold` is accepted for signature compatibility and ignored in default
/// portrait mode so soft sub-pixel hair ramps are never hardened.
#[wasm_bindgen]
#[must_use]
#[allow(clippy::too_many_arguments)]
pub fn post_process(
    mask_rgba: &[u8],
    original_rgba: &[u8],
    width: u32,
    height: u32,
    guide_radius: u32,
    guide_eps: f32,
    edge_threshold: u32,
    feather_radius: u32,
) -> Vec<u8> {
    run_post_process_pipeline(
        mask_rgba,
        original_rgba,
        &[],
        width,
        height,
        guide_radius,
        guide_eps,
        feather_radius,
        0,
        DEFAULT_DECONTAM_STRENGTH,
        false,
        edge_threshold,
        false,
        false,
    )
}

/// Full v2 post-refinement pipeline with user lock mask (`0 = auto`, `1 = lock_bg`,
/// `2 = lock_fg`), band-only choke/expand, Germer decontamination strength, opt-in
/// `hard_edge_logo` Scharr sharpening, and opt-in `use_shared_matting`.
#[wasm_bindgen]
#[must_use]
#[allow(clippy::too_many_arguments)]
pub fn post_process_v2(
    mask_rgba: &[u8],
    original_rgba: &[u8],
    lock_mask: &[u8],
    width: u32,
    height: u32,
    guide_radius: u32,
    guide_eps: f32,
    feather_radius: u32,
    choke_px: i32,
    decontam_strength: f32,
    hard_edge_logo: bool,
    edge_threshold: u32,
    use_shared_matting: bool,
) -> Vec<u8> {
    run_post_process_pipeline(
        mask_rgba,
        original_rgba,
        lock_mask,
        width,
        height,
        guide_radius,
        guide_eps,
        feather_radius,
        choke_px,
        decontam_strength,
        hard_edge_logo,
        edge_threshold,
        use_shared_matting,
        false,
    )
}

/// v3 post-refinement pipeline extending v2 with `preserve_rgb`.
/// When `preserve_rgb` is true (e.g. refining `classic` or `soft-alpha` masks),
/// unmixed/despilled RGB from `mask_rgba` is preserved (falling back to `original_rgba`
/// where `mask_rgba` alpha is `0` so Keep-brush restores never paint black), and
/// Germer ML decontamination is skipped so chroma despill is not overwritten.
#[wasm_bindgen]
#[must_use]
#[allow(clippy::too_many_arguments)]
pub fn post_process_v3(
    mask_rgba: &[u8],
    original_rgba: &[u8],
    lock_mask: &[u8],
    width: u32,
    height: u32,
    guide_radius: u32,
    guide_eps: f32,
    feather_radius: u32,
    choke_px: i32,
    decontam_strength: f32,
    hard_edge_logo: bool,
    edge_threshold: u32,
    use_shared_matting: bool,
    preserve_rgb: bool,
) -> Vec<u8> {
    run_post_process_pipeline(
        mask_rgba,
        original_rgba,
        lock_mask,
        width,
        height,
        guide_radius,
        guide_eps,
        feather_radius,
        choke_px,
        decontam_strength,
        hard_edge_logo,
        edge_threshold,
        use_shared_matting,
        preserve_rgb,
    )
}

/// Runs Germer et al. (2020) multi-level foreground color decontamination using the
/// image's existing alpha channel, preserving alpha unchanged.
#[wasm_bindgen]
#[must_use]
pub fn decontaminate_foreground(rgba: &[u8], width: u32, height: u32, strength: f32) -> Vec<u8> {
    let w = width as usize;
    let h = height as usize;
    let Some(npx) = w.checked_mul(h) else {
        return rgba.to_vec();
    };
    let Some(expected) = npx.checked_mul(4) else {
        return rgba.to_vec();
    };
    if w == 0 || h == 0 || rgba.len() != expected {
        return rgba.to_vec();
    }

    let inv255 = 1.0 / 255.0;
    let alpha: Vec<f32> = (0..npx)
        .map(|i| f32::from(rgba[i * 4 + 3]) * inv255)
        .collect();
    let mut output = rgba.to_vec();
    decontaminate::decontaminate_rgba(&mut output, &alpha, w, h, strength);
    output
}

/// Tier-0 Instant Classic (0 MB model) background remover using border-prior
/// CIELAB delta-E estimation, connected-component flood fill, optional interior
/// hole knockout, un-premultiply, and green/blue chroma despill.
#[wasm_bindgen]
#[must_use]
#[allow(clippy::too_many_arguments)]
pub fn classic_remove_bg(
    rgba: &[u8],
    width: u32,
    height: u32,
    tolerance: f32,
    softness: f32,
    remove_holes: bool,
    despill_strength: f32,
) -> Vec<u8> {
    classic_cutout::classic_remove_bg(
        rgba,
        width as usize,
        height as usize,
        tolerance,
        softness,
        remove_holes,
        despill_strength,
    )
}

/// Linear-RGB GEGL Color-to-Alpha background remover (0 MB model).
/// Legacy 6-argument ABI preserved for backward compatibility.
#[wasm_bindgen]
#[must_use]
pub fn soft_alpha_remove_bg(
    rgba: &[u8],
    width: u32,
    height: u32,
    tolerance: f32,
    softness: f32,
    bg_mode: u8,
) -> Vec<u8> {
    classic_cutout::soft_alpha_remove_bg(
        rgba,
        width as usize,
        height as usize,
        tolerance,
        softness,
        bg_mode,
    )
}

/// Linear-RGB GEGL Color-to-Alpha v2 background remover (0 MB model).
/// Adds `protect_interior_whites` (border-connected flood fill preserving enclosed
/// whites such as flag stripes, eyes, teeth, and shirts) and `despill_strength` (`0..=1`).
#[wasm_bindgen]
#[must_use]
#[allow(clippy::too_many_arguments)]
pub fn soft_alpha_remove_bg_v2(
    rgba: &[u8],
    width: u32,
    height: u32,
    tolerance: f32,
    softness: f32,
    bg_mode: u8,
    protect_interior_whites: bool,
    despill_strength: f32,
) -> Vec<u8> {
    classic_cutout::soft_alpha_remove_bg_v2(
        rgba,
        width as usize,
        height as usize,
        tolerance,
        softness,
        bg_mode,
        protect_interior_whites,
        despill_strength,
    )
}

/// Fast 0-MB backdrop analyzer returning `[mode, white_fraction, border_mad, bg_r, bg_g, bg_b]`
/// (`mode`: `0` = soft-alpha, `1` = classic studio/chroma, `2` = AI photo).
#[wasm_bindgen]
#[must_use]
pub fn analyze_backdrop(rgba: &[u8], width: u32, height: u32) -> Vec<f32> {
    classic_cutout::analyze_backdrop(rgba, width as usize, height as usize)
}

/// Magic-wand LAB delta-E cutout seeded at `(seed_x, seed_y)`.
#[wasm_bindgen]
#[must_use]
#[allow(clippy::too_many_arguments)]
pub fn magic_wand_cutout(
    rgba: &[u8],
    width: u32,
    height: u32,
    seed_x: u32,
    seed_y: u32,
    tolerance: f32,
    softness: f32,
    contiguous: bool,
) -> Vec<u8> {
    classic_cutout::magic_wand_cutout(
        rgba,
        width as usize,
        height as usize,
        seed_x as usize,
        seed_y as usize,
        tolerance,
        softness,
        contiguous,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_solid_rgba(w: usize, h: usize, pixel: [u8; 4]) -> Vec<u8> {
        let mut buf = Vec::with_capacity(w * h * 4);
        for _ in 0..(w * h) {
            buf.extend_from_slice(&pixel);
        }
        buf
    }

    #[test]
    fn scaled_trimap_respects_resolution_and_locks() {
        assert_eq!(trimap::scaled_trimap_radius(100, 100, 0.008), 2);
        assert_eq!(trimap::scaled_trimap_radius(1080, 1920, 0.008), 9);
        assert_eq!(trimap::scaled_trimap_radius(4000, 3000, 0.008), 24);
        assert_eq!(trimap::scaled_trimap_radius(1000, 1000, -1.0), 2);

        let w = 20;
        let h = 20;
        let mut alpha = vec![0.0f32; w * h];
        for y in 0..h {
            for x in 10..w {
                alpha[y * w + x] = 1.0;
            }
        }
        let mut keep_mask = vec![0u8; w * h];
        let mut erase_mask = vec![0u8; w * h];
        // Force an edge pixel on the left side to FG and on the right side to BG.
        let fg_idx = 10 * w + 9;
        let bg_idx = 10 * w + 10;
        keep_mask[fg_idx] = 1;
        erase_mask[bg_idx] = 1;
        // Also verify keep_mask precedence when both are set.
        let both_idx = 5 * w + 5;
        keep_mask[both_idx] = 1;
        erase_mask[both_idx] = 1;

        let t = trimap::generate_trimap_bfs_with_locks(
            &alpha,
            w,
            h,
            2,
            Some(&keep_mask),
            Some(&erase_mask),
        );
        assert_eq!(t[fg_idx], 255);
        assert_eq!(t[bg_idx], 0);
        assert_eq!(t[both_idx], 255);
        // Neighbors near the transition that aren't locked should still be unknown (128).
        assert_eq!(t[9 * w + 9], 128);
    }

    #[test]
    fn color_guided_filter_preserves_isoluminant_chromatic_edge() {
        // Pure red (255, 0, 0) has BT.709 luminance 0.2126.
        // Matching-luminance green (0, 76, 0) has BT.709 luminance 0.7152 * 76 / 255 = 0.2131 (~identical!).
        let w = 32;
        let h = 32;
        let mut gr = vec![0.0f32; w * h];
        let mut gg = vec![0.0f32; w * h];
        let mut gb = vec![0.0f32; w * h];
        let mut input = vec![0.0f32; w * h];

        for y in 0..h {
            for x in 0..w {
                let idx = y * w + x;
                if x < w / 2 {
                    gr[idx] = 1.0;
                    gg[idx] = 0.0;
                    gb[idx] = 0.0;
                    // Coarse slightly blurred mask on the FG side
                    input[idx] = if x >= w / 2 - 2 { 0.65 } else { 1.0 };
                } else {
                    gr[idx] = 0.0;
                    gg[idx] = 76.0 / 255.0;
                    gb[idx] = 0.0;
                    input[idx] = if x < w / 2 + 2 { 0.35 } else { 0.0 };
                }
            }
        }

        // RGB 3x3 guided filter should cleanly separate red and green sides despite equal luminance.
        let rgb_out =
            color_guided_filter::fast_color_guided_filter(&gr, &gg, &gb, &input, w, h, 4, 1e-3, 1);

        // Compare against grayscale luminance guide (equal values on both sides).
        let lum: Vec<f32> = (0..w * h)
            .map(|i| gr[i] * 0.2126 + gg[i] * 0.7152 + gb[i] * 0.0722)
            .collect();
        let gray_out = color_guided_filter::fast_color_guided_filter(
            &lum, &lum, &lum, &input, w, h, 4, 1e-3, 1,
        );

        let left_edge_rgb = rgb_out[16 * w + 15];
        let right_edge_rgb = rgb_out[16 * w + 16];
        let left_edge_gray = gray_out[16 * w + 15];
        let right_edge_gray = gray_out[16 * w + 16];

        let rgb_contrast = left_edge_rgb - right_edge_rgb;
        let gray_contrast = left_edge_gray - right_edge_gray;
        assert!(
            rgb_contrast > 0.6,
            "RGB guided filter should sharpen isoluminant step edge, got {rgb_contrast}"
        );
        assert!(
            rgb_contrast > gray_contrast + 0.3,
            "RGB guided filter ({rgb_contrast}) must strongly beat grayscale ({gray_contrast})"
        );
    }

    #[test]
    fn germer_decontamination_recovers_red_from_white_composite() {
        let w = 24u32;
        let h = 24u32;
        let ws = w as usize;
        let hs = h as usize;
        let mut rgba = vec![0u8; ws * hs * 4];

        for y in 0..hs {
            for x in 0..ws {
                let off = (y * ws + x) * 4;
                match x.cmp(&11) {
                    std::cmp::Ordering::Less => {
                        rgba[off] = 255;
                        rgba[off + 1] = 0;
                        rgba[off + 2] = 0;
                        rgba[off + 3] = 255;
                    }
                    std::cmp::Ordering::Equal => {
                        // 50% white-composited pixel: (255, 128, 128)
                        rgba[off] = 255;
                        rgba[off + 1] = 128;
                        rgba[off + 2] = 128;
                        rgba[off + 3] = 128;
                    }
                    std::cmp::Ordering::Greater => {
                        rgba[off] = 255;
                        rgba[off + 1] = 255;
                        rgba[off + 2] = 255;
                        rgba[off + 3] = 0;
                    }
                }
            }
        }

        let out = decontaminate_foreground(&rgba, w, h, 1.0);
        let mid_off = (12 * ws + 11) * 4;
        assert!(
            out[mid_off] >= 250,
            "expected R ~ 255, got {}",
            out[mid_off]
        );
        assert!(
            out[mid_off + 1] <= 8,
            "expected G ~ 0, got {}",
            out[mid_off + 1]
        );
        assert!(
            out[mid_off + 2] <= 8,
            "expected B ~ 0, got {}",
            out[mid_off + 2]
        );
        assert_eq!(out[mid_off + 3], 128);
        let fg_off = (12 * ws + 5) * 4;
        assert_eq!(&out[fg_off..fg_off + 4], &[255, 0, 0, 255]);
    }

    #[test]
    fn default_mode_preserves_soft_alpha_ramp_while_logo_mode_sharpens() {
        let w = 32u32;
        let h = 16u32;
        let ws = w as usize;
        let hs = h as usize;
        let mut orig = vec![0u8; ws * hs * 4];
        let mut mask = vec![0u8; ws * hs * 4];

        for y in 0..hs {
            for x in 0..ws {
                let off = (y * ws + x) * 4;
                let col = if x < 16 {
                    [240u8, 20, 20]
                } else {
                    [20u8, 20, 240]
                };
                orig[off] = col[0];
                orig[off + 1] = col[1];
                orig[off + 2] = col[2];
                orig[off + 3] = 255;

                let a = if x <= 11 {
                    255u8
                } else if x >= 20 {
                    0u8
                } else {
                    // Centered at x = 15.5 so x=15 (a=0.5625) > 0.5 and x=16 (a=0.4375) < 0.5.
                    #[allow(
                        clippy::cast_possible_truncation,
                        clippy::cast_sign_loss,
                        clippy::cast_precision_loss
                    )]
                    {
                        (((19.5 - x as f32) / 8.0) * 255.0).round() as u8
                    }
                };
                mask[off + 3] = a;
            }
        }

        let soft = post_process_v2(
            &mask,
            &orig,
            &[],
            w,
            h,
            0,
            1e-3,
            0,
            0,
            0.0,
            false,
            25,
            false,
        );
        let legacy = post_process(&mask, &orig, w, h, 0, 1e-3, 25, 0);
        let logo = post_process_v2(&mask, &orig, &[], w, h, 0, 1e-3, 0, 0, 0.0, true, 25, false);

        let mid_row = 8 * ws;
        // At x = 15 (a = 0.5625 > 0.5 on strong gradient), logo mode pushes alpha upward.
        let orig_15 = mask[(mid_row + 15) * 4 + 3];
        let soft_15 = soft[(mid_row + 15) * 4 + 3];
        let legacy_15 = legacy[(mid_row + 15) * 4 + 3];
        let logo_15 = logo[(mid_row + 15) * 4 + 3];
        assert_eq!(soft_15, orig_15);
        assert_eq!(legacy_15, orig_15);
        assert!(
            logo_15 > soft_15 + 10,
            "logo mode should push a>0.5 edge alpha higher: logo={logo_15} vs soft={soft_15}"
        );

        // At x = 16 (a = 0.4375 < 0.5 on strong gradient), logo mode pushes alpha downward.
        let orig_16 = mask[(mid_row + 16) * 4 + 3];
        let logo_16 = logo[(mid_row + 16) * 4 + 3];
        assert!(
            logo_16 < orig_16.saturating_sub(10),
            "logo mode should push a<0.5 edge alpha lower: logo={logo_16} vs orig={orig_16}"
        );
    }

    #[test]
    fn band_only_feather_and_choke_preserve_definite_interiors() {
        let w = 24;
        let h = 24;
        let mut alpha = vec![0.0f32; w * h];
        for y in 6..18 {
            for x in 6..18 {
                alpha[y * w + x] = 1.0;
            }
        }
        let trimap = trimap::generate_trimap_bfs(&alpha, w, h, 2);

        let mut feathered = alpha.clone();
        blur::feather_unknown_band(&mut feathered, &trimap, w, h, 2);

        // Definite FG center and definite BG corner must stay exact.
        assert_eq!(feathered[12 * w + 12], 1.0);
        assert_eq!(feathered[0], 0.0);
        // Transition edge pixel inside unknown band must be smoothed.
        assert!(feathered[12 * w + 6] < 1.0 && feathered[12 * w + 6] > 0.0);

        let mut choked = alpha.clone();
        blur::choke_unknown_band(&mut choked, &trimap, w, h, -1);
        assert_eq!(choked[12 * w + 12], 1.0);
        assert_eq!(choked[0], 0.0);
        assert_eq!(choked[12 * w + 6], 0.0);

        // Impulse at center with radius=5 must stay strictly zero beyond ±5px (no ±9px over-blur).
        let mut impulse = vec![0.0f32; 25 * 25];
        impulse[12 * 25 + 12] = 1.0;
        let g5 = blur::gaussian_blur_3pass(&impulse, 25, 25, 5);
        assert!(g5[12 * 25 + 17] > 0.0);
        assert_eq!(g5[12 * 25 + 18], 0.0);
    }

    #[test]
    fn classic_remove_bg_cuts_white_backdrop_and_keeps_subject() {
        let w = 32u32;
        let h = 32u32;
        let ws = w as usize;
        let hs = h as usize;
        let mut rgba = make_solid_rgba(ws, hs, [255, 255, 255, 255]);
        // Red subject square with an enclosed white hole inside.
        for y in 8..24 {
            for x in 8..24 {
                let off = (y * ws + x) * 4;
                let is_hole = (13..19).contains(&x) && (13..19).contains(&y);
                if !is_hole {
                    rgba[off] = 220;
                    rgba[off + 1] = 30;
                    rgba[off + 2] = 30;
                }
            }
        }

        let keep_hole = classic_remove_bg(&rgba, w, h, 15.0, 8.0, false, 1.0);
        assert_eq!(keep_hole[3], 0);
        assert_eq!(keep_hole[(10 * ws + 10) * 4 + 3], 255);
        assert_eq!(keep_hole[(16 * ws + 16) * 4 + 3], 255);

        let drop_hole = classic_remove_bg(&rgba, w, h, 15.0, 8.0, true, 1.0);
        assert_eq!(drop_hole[(16 * ws + 16) * 4 + 3], 0);
        assert_eq!(drop_hole[(10 * ws + 10) * 4 + 3], 255);
    }

    #[test]
    fn classic_remove_bg_green_screen_despill_reduces_green_halo() {
        let w = 16u32;
        let h = 16u32;
        let ws = w as usize;
        let hs = h as usize;
        let mut rgba = make_solid_rgba(ws, hs, [0, 230, 0, 255]);
        for y in 4..12 {
            for x in 4..12 {
                let off = (y * ws + x) * 4;
                if x == 4 {
                    // 70% green screen + 30% red subject -> inside soft LAB delta-E ramp.
                    rgba[off] = 54;
                    rgba[off + 1] = 179;
                    rgba[off + 2] = 18;
                } else {
                    rgba[off] = 180;
                    rgba[off + 1] = 60;
                    rgba[off + 2] = 60;
                }
            }
        }
        let out = classic_remove_bg(&rgba, w, h, 10.0, 80.0, false, 1.0);
        assert_eq!(out[3], 0);
        let edge_off = (8 * ws + 4) * 4;
        assert!(out[edge_off + 3] < 255 && out[edge_off + 3] > 0);
        assert!(
            out[edge_off + 1] <= out[edge_off].max(out[edge_off + 2]) + 1,
            "green spill should be clamped below max(R,B): {:?}",
            &out[edge_off..edge_off + 4]
        );
    }

    #[test]
    fn magic_wand_cutout_stops_at_high_delta_e_edge() {
        let w = 20u32;
        let h = 20u32;
        let ws = w as usize;
        let hs = h as usize;
        let mut rgba = make_solid_rgba(ws, hs, [250, 250, 250, 255]);
        for y in 0..hs {
            let off = (y * ws + 10) * 4;
            rgba[off] = 15;
            rgba[off + 1] = 30;
            rgba[off + 2] = 140;
        }

        let contig = magic_wand_cutout(&rgba, w, h, 2, 10, 12.0, 4.0, true);
        assert_eq!(contig[(10 * ws + 2) * 4 + 3], 0);
        assert_eq!(contig[(10 * ws + 10) * 4 + 3], 255);
        assert_eq!(contig[(10 * ws + 15) * 4 + 3], 255);

        let global = magic_wand_cutout(&rgba, w, h, 2, 10, 12.0, 4.0, false);
        assert_eq!(global[(10 * ws + 15) * 4 + 3], 0);
        assert_eq!(global[(10 * ws + 10) * 4 + 3], 255);
    }

    #[test]
    fn zero_panics_on_empty_single_pixel_and_mismatched_inputs() {
        assert_eq!(post_process(&[], &[], 0, 0, 4, 1e-3, 20, 2), [] as [u8; 0]);
        assert_eq!(
            post_process(&[1, 2, 3, 255], &[1, 2, 3, 255], 1, 1, 4, 1e-3, 20, 2).len(),
            4
        );
        assert_eq!(
            post_process(&[1, 2], &[1, 2, 3, 4], 1, 1, 4, 1e-3, 20, 2),
            vec![1, 2]
        );
        assert_eq!(
            post_process_v2(&[], &[], &[], 0, 0, 4, 1e-3, 2, -2, 1.0, true, 20, true),
            [] as [u8; 0]
        );
        assert_eq!(decontaminate_foreground(&[], 0, 0, 1.0), [] as [u8; 0]);
        assert_eq!(
            decontaminate_foreground(&[10, 20, 30, 128], 1, 1, 1.0),
            vec![10, 20, 30, 128]
        );
        assert_eq!(
            classic_remove_bg(&[], 0, 0, 15.0, 8.0, true, 1.0),
            [] as [u8; 0]
        );
        assert_eq!(
            classic_remove_bg(&[255, 255, 255, 255], 1, 1, 15.0, 8.0, true, 1.0).len(),
            4
        );
        assert_eq!(
            magic_wand_cutout(&[], 0, 0, 0, 0, 15.0, 5.0, true),
            [] as [u8; 0]
        );
        assert_eq!(
            magic_wand_cutout(&[255, 255, 255, 255], 1, 1, 5, 5, 15.0, 5.0, true).len(),
            4
        );
        assert_eq!(blur::box_blur_separable(&[], 0, 0, 2), [] as [f32; 0]);
        assert_eq!(trimap::generate_trimap_bfs(&[], 0, 0, 4), [] as [u8; 0]);
        let mut a = vec![0.5f32];
        shared_matting::shared_matting(&mut a, &[10, 20, 30, 255], &[128], 1, 1, 2);
    }

    #[test]
    fn shared_matting_smoothly_updates_unknown_band_only() {
        let w = 16;
        let h = 16;
        let mut rgba = vec![0u8; w * h * 4];
        let mut alpha = vec![0.0f32; w * h];
        let mut trimap = vec![0u8; w * h];
        for y in 0..h {
            for x in 0..w {
                let idx = y * w + x;
                let off = idx * 4;
                if x < 6 {
                    rgba[off..off + 4].copy_from_slice(&[255, 0, 0, 255]);
                    alpha[idx] = 1.0;
                    trimap[idx] = 255;
                } else if x < 10 {
                    rgba[off..off + 4].copy_from_slice(&[128, 128, 128, 255]);
                    alpha[idx] = 0.5;
                    trimap[idx] = 128;
                } else {
                    rgba[off..off + 4].copy_from_slice(&[0, 255, 255, 255]);
                    alpha[idx] = 0.0;
                    trimap[idx] = 0;
                }
            }
        }
        shared_matting::shared_matting(&mut alpha, &rgba, &trimap, w, h, 4);
        assert_eq!(alpha[8 * w + 2], 1.0);
        assert_eq!(alpha[8 * w + 14], 0.0);
        let mid = alpha[8 * w + 8];
        assert!(
            mid > 0.3 && mid < 0.7,
            "expected blended mid alpha near 0.5, got {mid}"
        );
    }

    #[test]
    fn soft_alpha_recovers_vibrant_orange_without_black_crust() {
        let w = 8u32;
        let h = 8u32;
        // Pure white bg + soft orange watercolor (255, 190, 130) + vivid blue (40, 40, 220).
        let mut rgba = make_solid_rgba(w as usize, h as usize, [255, 255, 255, 255]);
        let orange_off = (3 * w as usize + 3) * 4;
        rgba[orange_off..orange_off + 4].copy_from_slice(&[255, 190, 130, 255]);
        let blue_off = (4 * w as usize + 4) * 4;
        rgba[blue_off..blue_off + 4].copy_from_slice(&[40, 40, 220, 255]);

        // Linear-RGB GEGL Color-to-Alpha: (255,190,130) -> lin [1.0, 0.515, 0.223],
        // a_min = 0.777, unmixed orange ~= (255, 165, 0) with alpha ~= 197 (at tol=2, soft=0).
        let out = soft_alpha_remove_bg(&rgba, w, h, 2.0, 0.0, 1);
        assert_eq!(out[3], 0);
        assert!(out[orange_off] >= 250, "R={}", out[orange_off]);
        assert!(
            (158..=172).contains(&out[orange_off + 1]),
            "G={}",
            out[orange_off + 1]
        );
        assert!(out[orange_off + 2] <= 5, "B={}", out[orange_off + 2]);
        assert!(
            (190..=205).contains(&out[orange_off + 3]),
            "A={}",
            out[orange_off + 3]
        );
        assert!(out[blue_off + 2] >= 215);
        assert!(out[blue_off + 3] >= 245);
    }

    #[test]
    fn soft_alpha_linear_rgb_exact_smooth_and_protects_interior_whites() {
        // 50% linear blend of red [1,0,0] + white [1,1,1] = sRGB (255, 188, 188).
        let mut blend_img = make_solid_rgba(8, 8, [255, 255, 255, 255]);
        let mid_off = (4 * 8 + 4) * 4;
        blend_img[mid_off..mid_off + 4].copy_from_slice(&[255, 188, 188, 255]);
        let out_exact = soft_alpha_remove_bg(&blend_img, 8, 8, 0.0, 0.0, 1);
        assert!(
            (124..=130).contains(&out_exact[mid_off + 3]),
            "expected ~50% linear alpha (127), got {}",
            out_exact[mid_off + 3]
        );
        assert_eq!(out_exact[mid_off], 255);
        assert!(out_exact[mid_off + 1] <= 3, "G={}", out_exact[mid_off + 1]);
        assert!(out_exact[mid_off + 2] <= 3, "B={}", out_exact[mid_off + 2]);

        // Continuity across tol=4.0 (a_min=0.04): zero step discontinuity jump.
        let mut sweep = make_solid_rgba(16, 1, [255, 255, 255, 255]);
        // sRGB 249 (lin ~0.95 -> a_min~0.05), 250 (lin ~0.956 -> a_min~0.044), 251 (a_min~0.036).
        sweep[4..8].copy_from_slice(&[251, 251, 251, 255]);
        sweep[8..12].copy_from_slice(&[250, 250, 250, 255]);
        sweep[12..16].copy_from_slice(&[249, 249, 249, 255]);
        let out_sweep = soft_alpha_remove_bg(&sweep, 16, 1, 4.0, 8.0, 1);
        let a_below = out_sweep[7];
        let a_just_above = out_sweep[11];
        assert_eq!(a_below, 0);
        assert!(
            a_just_above <= 4,
            "discontinuous knee detected right above tol: {a_just_above}"
        );

        // Cream sweep (242, 236, 224) in auto mode uses border color instead of pure white.
        let cream = make_solid_rgba(8, 8, [242, 236, 224, 255]);
        let cream_out = soft_alpha_remove_bg(&cream, 8, 8, 4.0, 8.0, 0);
        assert_eq!(cream_out[3], 0);

        // Protect interior whites: enclosed white center inside solid saffron/green box stays opaque.
        let mut box_img = make_solid_rgba(16, 16, [255, 255, 255, 255]);
        for y in 4..12 {
            for x in 4..12 {
                let off = (y * 16 + x) * 4;
                let border = x == 4 || x == 11 || y == 4 || y == 11;
                if border {
                    box_img[off..off + 4].copy_from_slice(&[220, 40, 20, 255]);
                }
            }
        }
        let protected = soft_alpha_remove_bg_v2(&box_img, 16, 16, 4.0, 8.0, 1, true, 0.5);
        assert_eq!(protected[3], 0, "exterior white must be removed");
        assert_eq!(
            protected[(8 * 16 + 8) * 4 + 3],
            255,
            "enclosed interior white must stay opaque"
        );
        let global = soft_alpha_remove_bg_v2(&box_img, 16, 16, 4.0, 8.0, 1, false, 0.5);
        assert_eq!(global[(8 * 16 + 8) * 4 + 3], 0);
    }

    #[test]
    fn classic_remove_bg_unmixes_aa_fringe_and_wand_guards_legal_alpha() {
        // White backdrop + solid red square with 1-px white-blended AA fringe (234,120,120)
        // whose delta-E (~56) exceeds t_high (18 + 8 = 26).
        let w = 20u32;
        let h = 20u32;
        let ws = w as usize;
        let mut rgba = make_solid_rgba(ws, h as usize, [255, 255, 255, 255]);
        for y in 6..14 {
            for x in 6..14 {
                let off = (y * ws + x) * 4;
                if x == 6 || x == 13 || y == 6 || y == 13 {
                    rgba[off..off + 4].copy_from_slice(&[234, 120, 120, 255]);
                } else {
                    rgba[off..off + 4].copy_from_slice(&[220, 30, 30, 255]);
                }
            }
        }
        let out = classic_remove_bg(&rgba, w, h, 18.0, 8.0, false, 1.0);
        let fringe_off = (10 * ws + 6) * 4;
        assert!(
            out[fringe_off + 3] < 230 && out[fringe_off + 3] > 150,
            "AA fringe pixel should be unmixed to translucent alpha, got {}",
            out[fringe_off + 3]
        );
        assert!(
            out[fringe_off + 1] < 40,
            "white rim should be unmixed away from G, got {}",
            out[fringe_off + 1]
        );
        assert_eq!(out[(10 * ws + 10) * 4 + 3], 255);

        // Despill=0.5 should apply linearly (not quadratic 0.25) on residual green spill.
        // Pixel [150, 200, 100] keeps green > max(R, B) after linear unmixing against [0, 230, 0].
        let mut gs = make_solid_rgba(12, 12, [0, 230, 0, 255]);
        for y in 4..8 {
            for x in 4..8 {
                let off = (y * 12 + x) * 4;
                gs[off..off + 4].copy_from_slice(&[150, 200, 100, 255]);
            }
        }
        let half = classic_remove_bg(&gs, 12, 12, 10.0, 80.0, false, 0.5);
        let full = classic_remove_bg(&gs, 12, 12, 10.0, 80.0, false, 1.0);
        let none = classic_remove_bg(&gs, 12, 12, 10.0, 80.0, false, 0.0);
        let mid_g = (5 * 12 + 4) * 4 + 1;
        assert!(
            half[mid_g] < none[mid_g] && half[mid_g] > full[mid_g],
            "expected monotonic despill none={} > half={} > full={}",
            none[mid_g],
            half[mid_g],
            full[mid_g]
        );

        // Magic wand min_legal_alpha guard prevents dropping colored soft pixel below legal alpha.
        let mut wand_img = make_solid_rgba(8, 8, [255, 255, 255, 255]);
        let soft_off = (4 * 8 + 4) * 4;
        wand_img[soft_off..soft_off + 4].copy_from_slice(&[255, 100, 100, 255]);
        let wand_out = magic_wand_cutout(&wand_img, 8, 8, 0, 0, 1.0, 90.0, false);
        assert!(
            wand_out[soft_off + 3] >= 180,
            "wand must respect min_legal_alpha floor, got {}",
            wand_out[soft_off + 3]
        );
    }

    #[test]
    fn guided_filter_forces_subsample_one_for_small_radius_and_v3_preserves_rgb() {
        // Vertical 1-px red/blue stripe pattern: subsample=4 would inflate r=2 to r=4 and smear it.
        let w = 32;
        let h = 32;
        let mut gr = vec![0.0f32; w * h];
        let gg = vec![0.0f32; w * h];
        let mut gb = vec![0.0f32; w * h];
        let mut input = vec![0.0f32; w * h];
        for y in 0..h {
            for x in 0..w {
                let idx = y * w + x;
                let left = x < 16;
                gr[idx] = if left { 1.0 } else { 0.0 };
                gb[idx] = if left { 0.0 } else { 1.0 };
                input[idx] = if left { 1.0 } else { 0.0 };
            }
        }
        let s1 =
            color_guided_filter::fast_color_guided_filter(&gr, &gg, &gb, &input, w, h, 2, 1e-5, 1);
        let s4 =
            color_guided_filter::fast_color_guided_filter(&gr, &gg, &gb, &input, w, h, 2, 1e-5, 4);
        assert_eq!(s1, s4, "radius < 4 must ignore subsample > 1");

        // post_process_v3 with preserve_rgb=true keeps mask_rgba RGB and falls back on alpha==0.
        let orig = make_solid_rgba(8, 8, [0, 220, 0, 255]);
        let mut mask = make_solid_rgba(8, 8, [0, 0, 0, 0]);
        let fg_off = (4 * 8 + 4) * 4;
        mask[fg_off..fg_off + 4].copy_from_slice(&[180, 60, 60, 200]);
        let mut lock = vec![0u8; 64];
        lock[0] = 2; // Keep-brush on originally transparent pixel must use original_rgba RGB.
        let preserved = post_process_v3(
            &mask, &orig, &lock, 8, 8, 0, 1e-4, 0, 0, 1.0, false, 12, false, true,
        );
        assert_eq!(&preserved[fg_off..fg_off + 3], &[180, 60, 60]);
        assert_eq!(&preserved[0..4], &[0, 220, 0, 255]);
    }

    #[test]
    fn decontaminate_reduces_bright_backdrop_halo_on_backlit_edge() {
        let w = 24u32;
        let h = 16u32;
        let ws = w as usize;
        let mut rgba = vec![0u8; ws * h as usize * 4];
        for y in 0..h as usize {
            for x in 0..ws {
                let off = (y * ws + x) * 4;
                if x < 10 {
                    // Dark brown hair core.
                    rgba[off..off + 4].copy_from_slice(&[40, 25, 18, 255]);
                } else if x == 10 {
                    // Backlit slight-halo pixel with u8 alpha=254 (0.996 >= old 0.995 skip).
                    rgba[off..off + 4].copy_from_slice(&[130, 120, 115, 254]);
                } else if x == 11 {
                    // 50% hair blended with white sky.
                    rgba[off..off + 4].copy_from_slice(&[148, 140, 136, 128]);
                } else {
                    rgba[off..off + 4].copy_from_slice(&[255, 255, 255, 0]);
                }
            }
        }
        let out = decontaminate_foreground(&rgba, w, h, 1.0);
        let hair_off = (8 * ws + 11) * 4;
        assert!(
            out[hair_off] + 40 < rgba[hair_off]
                && out[hair_off + 1] + 40 < rgba[hair_off + 1]
                && out[hair_off + 2] + 40 < rgba[hair_off + 2],
            "expected strong white-halo reduction on strand edge: before={:?} after={:?}",
            &rgba[hair_off..hair_off + 4],
            &out[hair_off..hair_off + 4]
        );
        let rim_off = (8 * ws + 10) * 4;
        assert!(
            out[rim_off] < rgba[rim_off],
            "alpha=254 backlit edge pixel should be decontaminated: before={} after={}",
            rgba[rim_off],
            out[rim_off]
        );
        assert_eq!(
            &out[(8 * ws + 4) * 4..(8 * ws + 4) * 4 + 4],
            &[40, 25, 18, 255]
        );
    }

    #[test]
    fn scharr_rgb_is_immune_to_distant_specular_highlight() {
        let w = 24;
        let h = 16;
        let mut gr = vec![0.0f32; w * h];
        let mut gg = vec![0.0f32; w * h];
        let mut gb = vec![0.0f32; w * h];
        let mut alpha = vec![0.0f32; w * h];
        for y in 0..h {
            for x in 0..w {
                let idx = y * w + x;
                // Isoluminant-ish red/green step edge at x=12.
                if x < 12 {
                    gr[idx] = 0.85;
                    gg[idx] = 0.05;
                    alpha[idx] = 0.65;
                } else {
                    gr[idx] = 0.05;
                    gg[idx] = 0.85;
                    alpha[idx] = 0.35;
                }
            }
        }
        let mut without_spike = alpha.clone();
        edge_refine::refine_edges_scharr_rgb(&mut without_spike, &gr, &gg, &gb, w, h, 0.1);
        // Single bright specular spike in far corner must not suppress the edge at x=12.
        gr[2 * w + 2] = 1.0;
        gg[2 * w + 2] = 1.0;
        gb[2 * w + 2] = 1.0;
        edge_refine::refine_edges_scharr_rgb(&mut alpha, &gr, &gg, &gb, w, h, 0.1);
        assert_eq!(
            alpha[8 * w + 11].to_bits(),
            without_spike[8 * w + 11].to_bits()
        );
        assert_eq!(
            alpha[8 * w + 12].to_bits(),
            without_spike[8 * w + 12].to_bits()
        );
        assert!(
            alpha[8 * w + 11] > 0.72,
            "edge snapping suppressed by distant highlight: {}",
            alpha[8 * w + 11]
        );
        assert!(
            alpha[8 * w + 12] < 0.28,
            "edge snapping suppressed by distant highlight: {}",
            alpha[8 * w + 12]
        );
    }

    #[test]
    fn analyze_backdrop_routes_soft_alpha_classic_and_ai() {
        let w = 24u32;
        let h = 24u32;
        // White + bright orange/green art borders -> Soft Alpha (0.0).
        let mut art = make_solid_rgba(w as usize, h as usize, [255, 255, 255, 255]);
        for y in 0..8 {
            for x in 0..w as usize {
                let off = (y * w as usize + x) * 4;
                art[off..off + 4].copy_from_slice(&[255, 130, 30, 255]);
            }
        }
        for y in 16..h as usize {
            for x in 0..w as usize {
                let off = (y * w as usize + x) * 4;
                art[off..off + 4].copy_from_slice(&[20, 200, 50, 255]);
            }
        }
        assert_eq!(analyze_backdrop(&art, w, h)[0], 0.0);

        // Uniform green screen -> Classic (1.0).
        let green = make_solid_rgba(w as usize, h as usize, [20, 210, 40, 255]);
        assert_eq!(analyze_backdrop(&green, w, h)[0], 1.0);

        // White-wall portrait (pure white border + shaded photographic subject) -> AI (2.0).
        let pw = 48u32;
        let ph = 48u32;
        let mut portrait = make_solid_rgba(pw as usize, ph as usize, [252, 252, 252, 255]);
        for y in 8..40 {
            for x in 12..36 {
                let off = (y * pw as usize + x) * 4;
                #[allow(clippy::cast_possible_truncation)]
                {
                    let red = (120 + (x * 7 + y * 5) % 100) as u8;
                    let green = (80 + (x * 9 + y * 3) % 90) as u8;
                    let blue = (60 + (x * 11 + y * 7) % 85) as u8;
                    portrait[off..off + 4].copy_from_slice(&[red, green, blue, 255]);
                }
            }
        }
        assert_eq!(analyze_backdrop(&portrait, pw, ph)[0], 2.0);

        // Busy textured border -> AI (2.0).
        let mut photo = vec![0u8; (w * h * 4) as usize];
        for y in 0..h as usize {
            for x in 0..w as usize {
                let off = (y * w as usize + x) * 4;
                #[allow(clippy::cast_possible_truncation)]
                {
                    photo[off] = ((x * 53 + y * 97) % 256) as u8;
                    photo[off + 1] = ((x * 131 + y * 29) % 256) as u8;
                    photo[off + 2] = ((x * 17 + y * 173) % 256) as u8;
                    photo[off + 3] = 255;
                }
            }
        }
        assert_eq!(analyze_backdrop(&photo, w, h)[0], 2.0);
    }
}
