//! Safe magic-byte image format sniffing and minimal PNG chunk / JPEG APP segment stripping.

const PNG_SIG: &[u8; 8] = b"\x89PNG\r\n\x1a\n";

/// Detected container format based solely on leading magic bytes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageFormat {
    Png,
    Jpeg,
    Gif,
    Webp,
    Bmp,
    Tiff,
    Ico,
    Avif,
    Jxl,
    Svg,
    Unknown,
}

impl ImageFormat {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Jpeg => "jpeg",
            Self::Gif => "gif",
            Self::Webp => "webp",
            Self::Bmp => "bmp",
            Self::Tiff => "tiff",
            Self::Ico => "ico",
            Self::Avif => "avif",
            Self::Jxl => "jxl",
            Self::Svg => "svg",
            Self::Unknown => "unknown",
        }
    }
}

/// Sniffs image container format from leading magic bytes without trusting extensions.
#[must_use]
pub fn sniff_format(bytes: &[u8]) -> ImageFormat {
    if bytes.len() >= 8 && &bytes[..8] == PNG_SIG {
        return ImageFormat::Png;
    }
    if bytes.len() >= 3 && bytes[0] == 0xff && bytes[1] == 0xd8 && bytes[2] == 0xff {
        return ImageFormat::Jpeg;
    }
    if bytes.len() >= 6 && (&bytes[..6] == b"GIF87a" || &bytes[..6] == b"GIF89a") {
        return ImageFormat::Gif;
    }
    if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return ImageFormat::Webp;
    }
    if bytes.len() >= 2 && &bytes[..2] == b"BM" {
        return ImageFormat::Bmp;
    }
    if bytes.len() >= 4 && (&bytes[..4] == b"II*\0" || &bytes[..4] == b"MM\0*") {
        return ImageFormat::Tiff;
    }
    if bytes.len() >= 4 && bytes[..4] == [0x00, 0x00, 0x01, 0x00] {
        return ImageFormat::Ico;
    }
    if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" {
        let brand = &bytes[8..12];
        if matches!(brand, b"avif" | b"avis" | b"mif1" | b"heic" | b"heix") {
            return ImageFormat::Avif;
        }
    }
    if (bytes.len() >= 2 && bytes[0] == 0xff && bytes[1] == 0x0a)
        || (bytes.len() >= 12
            && bytes[..12]
                == [
                    0x00, 0x00, 0x00, 0x0c, b'J', b'X', b'L', b' ', 0x0d, 0x0a, 0x87, 0x0a,
                ])
    {
        return ImageFormat::Jxl;
    }
    // Lightweight SVG check on trimmed leading slice (<= 256 bytes).
    let prefix = &bytes[..bytes.len().min(256)];
    if let Ok(text) = std::str::from_utf8(prefix) {
        let trimmed = text.trim_start_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
        if trimmed.starts_with("<svg") || (trimmed.starts_with("<?xml") && trimmed.contains("<svg"))
        {
            return ImageFormat::Svg;
        }
    }
    ImageFormat::Unknown
}

/// Strips non-essential PNG ancillary chunks (`eXIf`, `tEXt`, `zTXt`, `iTXt`, `tIME`, etc.).
/// Keeps critical chunks (`IHDR`, `PLTE`, `IDAT`, `IEND`) and `tRNS`.
/// When `keep_color_profile` is `true`, also keeps `iCCP`, `sRGB`, `gAMA`, `cHRM`, `cICP`, `pHYs`.
/// Returns original bytes untouched on malformed/truncated input.
#[must_use]
pub fn strip_png_chunks(bytes: &[u8], keep_color_profile: bool) -> Vec<u8> {
    if bytes.len() < 8 || &bytes[..8] != PNG_SIG {
        return bytes.to_vec();
    }
    let mut out = Vec::with_capacity(bytes.len());
    out.extend_from_slice(PNG_SIG);
    let mut pos = 8usize;
    let mut saw_iend = false;

    while let Some(header_end) = pos.checked_add(8) {
        if header_end > bytes.len() {
            return bytes.to_vec();
        }
        let len = u32::from_be_bytes([bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]])
            as usize;
        let ctype = &bytes[pos + 4..header_end];
        let Some(chunk_end) = header_end.checked_add(len).and_then(|v| v.checked_add(4)) else {
            return bytes.to_vec();
        };
        if chunk_end > bytes.len() {
            return bytes.to_vec();
        }
        let is_critical = matches!(ctype, b"IHDR" | b"PLTE" | b"IDAT" | b"IEND" | b"tRNS");
        let is_color = keep_color_profile
            && matches!(
                ctype,
                b"iCCP" | b"sRGB" | b"gAMA" | b"cHRM" | b"cICP" | b"pHYs"
            );
        if is_critical || is_color {
            out.extend_from_slice(&bytes[pos..chunk_end]);
        }
        pos = chunk_end;
        if ctype == b"IEND" {
            saw_iend = true;
            break;
        }
    }

    if saw_iend {
        out
    } else {
        bytes.to_vec()
    }
}

