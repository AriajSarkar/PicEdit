//! Pure-Rust PNG bitstream encoder supporting color types 0 (Gray), 2 (RGB),
//! 3 (Indexed `PLTE` + `tRNS`), 4 (Gray+A), and 6 (RGBA) with bit depths 1/2/4/8,
//! optional alpha-zero RGB clearing, lossless auto-reductions, and trial-deflate scoring.

use crate::png_deflate::crc32_update;
use crate::png_filter;
use crate::quantize::{
    quantize_to_indexed, reorder_palette_luminance, reorder_palette_zeng, try_exact_indexed,
    QuantizedImage,
};

const PNG_SIG: &[u8; 8] = b"\x89PNG\r\n\x1a\n";

/// Encoding controls for `encode_png_with_options`.
#[derive(Debug, Clone, Copy)]
pub struct PngEncodeOptions {
    /// `0` = lossless (never quantize); `2..=256` = max palette size (skipped if already <=).
    pub max_colors: u32,
    /// When `true`, clears RGB channels to `0` on pixels with `alpha == 0` (visible pixels unchanged).
    pub alpha_zero: bool,
    /// Floyd-Steinberg dithering strength in `0.0..=1.0` (used only when quantizing lossily).
    pub dither_strength: f32,
    /// Effort level: `0` = fast, `1` = balanced trial-deflate, `2` = max trial-deflate.
    pub effort: u8,
}

impl Default for PngEncodeOptions {
    fn default() -> Self {
        Self {
            max_colors: 0,
            alpha_zero: true,
            dither_strength: 0.75,
            effort: 1,
        }
    }
}

/// Clears RGB channels to `(0, 0, 0)` strictly for pixels with `alpha == 0`.
/// Visible pixels (`alpha > 0`) are preserved bit-for-bit.
pub fn clear_transparent_rgb(rgba: &mut [u8]) {
    for px in rgba.as_chunks_mut::<4>().0 {
        if px[3] == 0 {
            px[0] = 0;
            px[1] = 0;
            px[2] = 0;
        }
    }
}

/// Convenience lossless/default encoder preserving the legacy `encode_rgba_to_png` signature.
#[must_use]
pub fn encode_rgba_to_png(rgba: &[u8], width: usize, height: usize) -> Vec<u8> {
    encode_png_with_options(rgba, width, height, PngEncodeOptions::default())
}

/// Encodes RGBA pixels to the smallest valid PNG among eligible lossless reductions
/// (and optional Oklab palette quantization if `opts.max_colors >= 2`).
#[must_use]
pub fn encode_png_with_options(
    rgba: &[u8],
    width: usize,
    height: usize,
    opts: PngEncodeOptions,
) -> Vec<u8> {
    let Some(npx) = width.checked_mul(height) else {
        return Vec::new();
    };
    let Some(expected_len) = npx.checked_mul(4) else {
        return Vec::new();
    };
    if npx == 0 || rgba.len() != expected_len {
        return Vec::new();
    }
    if u32::try_from(width).is_err() || u32::try_from(height).is_err() {
        return Vec::new();
    }

    let mut owned_rgba;
    let src = if opts.alpha_zero
        && rgba
            .as_chunks::<4>()
            .0
            .iter()
            .any(|p| p[3] == 0 && (p[0] | p[1] | p[2]) != 0)
    {
        owned_rgba = rgba.to_vec();
        clear_transparent_rgb(&mut owned_rgba);
        owned_rgba.as_slice()
    } else {
        rgba
    };

    // Optional lossy palette quantization: never inflate above lossless output.
    if opts.max_colors >= 2 {
        let mut q = quantize_to_indexed(
            src,
            width,
            height,
            opts.max_colors as usize,
            opts.dither_strength,
        );
        let mut best = encode_indexed_candidate(&mut q, opts.effort, true);
        if opts.effort >= 1 && q.palette.len() > 2 {
            let mut q_lum = q.clone();
            reorder_palette_luminance(&mut q_lum);
            let lum = encode_indexed_png(&q_lum, opts.effort);
            if lum.len() < best.len() {
                best = lum;
            }
        }
        // Keep lossless truecolor/gray if it happens to beat quantized (e.g. smooth linear gradients).
        let (is_opaque, is_gray) = inspect_opaque_gray(src);
        let lossless =
            encode_truecolor_or_gray(src, width, height, is_opaque, is_gray, opts.effort);
        return if lossless.len() < best.len() {
            lossless
        } else {
            best
        };
    }

    let (is_opaque, is_gray) = inspect_opaque_gray(src);

    let mut best = encode_truecolor_or_gray(src, width, height, is_opaque, is_gray, opts.effort);

    // Exact lossless indexed reduction when <= 256 unique RGBA colors exist.
    if let Some(mut exact) = try_exact_indexed(src, width, height, 256, opts.alpha_zero) {
        let zeng_png = encode_indexed_candidate(&mut exact, opts.effort, true);
        if zeng_png.len() < best.len() {
            best = zeng_png;
        }
        if opts.effort >= 1 && exact.palette.len() > 2 {
            reorder_palette_luminance(&mut exact);
            let lum_png = encode_indexed_png(&exact, opts.effort);
            if lum_png.len() < best.len() {
                best = lum_png;
            }
        }
    }

    best
}

