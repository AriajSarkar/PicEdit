//! PNG per-row filter selection with hoisted scratch buffers (zero per-row allocation)
//! and trial-deflate candidate scoring across `All None/Sub/Up/Avg/Paeth`, `MinSum`,
//! `Entropy`, `BigEnt`, and `AdaptiveVote` strategies.

use crate::png_deflate;

/// PNG filter selection strategies.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FilterStrategy {
    AllNone,
    AllSub,
    AllUp,
    AllAvg,
    AllPaeth,
    MinSum,
    Entropy,
    BigEnt,
    AdaptiveVote,
}

/// Reusable scratch buffers hoisted outside row loops (prevents per-row 256 KiB allocs).
pub struct FilterScratch {
    row_bufs: [Vec<u8>; 5],
    bigram_counts: Vec<u32>,
    bigram_touched: Vec<usize>,
    bigram_seen: Vec<u64>,
}

impl FilterScratch {
    #[must_use]
    pub fn new(stride: usize) -> Self {
        Self {
            row_bufs: std::array::from_fn(|_| vec![0u8; stride]),
            bigram_counts: vec![0u32; 65_536],
            bigram_touched: Vec::with_capacity(stride),
            bigram_seen: vec![0u64; 1_024],
        }
    }

    fn ensure_stride(&mut self, stride: usize) {
        for buf in &mut self.row_bufs {
            if buf.len() != stride {
                buf.resize(stride, 0);
            }
        }
    }
}

/// Paeth predictor per PNG spec §9.4.
#[inline]
#[must_use]
pub fn paeth_predictor(a: u8, b: u8, c: u8) -> u8 {
    let p = i16::from(a) + i16::from(b) - i16::from(c);
    let pa = (p - i16::from(a)).unsigned_abs();
    let pb = (p - i16::from(b)).unsigned_abs();
    let pc = (p - i16::from(c)).unsigned_abs();
    if pa <= pb && pa <= pc {
        a
    } else if pb <= pc {
        b
    } else {
        c
    }
}

/// Applies PNG filter `filter_type` (`0..=4`) into caller-supplied `out` (`out.len() == row.len()`).
pub fn apply_filter_into(
    row: &[u8],
    prev_row: Option<&[u8]>,
    filter_type: u8,
    bpp: usize,
    out: &mut [u8],
) {
    let n = row.len();
    debug_assert_eq!(out.len(), n);
    let step = bpp.max(1);
    match filter_type {
        1 => {
            for (i, dst) in out.iter_mut().enumerate() {
                let a = if i >= step { row[i - step] } else { 0 };
                *dst = row[i].wrapping_sub(a);
            }
        }
        2 => {
            if let Some(prev) = prev_row {
                for i in 0..n {
                    out[i] = row[i].wrapping_sub(prev[i]);
                }
            } else {
                out.copy_from_slice(row);
            }
        }
        3 => {
            for (i, dst) in out.iter_mut().enumerate() {
                let a = if i >= step { row[i - step] } else { 0 };
                let b = prev_row.map_or(0, |p| p[i]);
                #[allow(clippy::cast_possible_truncation)]
                let avg = u16::midpoint(u16::from(a), u16::from(b)) as u8;
                *dst = row[i].wrapping_sub(avg);
            }
        }
        4 => {
            for (i, dst) in out.iter_mut().enumerate() {
                let a = if i >= step { row[i - step] } else { 0 };
                let b = prev_row.map_or(0, |p| p[i]);
                let c = if i >= step {
                    prev_row.map_or(0, |p| p[i - step])
                } else {
                    0
                };
                *dst = row[i].wrapping_sub(paeth_predictor(a, b, c));
            }
        }
        _ => out.copy_from_slice(row),
    }
}

