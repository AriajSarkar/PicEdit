// PNG Per-Row Filter Optimization
//
// oxipng-inspired multi-strategy scoring:
//   Strategy 0 — MinSum: sum(abs(filtered_byte))  [fast proxy, current approach]
//   Strategy 1 — Entropy: Shannon entropy of filtered bytes (stronger proxy)
//   Strategy 2 — Bigrams: count of distinct byte pairs (entropy structure proxy)
//   Strategy 3 — BigEnt: Shannon entropy of byte bigrams (best lossless proxy)
//
// We run all 4 scoring strategies and pick the filter that wins the most
// strategies for each row (voting). This closely mirrors oxipng's FilterStrategy
// enum and avoids a full trial-deflate while being substantially stronger than
// a single sum-of-abs pass.
//
// Filter types per PNG spec:
//   0 = None, 1 = Sub, 2 = Up, 3 = Average, 4 = Paeth

/// Select the best PNG filter for each row.
/// `channels` is the number of bytes per pixel in the data slice (3=RGB, 4=RGBA).
pub fn select_optimal_filters(data: &[u8], w: usize, h: usize, channels: usize) -> Vec<u8> {
    let stride = w * channels;
    let mut filters = vec![0u8; h];

    for y in 0..h {
        let row = &data[y * stride..(y + 1) * stride];
        let prev = if y > 0 { Some(&data[(y - 1) * stride..y * stride]) } else { None };

        filters[y] = best_filter_for_row(row, prev, channels);
    }

    filters
}

/// Score all 5 filter types using 4 strategies, choose winner by voting.
fn best_filter_for_row(row: &[u8], prev_row: Option<&[u8]>, bpp: usize) -> u8 {
    let mut bufs: [Vec<u8>; 5] = Default::default();

    for f in 0..5u8 {
        bufs[f as usize] = apply_filter(row, prev_row, f, bpp);
    }

    // Allocate the bigram counts table once per row and reuse across all 5 candidates.
    // Each bigram_entropy call self-clears the cells it touched, so no full memset needed.
    // This avoids 5 × 256 KB heap allocations per row.
    let mut bigram_buf = vec![0u32; 65536];

    // Votes: for each filter, count how many strategies it wins
    let mut votes = [0u32; 5];

    // Strategy 1: MinSum (lowest sum of abs-values)
    let sums: [u64; 5] = core::array::from_fn(|f| sum_abs(&bufs[f]));
    let min_sum = *sums.iter().min().unwrap();
    for f in 0..5 { if sums[f] == min_sum { votes[f] += 1; } }

    // Strategy 2: Shannon entropy of byte values
    let entropies: [f32; 5] = core::array::from_fn(|f| byte_entropy(&bufs[f]));
    let min_ent = entropies.iter().cloned().fold(f32::INFINITY, f32::min);
    for f in 0..5 { if (entropies[f] - min_ent).abs() < 0.01 { votes[f] += 2; } }

    // Strategy 3: Distinct bigram count (fewer distinct pairs → better compression)
    let bigrams: [u32; 5] = core::array::from_fn(|f| distinct_bigrams(&bufs[f]));
    let min_bigrams = *bigrams.iter().min().unwrap();
    for f in 0..5 { if bigrams[f] == min_bigrams { votes[f] += 1; } }

    // Strategy 4: Bigram entropy
    let big_ents: [f32; 5] = core::array::from_fn(|f| bigram_entropy(&bufs[f], &mut bigram_buf));
    let min_big_ent = big_ents.iter().cloned().fold(f32::INFINITY, f32::min);
    for f in 0..5 { if (big_ents[f] - min_big_ent).abs() < 0.01 { votes[f] += 2; } }

    // Winner = most votes; ties broken by MinSum
    votes.iter().enumerate()
        .max_by(|(fa, va), (fb, vb)| {
            va.cmp(vb).then_with(|| sums[*fb].cmp(&sums[*fa])) // lower sum wins tie
        })
        .map(|(f, _)| f as u8)
        .unwrap_or(0)
}