fn inspect_opaque_gray(rgba: &[u8]) -> (bool, bool) {
    let mut is_opaque = true;
    let mut is_gray = true;
    for px in rgba.as_chunks::<4>().0 {
        if px[3] < 255 {
            is_opaque = false;
        }
        if px[0] != px[1] || px[1] != px[2] {
            is_gray = false;
        }
        if !is_opaque && !is_gray {
            break;
        }
    }
    (is_opaque, is_gray)
}

fn encode_truecolor_or_gray(
    rgba: &[u8],
    width: usize,
    height: usize,
    is_opaque: bool,
    is_gray: bool,
    effort: u8,
) -> Vec<u8> {
    if is_gray && is_opaque {
        let vals: Vec<u8> = rgba.as_chunks::<4>().0.iter().map(|p| p[0]).collect();
        let bit_depth = min_gray_bit_depth(&vals);
        let packed = if bit_depth < 8 {
            let quantized: Vec<u8> = vals
                .iter()
                .map(|&v| scale_gray_down(v, bit_depth))
                .collect();
            pack_subbyte(&quantized, width, height, bit_depth)
        } else {
            vals
        };
        let stride = packed_row_bytes(width, bit_depth);
        let trial =
            png_filter::select_best_zlib_stream(&packed, stride, height, 1, bit_depth < 8, effort);
        assemble_png(width, height, bit_depth, 0, None, None, &trial.zlib_data)
    } else if is_gray {
        let mut packed = Vec::with_capacity(width * height * 2);
        for px in rgba.as_chunks::<4>().0 {
            packed.push(px[0]);
            packed.push(px[3]);
        }
        let trial =
            png_filter::select_best_zlib_stream(&packed, width * 2, height, 2, false, effort);
        assemble_png(width, height, 8, 4, None, None, &trial.zlib_data)
    } else if is_opaque {
        let mut packed = Vec::with_capacity(width * height * 3);
        for px in rgba.as_chunks::<4>().0 {
            packed.push(px[0]);
            packed.push(px[1]);
            packed.push(px[2]);
        }
        let trial =
            png_filter::select_best_zlib_stream(&packed, width * 3, height, 3, false, effort);
        assemble_png(width, height, 8, 2, None, None, &trial.zlib_data)
    } else {
        let trial = png_filter::select_best_zlib_stream(rgba, width * 4, height, 4, false, effort);
        assemble_png(width, height, 8, 6, None, None, &trial.zlib_data)
    }
}

fn encode_indexed_candidate(img: &mut QuantizedImage, effort: u8, use_zeng: bool) -> Vec<u8> {
    if use_zeng {
        reorder_palette_zeng(img);
    }
    encode_indexed_png(img, effort)
}

fn encode_indexed_png(img: &QuantizedImage, effort: u8) -> Vec<u8> {
    let k = img.palette.len();
    let bit_depth = if k <= 2 {
        1
    } else if k <= 4 {
        2
    } else if k <= 16 {
        4
    } else {
        8
    };
    let packed = if bit_depth < 8 {
        pack_subbyte(&img.indices, img.width, img.height, bit_depth)
    } else {
        img.indices.clone()
    };
    let stride = packed_row_bytes(img.width, bit_depth);
    let mut plte = Vec::with_capacity(k * 3);
    for px in &img.palette {
        plte.push(px[0]);
        plte.push(px[1]);
        plte.push(px[2]);
    }
    let trns = img.trns_bytes();
    let trial = png_filter::select_best_zlib_stream(&packed, stride, img.height, 1, true, effort);
    assemble_png(
        img.width,
        img.height,
        bit_depth,
        3,
        Some(&plte),
        trns.as_deref(),
        &trial.zlib_data,
    )
}

