//! Grayscale conversion, area-average downscaling, separable blur, and morphology.

use std::collections::VecDeque;

/// Single-channel 8-bit grayscale image.
#[derive(Clone, Debug)]
pub struct GrayImage {
    pub width: usize,
    pub height: usize,
    pub data: Vec<u8>,
}

impl GrayImage {
    #[must_use]
    pub fn filled(width: usize, height: usize, value: u8) -> Self {
        Self {
            width,
            height,
            data: vec![value; width.saturating_mul(height)],
        }
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.width == 0
            || self.height == 0
            || self.data.len() != self.width.saturating_mul(self.height)
    }

    #[must_use]
    pub fn get_clamped(&self, x: isize, y: isize) -> u8 {
        if self.is_empty() {
            return 0;
        }
        let max_x = self.width.saturating_sub(1);
        let max_y = self.height.saturating_sub(1);
        let cx = usize::try_from(x.max(0)).unwrap_or(0).min(max_x);
        let cy = usize::try_from(y.max(0)).unwrap_or(0).min(max_y);
        self.data[cy * self.width + cx]
    }
}

/// Checked RGBA byte length for `width * height * 4`.
#[must_use]
pub fn rgba_len(width: usize, height: usize) -> Option<usize> {
    width.checked_mul(height)?.checked_mul(4)
}

/// BT.709 integer luminance conversion matching `PicEdit`'s converter crate.
#[must_use]
pub const fn luma_bt709(r: u8, g: u8, b: u8) -> u8 {
    let y = (54 * r as u32 + 183 * g as u32 + 19 * b as u32 + 128) >> 8;
    #[allow(clippy::cast_possible_truncation)] // Weighted sum + rounding fits 0..=255.
    {
        y as u8
    }
}

/// Converts RGBA pixels into a downscaled BT.709 grayscale working image via box area averaging.
/// Returns `(image, scale_x, scale_y)` mapping working coordinates back to source pixels.
#[must_use]
pub fn downscale_rgba_to_gray(
    rgba: &[u8],
    width: usize,
    height: usize,
    max_side: usize,
) -> (GrayImage, f32, f32) {
    let Some(expected) = rgba_len(width, height) else {
        return (GrayImage::filled(0, 0, 0), 1.0, 1.0);
    };
    if width == 0 || height == 0 || max_side == 0 || rgba.len() < expected {
        return (GrayImage::filled(0, 0, 0), 1.0, 1.0);
    }

    let longest = width.max(height);
    if longest <= max_side {
        let mut data = Vec::with_capacity(width * height);
        for chunk in rgba[..expected].as_chunks::<4>().0 {
            data.push(luma_bt709(chunk[0], chunk[1], chunk[2]));
        }
        return (
            GrayImage {
                width,
                height,
                data,
            },
            1.0,
            1.0,
        );
    }

    let (dst_w, dst_h) = target_dims(width, height, max_side);
    let mut data = vec![0_u8; dst_w * dst_h];
    for dy in 0..dst_h {
        let y0 = dy * height / dst_h;
        let y1 = ((dy + 1) * height / dst_h).max(y0 + 1).min(height);
        for dx in 0..dst_w {
            let x0 = dx * width / dst_w;
            let x1 = ((dx + 1) * width / dst_w).max(x0 + 1).min(width);
            let mut sum = 0_u64;
            let mut count = 0_u64;
            for sy in y0..y1 {
                let row = sy * width;
                for sx in x0..x1 {
                    let off = (row + sx) * 4;
                    sum += u64::from(luma_bt709(rgba[off], rgba[off + 1], rgba[off + 2]));
                    count += 1;
                }
            }
            #[allow(clippy::cast_possible_truncation)] // Mean of u8 samples stays in 0..=255.
            {
                data[dy * dst_w + dx] = ((sum + count / 2) / count.max(1)) as u8;
            }
        }
    }

    #[allow(clippy::cast_precision_loss)]
    let sx = width as f32 / dst_w as f32;
    #[allow(clippy::cast_precision_loss)]
    let sy = height as f32 / dst_h as f32;
    (
        GrayImage {
            width: dst_w,
            height: dst_h,
            data,
        },
        sx,
        sy,
    )
}