/// Builds a filtered PNG scanline stream (`[filter_type, filtered_bytes...]` per row)
/// for the requested strategy using hoisted scratch buffers.
pub fn build_filtered_stream(
    data: &[u8],
    stride: usize,
    height: usize,
    bpp: usize,
    strategy: FilterStrategy,
    scratch: &mut FilterScratch,
    out: &mut Vec<u8>,
) -> Vec<u8> {
    out.clear();
    out.reserve(height.saturating_mul(stride.saturating_add(1)));
    scratch.ensure_stride(stride);
    let mut filters = vec![0u8; height];

    for (y, filter_slot) in filters.iter_mut().enumerate() {
        let start = y * stride;
        let row = &data[start..start + stride];
        let prev = if y > 0 {
            Some(&data[start - stride..start])
        } else {
            None
        };

        let chosen = match strategy {
            FilterStrategy::AllNone => 0,
            FilterStrategy::AllSub => 1,
            FilterStrategy::AllUp => 2,
            FilterStrategy::AllAvg => 3,
            FilterStrategy::AllPaeth => 4,
            FilterStrategy::MinSum => {
                for f in 0..5u8 {
                    apply_filter_into(row, prev, f, bpp, &mut scratch.row_bufs[usize::from(f)]);
                }
                (0..5u8)
                    .min_by_key(|&f| sum_abs(&scratch.row_bufs[usize::from(f)]))
                    .unwrap_or(0)
            }
            FilterStrategy::Entropy => {
                for f in 0..5u8 {
                    apply_filter_into(row, prev, f, bpp, &mut scratch.row_bufs[usize::from(f)]);
                }
                pick_min_f32(&core::array::from_fn(|f| {
                    byte_entropy(&scratch.row_bufs[f])
                }))
            }
            FilterStrategy::BigEnt => {
                for f in 0..5u8 {
                    apply_filter_into(row, prev, f, bpp, &mut scratch.row_bufs[usize::from(f)]);
                }
                let scores: [f32; 5] = core::array::from_fn(|f| {
                    bigram_entropy(
                        &scratch.row_bufs[f],
                        &mut scratch.bigram_counts,
                        &mut scratch.bigram_touched,
                    )
                });
                pick_min_f32(&scores)
            }
            FilterStrategy::AdaptiveVote => choose_adaptive_vote(row, prev, bpp, scratch),
        };

        *filter_slot = chosen;
        out.push(chosen);
        let chosen_idx = usize::from(chosen);
        match strategy {
            FilterStrategy::AllNone
            | FilterStrategy::AllSub
            | FilterStrategy::AllUp
            | FilterStrategy::AllAvg
            | FilterStrategy::AllPaeth => {
                apply_filter_into(row, prev, chosen, bpp, &mut scratch.row_bufs[chosen_idx]);
            }
            _ => {}
        }
        out.extend_from_slice(&scratch.row_bufs[chosen_idx]);
    }

    filters
}

/// Legacy compatible API: selects optimal per-row filters using 4-strategy voting.
#[must_use]
pub fn select_optimal_filters(data: &[u8], w: usize, h: usize, channels: usize) -> Vec<u8> {
    let Some(stride) = w.checked_mul(channels) else {
        return vec![0u8; h];
    };
    let Some(expected) = stride.checked_mul(h) else {
        return vec![0u8; h];
    };
    if stride == 0 || h == 0 || data.len() != expected {
        return vec![0u8; h];
    }
    let mut scratch = FilterScratch::new(stride);
    let mut filters = vec![0u8; h];
    for (y, slot) in filters.iter_mut().enumerate() {
        let start = y * stride;
        let row = &data[start..start + stride];
        let prev = if y > 0 {
            Some(&data[start - stride..start])
        } else {
            None
        };
        *slot = choose_adaptive_vote(row, prev, channels, &mut scratch);
    }
    filters
}

/// Result of trial-deflate filter selection.
pub struct TrialFilterResult {
    pub strategy: FilterStrategy,
    pub zlib_data: Vec<u8>,
    pub filters: Vec<u8>,
}