#[inline]
fn min_gray_bit_depth(vals: &[u8]) -> u8 {
    if vals.iter().all(|&v| v == 0 || v == 255) {
        1
    } else if vals.iter().all(|&v| v % 85 == 0) {
        2
    } else if vals.iter().all(|&v| v % 17 == 0) {
        4
    } else {
        8
    }
}

#[inline]
fn scale_gray_down(v: u8, bit_depth: u8) -> u8 {
    match bit_depth {
        1 => u8::from(v == 255),
        2 => v / 85,
        4 => v / 17,
        _ => v,
    }
}

#[inline]
fn packed_row_bytes(width: usize, bit_depth: u8) -> usize {
    (width * usize::from(bit_depth)).div_ceil(8)
}

/// Packs 1-, 2-, or 4-bit sample values MSB-first per row with zero padding at row end.
fn pack_subbyte(values: &[u8], width: usize, height: usize, bit_depth: u8) -> Vec<u8> {
    let row_bytes = packed_row_bytes(width, bit_depth);
    let mut out = vec![0u8; row_bytes * height];
    let per_byte = 8 / usize::from(bit_depth);
    let mask = (1u8 << bit_depth) - 1;
    for y in 0..height {
        let src_row = &values[y * width..(y + 1) * width];
        let dst_row = &mut out[y * row_bytes..(y + 1) * row_bytes];
        for (x, &v) in src_row.iter().enumerate() {
            let byte_idx = x / per_byte;
            let shift = (per_byte - 1 - (x % per_byte)) * usize::from(bit_depth);
            dst_row[byte_idx] |= (v & mask) << shift;
        }
    }
    out
}

fn assemble_png(
    width: usize,
    height: usize,
    bit_depth: u8,
    color_type: u8,
    plte: Option<&[u8]>,
    trns: Option<&[u8]>,
    idat: &[u8],
) -> Vec<u8> {
    let extra = plte.map_or(0, |p| 12 + p.len()) + trns.map_or(0, |t| 12 + t.len());
    let mut png = Vec::with_capacity(8 + 25 + extra + 12 + idat.len() + 12);
    png.extend_from_slice(PNG_SIG);

    let mut ihdr = [0u8; 13];
    #[allow(clippy::cast_possible_truncation)]
    {
        ihdr[0..4].copy_from_slice(&(width as u32).to_be_bytes());
        ihdr[4..8].copy_from_slice(&(height as u32).to_be_bytes());
    }
    ihdr[8] = bit_depth;
    ihdr[9] = color_type;
    ihdr[10] = 0; // deflate
    ihdr[11] = 0; // adaptive filtering
    ihdr[12] = 0; // non-interlaced
    write_chunk(&mut png, *b"IHDR", &ihdr);

    if let Some(p) = plte {
        write_chunk(&mut png, *b"PLTE", p);
    }
    if let Some(t) = trns {
        write_chunk(&mut png, *b"tRNS", t);
    }
    write_chunk(&mut png, *b"IDAT", idat);
    write_chunk(&mut png, *b"IEND", &[]);
    png
}

fn write_chunk(out: &mut Vec<u8>, chunk_type: [u8; 4], data: &[u8]) {
    #[allow(clippy::cast_possible_truncation)]
    let len = data.len() as u32;
    out.extend_from_slice(&len.to_be_bytes());
    out.extend_from_slice(&chunk_type);
    out.extend_from_slice(data);
    let crc = !crc32_update(crc32_update(0xffff_ffff, &chunk_type), data);
    out.extend_from_slice(&crc.to_be_bytes());
}

#[cfg(test)]
struct TestPngMeta<'a> {
    color_type: u8,
    bit_depth: u8,
    width: usize,
    height: usize,
    stride: usize,
    plte: &'a [[u8; 3]],
    trns: &'a [u8],
}