/// Computes a downscaled chroma (`max(R,G,B) - min(R,G,B)`) map for low-luminance-contrast passes.
#[must_use]
pub fn downscale_rgba_to_chroma(
    rgba: &[u8],
    width: usize,
    height: usize,
    dst_w: usize,
    dst_h: usize,
) -> GrayImage {
    let Some(expected) = rgba_len(width, height) else {
        return GrayImage::filled(0, 0, 0);
    };
    if width == 0 || height == 0 || dst_w == 0 || dst_h == 0 || rgba.len() < expected {
        return GrayImage::filled(0, 0, 0);
    }

    let mut data = vec![0_u8; dst_w * dst_h];
    for dy in 0..dst_h {
        let y0 = dy * height / dst_h;
        let y1 = ((dy + 1) * height / dst_h).max(y0 + 1).min(height);
        for dx in 0..dst_w {
            let x0 = dx * width / dst_w;
            let x1 = ((dx + 1) * width / dst_w).max(x0 + 1).min(width);
            let mut sum = 0_u64;
            let mut count = 0_u64;
            for sy in y0..y1 {
                let row = sy * width;
                for sx in x0..x1 {
                    let off = (row + sx) * 4;
                    let r = rgba[off];
                    let g = rgba[off + 1];
                    let b = rgba[off + 2];
                    let chroma = r.max(g).max(b) - r.min(g).min(b);
                    sum += u64::from(chroma);
                    count += 1;
                }
            }
            #[allow(clippy::cast_possible_truncation)]
            {
                data[dy * dst_w + dx] = ((sum + count / 2) / count.max(1)) as u8;
            }
        }
    }

    GrayImage {
        width: dst_w,
        height: dst_h,
        data,
    }
}

/// Computes target `(dst_w, dst_h)` keeping aspect ratio within `max_side`.
#[must_use]
pub fn target_dims(width: usize, height: usize, max_side: usize) -> (usize, usize) {
    let longest = width.max(height);
    if longest <= max_side || longest == 0 {
        return (width, height);
    }
    if width >= height {
        let dst_h = (height.saturating_mul(max_side) + longest / 2) / longest;
        (max_side.max(1), dst_h.max(1))
    } else {
        let dst_w = (width.saturating_mul(max_side) + longest / 2) / longest;
        (dst_w.max(1), max_side.max(1))
    }
}

/// Separable 5×5 Gaussian blur using integer weights `[1, 4, 6, 4, 1] / 16`.
#[must_use]
pub fn gaussian_blur_5x5(src: &GrayImage) -> GrayImage {
    if src.is_empty() {
        return src.clone();
    }
    let w = src.width;
    let h = src.height;
    let mut temp = vec![0_u8; w * h];
    let mut out = vec![0_u8; w * h];

    let max_x = w - 1;
    for y in 0..h {
        let row = y * w;
        for x in 0..w {
            let p0 = u32::from(src.data[row + x.saturating_sub(2)]);
            let p1 = u32::from(src.data[row + x.saturating_sub(1)]);
            let p2 = u32::from(src.data[row + x]);
            let p3 = u32::from(src.data[row + (x + 1).min(max_x)]);
            let p4 = u32::from(src.data[row + (x + 2).min(max_x)]);
            #[allow(clippy::cast_possible_truncation)]
            {
                temp[row + x] = ((p0 + 4 * p1 + 6 * p2 + 4 * p3 + p4 + 8) >> 4) as u8;
            }
        }
    }

    let max_y = h - 1;
    for y in 0..h {
        let r0 = y.saturating_sub(2) * w;
        let r1 = y.saturating_sub(1) * w;
        let r2 = y * w;
        let r3 = (y + 1).min(max_y) * w;
        let r4 = (y + 2).min(max_y) * w;
        for x in 0..w {
            let v = u32::from(temp[r0 + x])
                + 4 * u32::from(temp[r1 + x])
                + 6 * u32::from(temp[r2 + x])
                + 4 * u32::from(temp[r3 + x])
                + u32::from(temp[r4 + x]);
            #[allow(clippy::cast_possible_truncation)]
            {
                out[r2 + x] = ((v + 8) >> 4) as u8;
            }
        }
    }

    GrayImage {
        width: w,
        height: h,
        data: out,
    }
}

/// Separable grayscale dilation in `O(W * H)` independent of `radius`.
#[must_use]
pub fn morph_dilate(src: &GrayImage, radius: usize) -> GrayImage {
    morph_extrema(src, radius, true)
}

/// Separable grayscale erosion in `O(W * H)` independent of `radius`.
#[must_use]
pub fn morph_erode(src: &GrayImage, radius: usize) -> GrayImage {
    morph_extrema(src, radius, false)
}

/// Morphological closing (dilation followed by erosion) to suppress dark printed text inside pages.
#[must_use]
pub fn morph_close(src: &GrayImage, radius: usize) -> GrayImage {
    if radius == 0 || src.is_empty() {
        return src.clone();
    }
    morph_erode(&morph_dilate(src, radius), radius)
}