/// Strips JPEG metadata segments (`APP1` EXIF/XMP, `COM`, non-ICC `APP2..APP15` except `APP14` Adobe).
/// Copies `SOS` and all entropy-coded scan bytes verbatim.
/// Returns original bytes untouched on malformed/truncated input.
#[must_use]
pub fn strip_jpeg_metadata(bytes: &[u8], keep_color_profile: bool) -> Vec<u8> {
    if bytes.len() < 4 || bytes[0] != 0xff || bytes[1] != 0xd8 {
        return bytes.to_vec();
    }
    let mut out = Vec::with_capacity(bytes.len());
    out.extend_from_slice(&[0xff, 0xd8]);
    let mut pos = 2usize;

    while pos < bytes.len() {
        if bytes[pos] != 0xff {
            return bytes.to_vec();
        }
        while pos < bytes.len() && bytes[pos] == 0xff {
            pos += 1;
        }
        if pos >= bytes.len() {
            break;
        }
        let marker = bytes[pos];
        pos += 1;

        // EOI
        if marker == 0xd9 {
            out.extend_from_slice(&[0xff, 0xd9]);
            return out;
        }
        // Standalone markers without length field (TEM, RST0..7, SOI)
        if marker == 0x01 || (0xd0..=0xd7).contains(&marker) || marker == 0xd8 {
            out.extend_from_slice(&[0xff, marker]);
            continue;
        }
        // SOS starts entropy-coded data — copy verbatim to EOF.
        if marker == 0xda {
            out.extend_from_slice(&[0xff, marker]);
            out.extend_from_slice(&bytes[pos..]);
            return out;
        }
        if pos + 2 > bytes.len() {
            return bytes.to_vec();
        }
        let seg_len = usize::from(u16::from_be_bytes([bytes[pos], bytes[pos + 1]]));
        if seg_len < 2 {
            return bytes.to_vec();
        }
        let Some(seg_end) = pos.checked_add(seg_len) else {
            return bytes.to_vec();
        };
        if seg_end > bytes.len() {
            return bytes.to_vec();
        }
        let payload = &bytes[pos + 2..seg_end];
        let is_icc = marker == 0xe2 && payload.starts_with(b"ICC_PROFILE\0");
        let strip = marker == 0xfe // COM
            || marker == 0xe1 // APP1 (EXIF / XMP)
            || ((0xe2..=0xef).contains(&marker) && marker != 0xee && !(keep_color_profile && is_icc));

        if !strip {
            out.extend_from_slice(&[0xff, marker]);
            out.extend_from_slice(&bytes[pos..seg_end]);
        }
        pos = seg_end;
    }

    out
}