/// Evaluates candidate filter strategies via real deflate compression and returns the smallest.
///
/// `effort`:
/// - `0` (fast): tries `AllNone` + `AdaptiveVote` (plus `AllPaeth` for RGB/RGBA)
/// - `1` (balanced): tries `AllNone`, `AllSub`, `AllUp`, `AllAvg`, `AllPaeth`, `MinSum`, `AdaptiveVote`
/// - `2` (max): adds `Entropy` and `BigEnt` with deeper LZ77 search
#[must_use]
pub fn select_best_zlib_stream(
    data: &[u8],
    stride: usize,
    height: usize,
    bpp: usize,
    is_indexed_or_subbyte: bool,
    effort: u8,
) -> TrialFilterResult {
    let strategies: &[FilterStrategy] = match (effort, is_indexed_or_subbyte) {
        (0, true) => &[FilterStrategy::AllNone],
        (0, false) => &[
            FilterStrategy::AllNone,
            FilterStrategy::AllPaeth,
            FilterStrategy::MinSum,
        ],
        (1, true) => &[
            FilterStrategy::AllNone,
            FilterStrategy::AllSub,
            FilterStrategy::AllUp,
            FilterStrategy::MinSum,
        ],
        (1, false) => &[
            FilterStrategy::AllNone,
            FilterStrategy::AllSub,
            FilterStrategy::AllUp,
            FilterStrategy::AllAvg,
            FilterStrategy::AllPaeth,
            FilterStrategy::MinSum,
            FilterStrategy::AdaptiveVote,
        ],
        (_, _) => &[
            FilterStrategy::AllNone,
            FilterStrategy::AllSub,
            FilterStrategy::AllUp,
            FilterStrategy::AllAvg,
            FilterStrategy::AllPaeth,
            FilterStrategy::MinSum,
            FilterStrategy::Entropy,
            FilterStrategy::BigEnt,
            FilterStrategy::AdaptiveVote,
        ],
    };

    let mut scratch = FilterScratch::new(stride);
    let mut filtered = Vec::with_capacity(height.saturating_mul(stride.saturating_add(1)));
    let mut seen_filters: Vec<Vec<u8>> = Vec::with_capacity(strategies.len());
    let mut best: Option<TrialFilterResult> = None;

    for &strategy in strategies {
        let filters = build_filtered_stream(
            data,
            stride,
            height,
            bpp,
            strategy,
            &mut scratch,
            &mut filtered,
        );
        if seen_filters.iter().any(|prev| prev == &filters) {
            continue;
        }
        seen_filters.push(filters.clone());

        let zlib_data = png_deflate::compress_zlib(&filtered, effort);
        let is_better = best
            .as_ref()
            .is_none_or(|cur| zlib_data.len() < cur.zlib_data.len());
        if is_better {
            best = Some(TrialFilterResult {
                strategy,
                zlib_data,
                filters,
            });
        }
    }

    best.unwrap_or_else(|| TrialFilterResult {
        strategy: FilterStrategy::AllNone,
        zlib_data: png_deflate::compress_zlib(&[], effort),
        filters: vec![0u8; height],
    })
}