/// Morphological opening (erosion followed by dilation).
#[must_use]
pub fn morph_open(src: &GrayImage, radius: usize) -> GrayImage {
    if radius == 0 || src.is_empty() {
        return src.clone();
    }
    morph_dilate(&morph_erode(src, radius), radius)
}

/// 3×3 binary dilation to bridge 1–2 px gaps in edge maps.
#[must_use]
pub fn dilate_binary_3x3(mask: &[u8], width: usize, height: usize) -> Vec<u8> {
    if width == 0 || height == 0 || mask.len() != width.saturating_mul(height) {
        return Vec::new();
    }
    let mut out = vec![0_u8; mask.len()];
    let max_x = width - 1;
    let max_y = height - 1;
    for y in 0..height {
        let y0 = y.saturating_sub(1);
        let y1 = (y + 1).min(max_y);
        for x in 0..width {
            let x0 = x.saturating_sub(1);
            let x1 = (x + 1).min(max_x);
            let mut hit = 0_u8;
            'scan: for ny in y0..=y1 {
                let row = ny * width;
                for nx in x0..=x1 {
                    if mask[row + nx] != 0 {
                        hit = 255;
                        break 'scan;
                    }
                }
            }
            out[y * width + x] = hit;
        }
    }
    out
}

fn morph_extrema(src: &GrayImage, radius: usize, is_max: bool) -> GrayImage {
    if radius == 0 || src.is_empty() {
        return src.clone();
    }
    let w = src.width;
    let h = src.height;
    let mut temp = vec![0_u8; w * h];
    let mut out = vec![0_u8; w * h];
    let mut dq: VecDeque<usize> = VecDeque::with_capacity(radius * 2 + 2);
    let mut line = Vec::with_capacity(w.max(h));

    for y in 0..h {
        let row = y * w;
        slide_1d(
            &src.data[row..row + w],
            &mut temp[row..row + w],
            radius,
            is_max,
            &mut dq,
        );
    }

    let mut col_out = vec![0_u8; h];
    for x in 0..w {
        line.clear();
        for y in 0..h {
            line.push(temp[y * w + x]);
        }
        slide_1d(&line, &mut col_out, radius, is_max, &mut dq);
        for y in 0..h {
            out[y * w + x] = col_out[y];
        }
    }

    GrayImage {
        width: w,
        height: h,
        data: out,
    }
}

fn slide_1d(
    input: &[u8],
    output: &mut [u8],
    radius: usize,
    is_max: bool,
    dq: &mut VecDeque<usize>,
) {
    let n = input.len();
    if n == 0 {
        return;
    }
    dq.clear();

    let push = |dq: &mut VecDeque<usize>, idx: usize| {
        let val = input[idx];
        while let Some(&back) = dq.back() {
            let pop = if is_max {
                input[back] <= val
            } else {
                input[back] >= val
            };
            if pop {
                dq.pop_back();
            } else {
                break;
            }
        }
        dq.push_back(idx);
    };

    let init_end = radius.min(n - 1);
    for i in 0..=init_end {
        push(dq, i);
    }

    for (i, slot) in output.iter_mut().enumerate().take(n) {
        let right = i + radius;
        if i > 0 && right < n {
            push(dq, right);
        }
        let left = i.saturating_sub(radius);
        while let Some(&front) = dq.front() {
            if front < left {
                dq.pop_front();
            } else {
                break;
            }
        }
        *slot = dq.front().map_or(input[i], |&idx| input[idx]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn downscale_and_blur_preserve_bounds_and_constant_image() {
        let rgba = vec![120_u8; 40 * 20 * 4];
        let (gray, sx, sy) = downscale_rgba_to_gray(&rgba, 40, 20, 20);
        assert_eq!((gray.width, gray.height), (20, 10));
        assert!((sx - 2.0).abs() < 1e-4 && (sy - 2.0).abs() < 1e-4);
        let blurred = gaussian_blur_5x5(&gray);
        assert!(blurred.data.iter().all(|&v| v == luma_bt709(120, 120, 120)));

        let closed = morph_close(&gray, 3);
        assert_eq!(closed.data, gray.data);
    }

    #[test]
    fn empty_and_zero_inputs_do_not_panic() {
        let (empty, _, _) = downscale_rgba_to_gray(&[], 0, 0, 320);
        assert!(empty.is_empty());
        assert!(gaussian_blur_5x5(&empty).is_empty());
        assert!(morph_close(&empty, 2).is_empty());
        assert!(morph_open(&empty, 2).is_empty());
        assert_eq!(dilate_binary_3x3(&[], 0, 0).len(), 0);
    }
}