/// Dispatches metadata stripping based on magic bytes.
#[must_use]
pub fn strip_metadata(bytes: &[u8], keep_color_profile: bool) -> Vec<u8> {
    match sniff_format(bytes) {
        ImageFormat::Png => strip_png_chunks(bytes, keep_color_profile),
        ImageFormat::Jpeg => strip_jpeg_metadata(bytes, keep_color_profile),
        _ => bytes.to_vec(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::png_deflate::crc32_update;

    fn make_chunk(ctype: [u8; 4], data: &[u8]) -> Vec<u8> {
        let mut c = Vec::with_capacity(12 + data.len());
        #[allow(clippy::cast_possible_truncation)]
        c.extend_from_slice(&(data.len() as u32).to_be_bytes());
        c.extend_from_slice(&ctype);
        c.extend_from_slice(data);
        let crc = !crc32_update(crc32_update(0xffff_ffff, &ctype), data);
        c.extend_from_slice(&crc.to_be_bytes());
        c
    }

    #[test]
    fn sniffs_supported_formats_and_short_buffers() {
        assert_eq!(sniff_format(&[]), ImageFormat::Unknown);
        assert_eq!(sniff_format(b"\x89PNG\r\n\x1a\n"), ImageFormat::Png);
        assert_eq!(sniff_format(&[0xff, 0xd8, 0xff, 0xe0]), ImageFormat::Jpeg);
        assert_eq!(sniff_format(b"RIFF1234WEBP"), ImageFormat::Webp);
        assert_eq!(sniff_format(b"\0\0\0\x1cftypavif"), ImageFormat::Avif);
        assert_eq!(sniff_format(&[0xff, 0x0a, 0x00]), ImageFormat::Jxl);
        assert_eq!(sniff_format(b"GIF89a"), ImageFormat::Gif);
        assert_eq!(sniff_format(b"  <svg xmlns=\"x\"/>"), ImageFormat::Svg);
    }

    #[test]
    fn strips_png_text_and_exif_chunks_cleanly() {
        let mut png = Vec::from(PNG_SIG.as_slice());
        png.extend_from_slice(&make_chunk(*b"IHDR", &[0; 13]));
        png.extend_from_slice(&make_chunk(*b"tEXt", b"Author\0Secret"));
        png.extend_from_slice(&make_chunk(*b"eXIf", b"Exif\0\0GPS"));
        png.extend_from_slice(&make_chunk(*b"sRGB", &[0]));
        png.extend_from_slice(&make_chunk(*b"IDAT", b"abc"));
        png.extend_from_slice(&make_chunk(*b"IEND", &[]));

        let stripped_all = strip_png_chunks(&png, false);
        assert!(!stripped_all
            .windows(4)
            .any(|w| w == b"tEXt" || w == b"eXIf" || w == b"sRGB"));
        assert!(stripped_all.windows(4).any(|w| w == b"IDAT"));

        let stripped_safe = strip_png_chunks(&png, true);
        assert!(!stripped_safe
            .windows(4)
            .any(|w| w == b"tEXt" || w == b"eXIf"));
        assert!(stripped_safe.windows(4).any(|w| w == b"sRGB"));
    }

    #[test]
    fn strips_jpeg_exif_and_com_preserving_scan_and_optional_icc() {
        let mut jpg = vec![0xff, 0xd8];
        // APP1 EXIF
        jpg.extend_from_slice(&[0xff, 0xe1, 0x00, 0x08]);
        jpg.extend_from_slice(b"Exif\0\0");
        // APP2 ICC
        jpg.extend_from_slice(&[0xff, 0xe2, 0x00, 0x10]);
        jpg.extend_from_slice(b"ICC_PROFILE\0\x01\x01");
        // COM
        jpg.extend_from_slice(&[0xff, 0xfe, 0x00, 0x05, b'h', b'i', b'!']);
        // SOS + scan + EOI
        jpg.extend_from_slice(&[0xff, 0xda, 0x00, 0x04, 0x01, 0x00, 0xaa, 0xbb, 0xff, 0xd9]);

        let all = strip_jpeg_metadata(&jpg, false);
        assert!(!all.windows(4).any(|w| w == b"Exif"));
        assert!(!all.windows(11).any(|w| w == b"ICC_PROFILE"));
        assert!(all.ends_with(&[0xff, 0xda, 0x00, 0x04, 0x01, 0x00, 0xaa, 0xbb, 0xff, 0xd9]));

        let safe = strip_jpeg_metadata(&jpg, true);
        assert!(!safe.windows(4).any(|w| w == b"Exif"));
        assert!(safe.windows(11).any(|w| w == b"ICC_PROFILE"));
    }
}