/// Apply a PNG filter to a row, returning the filtered bytes.
/// `bpp` is bytes-per-pixel (3 for RGB, 4 for RGBA) — required for correct Sub/Paeth offsets.
pub fn apply_filter(row: &[u8], prev_row: Option<&[u8]>, filter_type: u8, bpp: usize) -> Vec<u8> {
    let n = row.len();
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let x = row[i];
        let a = if i >= bpp { row[i - bpp] } else { 0 };
        let b = prev_row.map_or(0, |p| p[i]);
        let c = if i >= bpp { prev_row.map_or(0, |p| p[i - bpp]) } else { 0 };
        let filtered = match filter_type {
            0 => x,
            1 => x.wrapping_sub(a),
            2 => x.wrapping_sub(b),
            3 => x.wrapping_sub(((a as u16 + b as u16) / 2) as u8),
            4 => x.wrapping_sub(paeth_predictor(a, b, c)),
            _ => x,
        };
        out.push(filtered);
    }
    out
}

/// Sum of absolute values (classic MinSum heuristic).
#[inline]
fn sum_abs(data: &[u8]) -> u64 {
    data.iter().map(|&b| (b as i8).unsigned_abs() as u64).sum()
}

/// Shannon entropy of byte values: H = -sum(p * log2(p))
/// Lower entropy → better deflate compression.
fn byte_entropy(data: &[u8]) -> f32 {
    if data.is_empty() {
        return 0.0;
    }
    let mut counts = [0u32; 256];
    for &b in data {
        counts[b as usize] += 1;
    }
    let n = data.len() as f32;
    let mut entropy = 0.0f32;
    for &c in counts.iter() {
        if c > 0 {
            let p = c as f32 / n;
            entropy -= p * p.log2();
        }
    }
    entropy
}

/// Count distinct byte-pair bigrams.
/// Fewer distinct bigrams → less variety → better run-length and deflate coding.
fn distinct_bigrams(data: &[u8]) -> u32 {
    if data.len() < 2 {
        return 0;
    }
    // Use a 64k bitset (8 KB) — acceptable on WASM stack
    let mut seen = [0u64; 1024]; // 1024 * 64 bits = 65536 bits
    let mut count = 0u32;
    for w in data.windows(2) {
        let pair = ((w[0] as usize) << 8) | (w[1] as usize);
        let slot = pair / 64;
        let bit = pair % 64;
        let mask = 1u64 << bit;
        if seen[slot] & mask == 0 {
            seen[slot] |= mask;
            count += 1;
        }
    }
    count
}

/// Shannon entropy of byte-pair bigrams: measures pair-distribution compressibility.
/// Takes a pre-allocated `counts` buffer of length 65_536 that MUST be zeroed on entry.
/// On return, all touched cells are cleared so the buffer can be reused immediately.
fn bigram_entropy(data: &[u8], counts: &mut [u32]) -> f32 {
    debug_assert_eq!(counts.len(), 65536);
    if data.len() < 2 {
        return 0.0;
    }
    // Track which pairs we touched so we can zero them without a full 256 KB memset.
    let mut touched: Vec<usize> = Vec::with_capacity(data.len() - 1);
    for w in data.windows(2) {
        let pair = ((w[0] as usize) << 8) | (w[1] as usize);
        if counts[pair] == 0 {
            touched.push(pair);
        }
        counts[pair] += 1;
    }
    let n = (data.len() - 1) as f32;
    let mut entropy = 0.0f32;
    for &pair in &touched {
        let c = counts[pair];
        let p = c as f32 / n;
        entropy -= p * p.log2();
        counts[pair] = 0; // self-clear for next call
    }
    entropy
}

#[inline]
pub fn paeth_predictor(a: u8, b: u8, c: u8) -> u8 {
    let p = a as i16 + b as i16 - c as i16;
    let pa = (p - a as i16).unsigned_abs();
    let pb = (p - b as i16).unsigned_abs();
    let pc = (p - c as i16).unsigned_abs();

    if pa <= pb && pa <= pc {
        a
    } else if pb <= pc {
        b
    } else {
        c
    }
}