fn choose_adaptive_vote(
    row: &[u8],
    prev_row: Option<&[u8]>,
    bpp: usize,
    scratch: &mut FilterScratch,
) -> u8 {
    for f in 0..5u8 {
        apply_filter_into(row, prev_row, f, bpp, &mut scratch.row_bufs[usize::from(f)]);
    }
    let mut votes = [0u32; 5];

    // 1) MinSum
    let sums: [u64; 5] = core::array::from_fn(|f| sum_abs(&scratch.row_bufs[f]));
    let min_sum = sums.iter().copied().min().unwrap_or(0);
    for (f, &s) in sums.iter().enumerate() {
        if s == min_sum {
            votes[f] += 1;
        }
    }

    // 2) Byte Shannon entropy
    let entropies: [f32; 5] = core::array::from_fn(|f| byte_entropy(&scratch.row_bufs[f]));
    let min_ent = entropies.iter().copied().fold(f32::INFINITY, f32::min);
    for (f, &e) in entropies.iter().enumerate() {
        if (e - min_ent).abs() < 0.01 {
            votes[f] += 2;
        }
    }

    // 3) Distinct bigrams (hoisted 8 KiB bitset)
    let bigrams: [u32; 5] = core::array::from_fn(|f| {
        distinct_bigrams(
            &scratch.row_bufs[f],
            &mut scratch.bigram_seen,
            &mut scratch.bigram_touched,
        )
    });
    let min_bg = bigrams.iter().copied().min().unwrap_or(0);
    for (f, &b) in bigrams.iter().enumerate() {
        if b == min_bg {
            votes[f] += 1;
        }
    }

    // 4) Bigram Shannon entropy (hoisted 256 KiB table)
    let big_ents: [f32; 5] = core::array::from_fn(|f| {
        bigram_entropy(
            &scratch.row_bufs[f],
            &mut scratch.bigram_counts,
            &mut scratch.bigram_touched,
        )
    });
    let min_bg_ent = big_ents.iter().copied().fold(f32::INFINITY, f32::min);
    for (f, &e) in big_ents.iter().enumerate() {
        if (e - min_bg_ent).abs() < 0.01 {
            votes[f] += 2;
        }
    }

    votes
        .iter()
        .enumerate()
        .max_by(|(fa, va), (fb, vb)| va.cmp(vb).then_with(|| sums[*fb].cmp(&sums[*fa])))
        .map_or(0, |(f, _)| {
            #[allow(clippy::cast_possible_truncation)]
            {
                f as u8
            }
        })
}

#[inline]
fn pick_min_f32(vals: &[f32; 5]) -> u8 {
    vals.iter()
        .enumerate()
        .min_by(|a, b| a.1.total_cmp(b.1))
        .map_or(0, |(i, _)| {
            #[allow(clippy::cast_possible_truncation)]
            {
                i as u8
            }
        })
}

#[inline]
fn sum_abs(data: &[u8]) -> u64 {
    data.iter()
        .map(|&b| {
            #[allow(clippy::cast_possible_wrap)]
            let s = b as i8;
            u64::from(s.unsigned_abs())
        })
        .sum()
}

fn byte_entropy(data: &[u8]) -> f32 {
    if data.is_empty() {
        return 0.0;
    }
    let mut counts = [0u32; 256];
    for &b in data {
        counts[usize::from(b)] += 1;
    }
    #[allow(clippy::cast_precision_loss)]
    let n = data.len() as f32;
    let mut entropy = 0.0f32;
    for &c in &counts {
        if c > 0 {
            #[allow(clippy::cast_precision_loss)]
            let p = c as f32 / n;
            entropy -= p * p.log2();
        }
    }
    entropy
}

fn distinct_bigrams(data: &[u8], seen: &mut [u64], touched: &mut Vec<usize>) -> u32 {
    if data.len() < 2 {
        return 0;
    }
    touched.clear();
    let mut count = 0u32;
    for w in data.windows(2) {
        let pair = (usize::from(w[0]) << 8) | usize::from(w[1]);
        let slot = pair >> 6;
        let mask = 1u64 << (pair & 63);
        if seen[slot] & mask == 0 {
            if seen[slot] == 0 {
                touched.push(slot);
            }
            seen[slot] |= mask;
            count += 1;
        }
    }
    for &slot in touched.iter() {
        seen[slot] = 0;
    }
    count
}

fn bigram_entropy(data: &[u8], counts: &mut [u32], touched: &mut Vec<usize>) -> f32 {
    if data.len() < 2 {
        return 0.0;
    }
    touched.clear();
    for w in data.windows(2) {
        let pair = (usize::from(w[0]) << 8) | usize::from(w[1]);
        if counts[pair] == 0 {
            touched.push(pair);
        }
        counts[pair] += 1;
    }
    #[allow(clippy::cast_precision_loss)]
    let n = (data.len() - 1) as f32;
    let mut entropy = 0.0f32;
    for &pair in touched.iter() {
        #[allow(clippy::cast_precision_loss)]
        let p = counts[pair] as f32 / n;
        entropy -= p * p.log2();
        counts[pair] = 0;
    }
    entropy
}

