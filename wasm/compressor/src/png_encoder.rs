/// Pure-Rust PNG Encoder for WASM
///
/// Owns the entire PNG bitstream: IHDR → IDAT (filtered+deflated) → IEND
/// Uses our own optimal filter selection (png_filter.rs) instead of browser
/// canvas.convertToBlob which makes no filter decisions at all.
///
/// Supported modes:
///   - RGBA (color type 6, bit depth 8) for full-color images with alpha
///   - RGB  (color type 2, bit depth 8) for fully opaque images (smaller)
///
/// Pipeline:
///   1. Detect if image is fully opaque → use RGB mode for smaller output
///   2. Apply per-row filter selection (our 4-strategy voting system)
///   3. Build filtered scanline stream with filter-type prefix bytes
///   4. Deflate with miniz_oxide (level 6 — good balance of speed/ratio)
///   5. Wrap in PNG chunk structure with correct CRC-32

use crate::png_filter;

// ── CRC-32 ─────────────────────────────────────────────────────────────────

const fn make_crc_table() -> [u32; 256] {
    let mut table = [0u32; 256];
    let mut n = 0usize;
    while n < 256 {
        let mut c = n as u32;
        let mut k = 0;
        while k < 8 {
            if c & 1 != 0 {
                c = 0xedb88320u32 ^ (c >> 1);
            } else {
                c >>= 1;
            }
            k += 1;
        }
        table[n] = c;
        n += 1;
    }
    table
}

static CRC_TABLE: [u32; 256] = make_crc_table();

fn crc32(data: &[u8]) -> u32 {
    let mut crc = 0xffffffff_u32;
    for &b in data {
        crc = CRC_TABLE[((crc ^ b as u32) & 0xff) as usize] ^ (crc >> 8);
    }
    crc ^ 0xffffffff_u32
}

// ── Chunk writers ──────────────────────────────────────────────────────────

fn write_u32_be(out: &mut Vec<u8>, v: u32) {
    out.extend_from_slice(&v.to_be_bytes());
}

fn write_chunk(out: &mut Vec<u8>, chunk_type: &[u8; 4], data: &[u8]) {
    write_u32_be(out, data.len() as u32);
    out.extend_from_slice(chunk_type);
    out.extend_from_slice(data);
    // CRC covers type + data
    let mut crc_input = Vec::with_capacity(4 + data.len());
    crc_input.extend_from_slice(chunk_type);
    crc_input.extend_from_slice(data);
    write_u32_be(out, crc32(&crc_input));
}

// ── Public API ────────────────────────────────────────────────────────────

/// Encode RGBA pixels to a PNG byte stream using optimal per-row filter selection.
///
/// `rgba`: raw RGBA pixel data, `width * height * 4` bytes, row-major
/// Returns the complete PNG file as bytes.
pub fn encode_rgba_to_png(rgba: &[u8], width: usize, height: usize) -> Vec<u8> {
    let npx = width * height;
    if npx == 0 || rgba.len() != npx * 4 {
        return Vec::new();
    }

    // Check if fully opaque → use RGB mode (25% smaller)
    let fully_opaque = rgba.chunks(4).all(|px| px[3] == 255);
    let color_type: u8 = if fully_opaque { 2 } else { 6 }; // 2=RGB, 6=RGBA
    let channels = if fully_opaque { 3 } else { 4 };

    // ── Build filtered scanline stream ─────────────────────────────────────
    // Pre-convert all rows to the output colorspace first, then score filters
    // on the actual bytes we'll write (important: bpp affects Sub/Paeth offsets).
    let stride_in = width * 4; // input always RGBA
    let stride_out = width * channels; // output RGB or RGBA

    let out_rows: Vec<Vec<u8>> = (0..height)
        .map(|y| {
            let in_row = &rgba[y * stride_in..(y + 1) * stride_in];
            if fully_opaque {
                in_row.chunks(4).flat_map(|px| [px[0], px[1], px[2]]).collect()
            } else {
                in_row.to_vec()
            }
        })
        .collect();

    // Flatten converted rows into a contiguous buffer for filter scoring
    let out_data: Vec<u8> = out_rows.iter().flatten().copied().collect();
    let filter_choices = png_filter::select_optimal_filters(&out_data, width, height, channels);

    let mut raw_rows: Vec<u8> = Vec::with_capacity(height * (1 + stride_out));

    for y in 0..height {
        let row_out = &out_rows[y];
        let prev_out = if y > 0 { Some(out_rows[y - 1].as_slice()) } else { None };

        let filter_type = filter_choices[y];

        // Apply filter with correct bpp for this colorspace
        let filtered = crate::png_filter::apply_filter(row_out, prev_out, filter_type, channels);

        // Each row: 1-byte filter type prefix + filtered scanline bytes
        raw_rows.push(filter_type);
        raw_rows.extend_from_slice(&filtered);
    }

    // ── Deflate (zlib) the filtered stream ────────────────────────────────
    let compressed = deflate_zlib(&raw_rows);

    // ── Build PNG file ─────────────────────────────────────────────────────
    let mut png = Vec::with_capacity(8 + 25 + 12 + compressed.len() + 12);

    // PNG signature
    png.extend_from_slice(b"\x89PNG\r\n\x1a\n");

    // IHDR chunk: 13 bytes fixed
    let mut ihdr = [0u8; 13];
    ihdr[0..4].copy_from_slice(&(width as u32).to_be_bytes());
    ihdr[4..8].copy_from_slice(&(height as u32).to_be_bytes());
    ihdr[8] = 8;           // bit depth
    ihdr[9] = color_type;  // 2=RGB or 6=RGBA
    ihdr[10] = 0;          // compression method (always 0)
    ihdr[11] = 0;          // filter method (always 0)
    ihdr[12] = 0;          // interlace (none)
    write_chunk(&mut png, b"IHDR", &ihdr);

    // IDAT chunk: compressed image data
    write_chunk(&mut png, b"IDAT", &compressed);

    // IEND chunk: no data
    write_chunk(&mut png, b"IEND", &[]);

    png
}

// ── zlib deflate wrapper ───────────────────────────────────────────────────

/// Compress `data` as a zlib stream using miniz_oxide at level 6.
/// Returns: 2-byte zlib header + deflate data + 4-byte Adler-32 checksum.
fn deflate_zlib(data: &[u8]) -> Vec<u8> {
    use miniz_oxide::deflate::{CompressionLevel, compress_to_vec_zlib};

    // deflate level 6 = good compression, reasonable speed in WASM
    compress_to_vec_zlib(data, CompressionLevel::DefaultLevel as u8)
}