#[cfg(test)]
fn unpack_test_pixels(meta: &TestPngMeta<'_>, raw: &[u8]) -> Result<Vec<u8>, &'static str> {
    let TestPngMeta {
        color_type,
        bit_depth,
        width,
        height,
        stride,
        plte,
        trns,
    } = *meta;
    let mut rgba = Vec::with_capacity(width * height * 4);
    match color_type {
        0 => {
            if bit_depth == 8 {
                for &v in raw {
                    rgba.extend_from_slice(&[v, v, v, 255]);
                }
            } else {
                let per_byte = 8 / usize::from(bit_depth);
                let mask = (1u8 << bit_depth) - 1;
                let mult = match bit_depth {
                    1 => 255u8,
                    2 => 85,
                    4 => 17,
                    _ => return Err("bad gray depth"),
                };
                for y in 0..height {
                    let row = &raw[y * stride..(y + 1) * stride];
                    for x in 0..width {
                        let shift = (per_byte - 1 - (x % per_byte)) * usize::from(bit_depth);
                        let v = ((row[x / per_byte] >> shift) & mask) * mult;
                        rgba.extend_from_slice(&[v, v, v, 255]);
                    }
                }
            }
        }
        2 => {
            for px in raw.as_chunks::<3>().0 {
                rgba.extend_from_slice(&[px[0], px[1], px[2], 255]);
            }
        }
        3 => {
            if bit_depth == 8 {
                for y in 0..height {
                    let row = &raw[y * stride..(y + 1) * stride];
                    for &byte in &row[..width] {
                        let idx = usize::from(byte);
                        let rgb = plte[idx];
                        let a = trns.get(idx).copied().unwrap_or(255);
                        rgba.extend_from_slice(&[rgb[0], rgb[1], rgb[2], a]);
                    }
                }
            } else {
                let per_byte = 8 / usize::from(bit_depth);
                let mask = (1u8 << bit_depth) - 1;
                for y in 0..height {
                    let row = &raw[y * stride..(y + 1) * stride];
                    for x in 0..width {
                        let shift = (per_byte - 1 - (x % per_byte)) * usize::from(bit_depth);
                        let idx = usize::from((row[x / per_byte] >> shift) & mask);
                        let rgb = plte[idx];
                        let a = trns.get(idx).copied().unwrap_or(255);
                        rgba.extend_from_slice(&[rgb[0], rgb[1], rgb[2], a]);
                    }
                }
            }
        }
        4 => {
            for px in raw.as_chunks::<2>().0 {
                rgba.extend_from_slice(&[px[0], px[0], px[0], px[1]]);
            }
        }
        6 => rgba.extend_from_slice(raw),
        _ => return Err("unsupported color type"),
    }
    Ok(rgba)
}

#[cfg(test)]
pub(crate) fn decode_png_to_rgba_for_test(
    png: &[u8],
) -> Result<(usize, usize, u8, u8, Vec<u8>), &'static str> {
    if png.len() < 8 || &png[..8] != PNG_SIG {
        return Err("bad png signature");
    }
    let mut pos = 8usize;
    let mut width = 0usize;
    let mut height = 0usize;
    let mut bit_depth = 0u8;
    let mut color_type = 0u8;
    let mut plte: Vec<[u8; 3]> = Vec::new();
    let mut trns: Vec<u8> = Vec::new();
    let mut idat: Vec<u8> = Vec::new();
    let mut seen_iend = false;

    while pos + 12 <= png.len() {
        let len = u32::from_be_bytes([png[pos], png[pos + 1], png[pos + 2], png[pos + 3]]) as usize;
        let ctype = &png[pos + 4..pos + 8];
        let data_start = pos + 8;
        let data_end = data_start + len;
        if data_end + 4 > png.len() {
            return Err("truncated chunk");
        }
        let data = &png[data_start..data_end];
        let expected_crc = u32::from_be_bytes([
            png[data_end],
            png[data_end + 1],
            png[data_end + 2],
            png[data_end + 3],
        ]);
        let actual_crc = !crc32_update(crc32_update(0xffff_ffff, ctype), data);
        if actual_crc != expected_crc {
            return Err("chunk crc mismatch");
        }
        match ctype {
            b"IHDR" => {
                if data.len() != 13 {
                    return Err("bad IHDR len");
                }
                width = u32::from_be_bytes([data[0], data[1], data[2], data[3]]) as usize;
                height = u32::from_be_bytes([data[4], data[5], data[6], data[7]]) as usize;
                bit_depth = data[8];
                color_type = data[9];
            }
            b"PLTE" => {
                for rgb in data.as_chunks::<3>().0 {
                    plte.push(*rgb);
                }
            }
            b"tRNS" => trns.extend_from_slice(data),
            b"IDAT" => idat.extend_from_slice(data),
            b"IEND" => {
                seen_iend = true;
                break;
            }
            _ => {}
        }
        pos = data_end + 4;
    }
    if !seen_iend {
        return Err("missing IEND");
    }

    let inflated = crate::png_deflate::inflate_zlib_for_test(&idat)?;
    let spp = match color_type {
        0 | 3 => 1usize,
        2 => 3usize,
        4 => 2usize,
        6 => 4usize,
        _ => return Err("unsupported color type"),
    };
    let stride = (width * spp * usize::from(bit_depth)).div_ceil(8);
    let bpp = (spp * usize::from(bit_depth)).div_ceil(8).max(1);
    let raw = png_filter::unfilter_scanlines_for_test(&inflated, stride, height, bpp)?;
    let meta = TestPngMeta {
        color_type,
        bit_depth,
        width,
        height,
        stride,
        plte: &plte,
        trns: &trns,
    };
    let rgba = unpack_test_pixels(&meta, &raw)?;
    Ok((width, height, bit_depth, color_type, rgba))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lossless_round_trips_all_color_types_and_bit_depths() {
        // 1) 1-bit Gray (only 0 and 255)
        let mut g1 = Vec::new();
        for y in 0..8 {
            for x in 0..16 {
                let v = if (x + y) % 2 == 0 { 0u8 } else { 255 };
                g1.extend_from_slice(&[v, v, v, 255]);
            }
        }
        let png = encode_rgba_to_png(&g1, 16, 8);
        let (w, h, bd, ct, rt) = decode_png_to_rgba_for_test(&png).unwrap();
        assert_eq!((w, h, bd, ct), (16, 8, 1, 0));
        assert_eq!(rt, g1);

        // 2) 2-bit Gray (0, 85, 170, 255)
        let mut g2 = Vec::new();
        for i in 0..64 {
            let v = [0u8, 85, 170, 255][i % 4];
            g2.extend_from_slice(&[v, v, v, 255]);
        }
        let png = encode_rgba_to_png(&g2, 8, 8);
        let (_, _, bd, ct, rt) = decode_png_to_rgba_for_test(&png).unwrap();
        assert_eq!((bd, ct), (2, 0));
        assert_eq!(rt, g2);

        // 3) 4-bit Gray (multiples of 17)
        let mut g4 = Vec::new();
        for i in 0..64u8 {
            let v = (i % 16) * 17;
            g4.extend_from_slice(&[v, v, v, 255]);
        }
        let png = encode_rgba_to_png(&g4, 8, 8);
        let (_, _, bd, ct, rt) = decode_png_to_rgba_for_test(&png).unwrap();
        assert_eq!((bd, ct), (4, 0));
        assert_eq!(rt, g4);

        // 4) 8-bit Gray+Alpha (type 4) with > 256 unique (gray, alpha) pairs
        let mut ga2 = vec![0u8; 32 * 16 * 4];
        for (idx, px) in ga2.as_chunks_mut::<4>().0.iter_mut().enumerate() {
            #[allow(clippy::cast_possible_truncation)]
            let g = (idx % 256) as u8;
            #[allow(clippy::cast_possible_truncation)]
            let a = ((idx / 2) % 255 + 1) as u8;
            px.copy_from_slice(&[g, g, g, a]);
        }
        let png = encode_rgba_to_png(&ga2, 32, 16);
        let (_, _, bd, ct, rt) = decode_png_to_rgba_for_test(&png).unwrap();
        assert_eq!((bd, ct), (8, 4));
        assert_eq!(rt, ga2);

        // 5) Indexed 4-bit with tRNS (type 3, bit depth 4) on 64x64 swatches
        let mut pal = Vec::with_capacity(64 * 64 * 4);
        let swatches = [
            [255u8, 0, 0, 255],
            [0, 128, 255, 255],
            [32, 200, 64, 255],
            [255, 220, 0, 128],
            [0, 0, 0, 0],
        ];
        for y in 0..64 {
            for x in 0..64 {
                let s = swatches[(x / 4 + y / 4) % swatches.len()];
                pal.extend_from_slice(&s);
            }
        }
        let png = encode_rgba_to_png(&pal, 64, 64);
        let (_, _, bd, ct, rt) = decode_png_to_rgba_for_test(&png).unwrap();
        assert_eq!(ct, 3);
        assert_eq!(bd, 4);
        assert_eq!(rt, pal);

        // 6) RGB (type 2) with > 256 unique opaque colors
        let mut rgb = Vec::with_capacity(32 * 32 * 4);
        for y in 0..32u32 {
            for x in 0..32u32 {
                #[allow(clippy::cast_possible_truncation)]
                rgb.extend_from_slice(&[
                    (x * 8) as u8,
                    (y * 8) as u8,
                    ((x * 5 + y * 3) % 256) as u8,
                    255,
                ]);
            }
        }
        let png = encode_rgba_to_png(&rgb, 32, 32);
        let (_, _, bd, ct, rt) = decode_png_to_rgba_for_test(&png).unwrap();
        assert_eq!((bd, ct), (8, 2));
        assert_eq!(rt, rgb);

        // 7) RGBA (type 6) with > 256 unique translucent colors
        let mut rgba = rgb.clone();
        for (i, px) in rgba.as_chunks_mut::<4>().0.iter_mut().enumerate() {
            #[allow(clippy::cast_possible_truncation)]
            {
                px[3] = ((i % 254) + 1) as u8;
            }
        }
        let png = encode_rgba_to_png(&rgba, 32, 32);
        let (_, _, bd, ct, rt) = decode_png_to_rgba_for_test(&png).unwrap();
        assert_eq!((bd, ct), (8, 6));
        assert_eq!(rt, rgba);
    }

    #[test]
    fn alpha_zero_clearing_preserves_visible_pixels_and_shrinks() {
        let w = 32usize;
        let h = 16usize;
        let mut rgba = Vec::with_capacity(w * h * 4);
        for y in 0..h {
            for x in 0..w {
                if x < 16 {
                    // Hidden noisy RGB under alpha = 0.
                    #[allow(clippy::cast_possible_truncation)]
                    rgba.extend_from_slice(&[
                        (x * 17) as u8,
                        (y * 19) as u8,
                        ((x * y * 7) % 256) as u8,
                        0,
                    ]);
                } else {
                    #[allow(clippy::cast_possible_truncation)]
                    rgba.extend_from_slice(&[
                        200,
                        100,
                        (x * 5) as u8,
                        if y % 2 == 0 { 255 } else { 180 },
                    ]);
                }
            }
        }
        let cleared = encode_png_with_options(
            &rgba,
            w,
            h,
            PngEncodeOptions {
                alpha_zero: true,
                ..Default::default()
            },
        );
        let kept = encode_png_with_options(
            &rgba,
            w,
            h,
            PngEncodeOptions {
                alpha_zero: false,
                ..Default::default()
            },
        );
        assert!(cleared.len() <= kept.len());

        let (_, _, _, _, rt) = decode_png_to_rgba_for_test(&cleared).unwrap();
        for i in 0..w * h {
            if rgba[i * 4 + 3] == 0 {
                assert_eq!(&rt[i * 4..i * 4 + 4], &[0, 0, 0, 0]);
            } else {
                assert_eq!(&rt[i * 4..i * 4 + 4], &rgba[i * 4..i * 4 + 4]);
            }
        }
    }

    #[test]
    fn safety_empty_1x1_and_bad_dims() {
        assert_eq!(encode_rgba_to_png(&[], 0, 0), [] as [u8; 0]);
        assert_eq!(encode_rgba_to_png(&[1, 2, 3], 1, 1), [] as [u8; 0]);
        assert_eq!(
            encode_rgba_to_png(&[1, 2, 3, 4], usize::MAX, 2),
            [] as [u8; 0]
        );

        let one = [10u8, 20, 30, 255];
        let png = encode_rgba_to_png(&one, 1, 1);
        let (w, h, _, _, rt) = decode_png_to_rgba_for_test(&png).unwrap();
        assert_eq!((w, h), (1, 1));
        assert_eq!(rt, one);
    }
}