#[cfg(test)]
pub(crate) fn unfilter_scanlines_for_test(
    filtered: &[u8],
    stride: usize,
    height: usize,
    bpp: usize,
) -> Result<Vec<u8>, &'static str> {
    if filtered.len() != height * (stride + 1) {
        return Err("filtered length mismatch");
    }
    let step = bpp.max(1);
    let mut out = vec![0u8; height * stride];
    for y in 0..height {
        let f = filtered[y * (stride + 1)];
        let src = &filtered[y * (stride + 1) + 1..(y + 1) * (stride + 1)];
        let row_start = y * stride;
        for i in 0..stride {
            let a = if i >= step {
                out[row_start + i - step]
            } else {
                0
            };
            let b = if y > 0 {
                out[row_start - stride + i]
            } else {
                0
            };
            let c = if y > 0 && i >= step {
                out[row_start - stride + i - step]
            } else {
                0
            };
            out[row_start + i] = match f {
                0 => src[i],
                1 => src[i].wrapping_add(a),
                2 => src[i].wrapping_add(b),
                #[allow(clippy::cast_possible_truncation)]
                3 => src[i].wrapping_add(u16::midpoint(u16::from(a), u16::from(b)) as u8),
                4 => src[i].wrapping_add(paeth_predictor(a, b, c)),
                _ => return Err("unknown filter type"),
            };
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_filters_round_trip_exact() {
        let w = 17;
        let h = 11;
        let bpp = 4;
        let stride = w * bpp;
        let data: Vec<u8> = (0..h * stride)
            .map(|i| {
                #[allow(clippy::cast_possible_truncation)]
                {
                    ((i * 37 + (i / stride) * 13) % 256) as u8
                }
            })
            .collect();
        let mut scratch = FilterScratch::new(stride);
        let mut filtered = Vec::new();
        for strategy in [
            FilterStrategy::AllNone,
            FilterStrategy::AllSub,
            FilterStrategy::AllUp,
            FilterStrategy::AllAvg,
            FilterStrategy::AllPaeth,
            FilterStrategy::MinSum,
            FilterStrategy::Entropy,
            FilterStrategy::BigEnt,
            FilterStrategy::AdaptiveVote,
        ] {
            let _ =
                build_filtered_stream(&data, stride, h, bpp, strategy, &mut scratch, &mut filtered);
            let rt = unfilter_scanlines_for_test(&filtered, stride, h, bpp).unwrap();
            assert_eq!(rt, data, "round-trip failed for {strategy:?}");
        }
    }

    #[test]
    fn trial_deflate_picks_valid_smallest_stream() {
        // Horizontal ramp: Sub should beat None heavily.
        let w = 64usize;
        let h = 32usize;
        let bpp = 3usize;
        let stride = w * bpp;
        let mut data = Vec::with_capacity(h * stride);
        for _y in 0..h {
            for x in 0..w {
                #[allow(clippy::cast_possible_truncation)]
                let v = (x * 4) as u8;
                data.extend_from_slice(&[v, v.wrapping_add(30), v.wrapping_add(90)]);
            }
        }
        let res = select_best_zlib_stream(&data, stride, h, bpp, false, 1);
        let mut scratch = FilterScratch::new(stride);
        let mut none_buf = Vec::new();
        build_filtered_stream(
            &data,
            stride,
            h,
            bpp,
            FilterStrategy::AllNone,
            &mut scratch,
            &mut none_buf,
        );
        let none_zlib = png_deflate::compress_zlib(&none_buf, 1);
        assert!(res.zlib_data.len() <= none_zlib.len());

        let inflated = png_deflate::inflate_zlib_for_test(&res.zlib_data).unwrap();
        let rt = unfilter_scanlines_for_test(&inflated, stride, h, bpp).unwrap();
        assert_eq!(rt, data);
    }
}
