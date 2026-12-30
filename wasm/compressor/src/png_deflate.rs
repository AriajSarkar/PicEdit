//! Pure-Rust RFC 1950 (zlib) + RFC 1951 (DEFLATE) encoder, CRC-32, and Adler-32.
//!
//! Zero external crate dependencies. Supports stored, fixed-Huffman, and dynamic-Huffman
//! blocks with LZ77 sliding-window hash chains and lazy matching, choosing the smallest
//! valid block encoding for each 32 KiB chunk.

use std::cmp::Reverse;
use std::collections::BinaryHeap;

const WINDOW_SIZE: usize = 32_768;
const WINDOW_MASK: usize = WINDOW_SIZE - 1;
const HASH_BITS: usize = 15;
const HASH_SIZE: usize = 1 << HASH_BITS;
const HASH_MASK: usize = HASH_SIZE - 1;
const MIN_MATCH: usize = 3;
const MAX_MATCH: usize = 258;
const MAX_BLOCK_IN: usize = 32_768;
const NIL: u32 = u32::MAX;

// RFC 1951 length base values and extra bits (codes 257..=285).
const LEN_BASE: [u16; 29] = [
    3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131,
    163, 195, 227, 258,
];
const LEN_EXTRA: [u8; 29] = [
    0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];

// RFC 1951 distance base values and extra bits (codes 0..=29).
const DIST_BASE: [u16; 30] = [
    1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537,
    2049, 3073, 4097, 6145, 8193, 12_289, 16_385, 24_577,
];
const DIST_EXTRA: [u8; 30] = [
    0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13,
    13,
];

// Code-length alphabet emission order (RFC 1951 §3.2.7).
const CL_ORDER: [usize; 19] = [
    16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
];

// ── CRC-32 & Adler-32 ───────────────────────────────────────────────────────

const fn make_crc_table() -> [u32; 256] {
    let mut table = [0u32; 256];
    let mut n = 0usize;
    while n < 256 {
        #[allow(clippy::cast_possible_truncation)]
        let mut c = n as u32;
        let mut k = 0;
        while k < 8 {
            if c & 1 != 0 {
                c = 0xedb8_8320 ^ (c >> 1);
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

/// Incrementally updates a raw (un-finalized) CRC-32 state.
#[inline]
#[must_use]
pub fn crc32_update(mut crc: u32, data: &[u8]) -> u32 {
    for &b in data {
        crc = CRC_TABLE[((crc ^ u32::from(b)) & 0xff) as usize] ^ (crc >> 8);
    }
    crc
}

/// Computes ISO 3309 / PNG CRC-32 over `data`.
#[must_use]
pub fn crc32(data: &[u8]) -> u32 {
    !crc32_update(0xffff_ffff, data)
}

/// Computes RFC 1950 Adler-32 checksum over `data`.
#[must_use]
pub fn adler32(data: &[u8]) -> u32 {
    const MOD: u32 = 65_521;
    let mut s1 = 1u32;
    let mut s2 = 0u32;
    for chunk in data.chunks(5_552) {
        for &b in chunk {
            s1 += u32::from(b);
            s2 += s1;
        }
        s1 %= MOD;
        s2 %= MOD;
    }
    (s2 << 16) | s1
}

// ── Bit writer (LSB-first) ──────────────────────────────────────────────────

struct BitWriter<'a> {
    out: &'a mut Vec<u8>,
    bit_buf: u64,
    bit_count: u8,
}

impl<'a> BitWriter<'a> {
    fn new(out: &'a mut Vec<u8>) -> Self {
        Self {
            out,
            bit_buf: 0,
            bit_count: 0,
        }
    }

    #[inline]
    fn write_bits(&mut self, value: u32, nbits: u8) {
        debug_assert!(nbits <= 32);
        self.bit_buf |= u64::from(value) << self.bit_count;
        self.bit_count += nbits;
        while self.bit_count >= 8 {
            #[allow(clippy::cast_possible_truncation)]
            self.out.push(self.bit_buf as u8);
            self.bit_buf >>= 8;
            self.bit_count -= 8;
        }
    }

    #[inline]
    fn write_code(&mut self, reversed_code: u16, len: u8) {
        self.write_bits(u32::from(reversed_code), len);
    }

    fn align_byte(&mut self) {
        if self.bit_count > 0 {
            #[allow(clippy::cast_possible_truncation)]
            self.out.push(self.bit_buf as u8);
            self.bit_buf = 0;
            self.bit_count = 0;
        }
    }

    fn flush(&mut self) {
        self.align_byte();
    }
}

#[inline]
fn reverse_bits(mut code: u16, len: u8) -> u16 {
    let mut res = 0u16;
    for _ in 0..len {
        res = (res << 1) | (code & 1);
        code >>= 1;
    }
    res
}

// ── LZ77 tokens & hashing ───────────────────────────────────────────────────

#[derive(Clone, Copy)]
enum Token {
    Lit(u8),
    Match { len: u16, dist: u16 },
}

#[inline]
fn hash3(data: &[u8], pos: usize) -> usize {
    let v =
        (u32::from(data[pos]) << 16) | (u32::from(data[pos + 1]) << 8) | u32::from(data[pos + 2]);
    ((v.wrapping_mul(0x9e37_79b1)) >> (32 - HASH_BITS)) as usize & HASH_MASK
}

#[inline]
fn len_code(len: u16) -> (usize, u32, u8) {
    if len == 258 {
        return (28, 0, 0);
    }
    for i in (0..28).rev() {
        if len >= LEN_BASE[i] {
            return (i, u32::from(len - LEN_BASE[i]), LEN_EXTRA[i]);
        }
    }
    (0, 0, 0)
}

#[inline]
fn dist_code(dist: u16) -> (usize, u32, u8) {
    for i in (0..30).rev() {
        if dist >= DIST_BASE[i] {
            return (i, u32::from(dist - DIST_BASE[i]), DIST_EXTRA[i]);
        }
    }
    (0, 0, 0)
}

#[allow(clippy::too_many_arguments)]
fn find_best_match(
    data: &[u8],
    pos: usize,
    end: usize,
    head: &[u32],
    prev: &[u32],
    max_chain: usize,
    nice_match: usize,
) -> (usize, usize) {
    let avail = end - pos;
    if avail < MIN_MATCH {
        return (0, 0);
    }
    let limit = avail.min(MAX_MATCH);
    let mut best_len = MIN_MATCH - 1;
    let mut best_dist = 0usize;
    let mut cur = head[hash3(data, pos)];
    let min_pos = pos.saturating_sub(WINDOW_SIZE);
    let mut steps = 0usize;

    while cur != NIL && steps < max_chain {
        let candidate = cur as usize;
        if candidate < min_pos || candidate >= pos {
            break;
        }
        // Fast tail rejection before scanning from byte 0.
        if best_len < limit
            && data[candidate + best_len] == data[pos + best_len]
            && data[candidate] == data[pos]
            && data[candidate + 1] == data[pos + 1]
        {
            let mut m = 2usize;
            while m < limit && data[candidate + m] == data[pos + m] {
                m += 1;
            }
            if m > best_len {
                best_len = m;
                best_dist = pos - candidate;
                if m >= nice_match || m == limit {
                    break;
                }
            }
        }
        cur = prev[candidate & WINDOW_MASK];
        steps += 1;
    }

    if best_len >= MIN_MATCH {
        (best_len, best_dist)
    } else {
        (0, 0)
    }
}

fn lz77_tokenize(
    data: &[u8],
    start: usize,
    end: usize,
    head: &mut [u32],
    prev: &mut [u32],
    effort: u8,
    tokens: &mut Vec<Token>,
) {
    tokens.clear();
    let (max_chain, nice_match, use_lazy) = match effort {
        0 => (8usize, 32usize, false),
        1 => (32usize, 128usize, true),
        _ => (96usize, 258usize, true),
    };

    let mut pos = start;
    while pos < end {
        let (mlen, mdist) = if pos + MIN_MATCH <= end {
            find_best_match(data, pos, end, head, prev, max_chain, nice_match)
        } else {
            (0, 0)
        };

        if mlen >= MIN_MATCH {
            if use_lazy && mlen < nice_match && pos + 1 + MIN_MATCH <= end {
                // Insert current pos before peeking pos + 1.
                insert_hash(data, pos, head, prev);
                let (next_len, _) =
                    find_best_match(data, pos + 1, end, head, prev, max_chain / 2, nice_match);
                if next_len > mlen + 1 {
                    tokens.push(Token::Lit(data[pos]));
                    pos += 1;
                    continue;
                }
                // Current match wins; insert remaining covered positions.
                #[allow(clippy::cast_possible_truncation)]
                tokens.push(Token::Match {
                    len: mlen as u16,
                    dist: mdist as u16,
                });
                let stop = (pos + mlen).min(end.saturating_sub(MIN_MATCH - 1));
                for p in (pos + 1)..stop {
                    insert_hash(data, p, head, prev);
                }
                pos += mlen;
                continue;
            }
            #[allow(clippy::cast_possible_truncation)]
            tokens.push(Token::Match {
                len: mlen as u16,
                dist: mdist as u16,
            });
            let stop = (pos + mlen).min(end.saturating_sub(MIN_MATCH - 1));
            for p in pos..stop {
                insert_hash(data, p, head, prev);
            }
            pos += mlen;
        } else {
            if pos + MIN_MATCH <= end {
                insert_hash(data, pos, head, prev);
            }
            tokens.push(Token::Lit(data[pos]));
            pos += 1;
        }
    }
}

#[inline]
fn insert_hash(data: &[u8], pos: usize, head: &mut [u32], prev: &mut [u32]) {
    let h = hash3(data, pos);
    prev[pos & WINDOW_MASK] = head[h];
    #[allow(clippy::cast_possible_truncation)]
    {
        head[h] = pos as u32;
    }
}

// ── Canonical length-limited Huffman ────────────────────────────────────────

fn build_code_lengths(freqs: &[u32], max_bits: u8) -> Vec<u8> {
    let n = freqs.len();
    let mut lengths = vec![0u8; n];
    let active: Vec<(u32, usize)> = freqs
        .iter()
        .enumerate()
        .filter_map(|(i, &f)| (f > 0).then_some((f, i)))
        .collect();

    if active.is_empty() {
        return lengths;
    }
    if active.len() == 1 {
        lengths[active[0].1] = 1;
        return lengths;
    }

    // Standard Huffman tree construction via min-heap.
    let mut nodes: Vec<(u32, Option<usize>, Option<usize>)> = Vec::with_capacity(active.len() * 2);
    let mut heap: BinaryHeap<Reverse<(u32, usize)>> = BinaryHeap::with_capacity(active.len());
    for &(freq, sym) in &active {
        let id = nodes.len();
        nodes.push((freq, None, Some(sym)));
        heap.push(Reverse((freq, id)));
    }
    while heap.len() > 1 {
        let Some(Reverse((f1, id1))) = heap.pop() else {
            break;
        };
        let Some(Reverse((f2, id2))) = heap.pop() else {
            break;
        };
        let id = nodes.len();
        nodes.push((f1.saturating_add(f2), Some(id1), Some(id2)));
        heap.push(Reverse((f1.saturating_add(f2), id)));
    }

    if let Some(Reverse((_, root))) = heap.pop() {
        let mut stack = vec![(root, 0u8)];
        while let Some((id, depth)) = stack.pop() {
            match (nodes[id].1, nodes[id].2) {
                (None, Some(sym)) => lengths[sym] = depth.max(1),
                (Some(left), Some(right)) => {
                    stack.push((left, depth.saturating_add(1)));
                    stack.push((right, depth.saturating_add(1)));
                }
                _ => {}
            }
        }
    }

    // Limit maximum code length while preserving the Kraft inequality (zlib strategy).
    let max_b = usize::from(max_bits);
    let mut bl_count = vec![0usize; max_b + 1];
    let mut overflow = 0usize;
    for &l in &lengths {
        if l > 0 {
            let ul = usize::from(l);
            if ul > max_b {
                bl_count[max_b] += 1;
                overflow += 1;
            } else {
                bl_count[ul] += 1;
            }
        }
    }

    if overflow > 0 {
        while overflow > 0 {
            let mut bits = max_b - 1;
            while bits > 0 && bl_count[bits] == 0 {
                bits -= 1;
            }
            if bits == 0 {
                break;
            }
            bl_count[bits] -= 1;
            bl_count[bits + 1] += 2;
            bl_count[max_b] -= 1;
            overflow -= 1;
        }
        // Reassign shorter lengths to higher-frequency active symbols.
        let mut sorted_active = active;
        sorted_active.sort_unstable_by(|a, b| a.0.cmp(&b.0).then_with(|| b.1.cmp(&a.1)));
        let mut idx = 0usize;
        for bits in (1..=max_b).rev() {
            for _ in 0..bl_count[bits] {
                if idx < sorted_active.len() {
                    #[allow(clippy::cast_possible_truncation)]
                    {
                        lengths[sorted_active[idx].1] = bits as u8;
                    }
                    idx += 1;
                }
            }
        }
    }

    lengths
}

fn assign_canonical_codes(lengths: &[u8]) -> Vec<u16> {
    let max_len = lengths.iter().copied().max().unwrap_or(0) as usize;
    if max_len == 0 {
        return vec![0; lengths.len()];
    }
    let mut bl_count = vec![0u16; max_len + 1];
    for &l in lengths {
        if l > 0 {
            bl_count[usize::from(l)] += 1;
        }
    }
    let mut next_code = vec![0u16; max_len + 1];
    let mut code = 0u16;
    for bits in 1..=max_len {
        code = (code + bl_count[bits - 1]) << 1;
        next_code[bits] = code;
    }
    lengths
        .iter()
        .map(|&l| {
            if l == 0 {
                0
            } else {
                let ul = usize::from(l);
                let c = next_code[ul];
                next_code[ul] += 1;
                reverse_bits(c, l)
            }
        })
        .collect()
}

fn rle_code_lengths(lens: &[u8]) -> Vec<(u8, u8)> {
    let mut out = Vec::with_capacity(lens.len());
    let mut i = 0;
    while i < lens.len() {
        let val = lens[i];
        let mut run = 1usize;
        while i + run < lens.len() && lens[i + run] == val {
            run += 1;
        }
        if val == 0 {
            let mut rem = run;
            while rem >= 11 {
                let take = rem.min(138);
                #[allow(clippy::cast_possible_truncation)]
                out.push((18, (take - 11) as u8));
                rem -= take;
            }
            while rem >= 3 {
                let take = rem.min(10);
                #[allow(clippy::cast_possible_truncation)]
                out.push((17, (take - 3) as u8));
                rem -= take;
            }
            for _ in 0..rem {
                out.push((0, 0));
            }
        } else {
            out.push((val, 0));
            let mut rem = run - 1;
            while rem >= 3 {
                let take = rem.min(6);
                #[allow(clippy::cast_possible_truncation)]
                out.push((16, (take - 3) as u8));
                rem -= take;
            }
            for _ in 0..rem {
                out.push((val, 0));
            }
        }
        i += run;
    }
    out
}

fn fixed_lit_len_lengths() -> [u8; 286] {
    let mut lens = [0u8; 286];
    for l in &mut lens[0..=143] {
        *l = 8;
    }
    for l in &mut lens[144..=255] {
        *l = 9;
    }
    for l in &mut lens[256..=279] {
        *l = 7;
    }
    for l in &mut lens[280..=285] {
        *l = 8;
    }
    lens
}

fn write_tokens(
    bw: &mut BitWriter<'_>,
    tokens: &[Token],
    lit_codes: &[u16],
    lit_lens: &[u8],
    dist_codes: &[u16],
    dist_lens: &[u8],
) {
    for &tok in tokens {
        match tok {
            Token::Lit(b) => {
                let sym = usize::from(b);
                bw.write_code(lit_codes[sym], lit_lens[sym]);
            }
            Token::Match { len, dist } => {
                let (li, lextra, lbits) = len_code(len);
                let lsym = 257 + li;
                bw.write_code(lit_codes[lsym], lit_lens[lsym]);
                if lbits > 0 {
                    bw.write_bits(lextra, lbits);
                }
                let (di, dextra, dbits) = dist_code(dist);
                bw.write_code(dist_codes[di], dist_lens[di]);
                if dbits > 0 {
                    bw.write_bits(dextra, dbits);
                }
            }
        }
    }
    bw.write_code(lit_codes[256], lit_lens[256]);
}

fn encode_stored_block(out: &mut Vec<u8>, raw: &[u8], is_final: bool) {
    let mut bw = BitWriter::new(out);
    bw.write_bits(u32::from(is_final), 1);
    bw.write_bits(0, 2);
    bw.align_byte();
    #[allow(clippy::cast_possible_truncation)]
    let len = raw.len() as u16;
    bw.out.extend_from_slice(&len.to_le_bytes());
    bw.out.extend_from_slice(&(!len).to_le_bytes());
    bw.out.extend_from_slice(raw);
}

#[cfg(test)]
fn encode_fixed_block(tokens: &[Token], is_final: bool) -> Vec<u8> {
    let mut out = Vec::with_capacity(tokens.len() + 8);
    let mut bw = BitWriter::new(&mut out);
    write_fixed_block_continuous(&mut bw, tokens, is_final);
    bw.flush();
    out
}

#[cfg(test)]
fn encode_dynamic_block(tokens: &[Token], is_final: bool) -> Vec<u8> {
    let mut out = Vec::with_capacity(tokens.len() + 64);
    let mut bw = BitWriter::new(&mut out);
    write_dynamic_block_continuous(&mut bw, tokens, is_final);
    bw.flush();
    out
}

/// Compresses `data` into a valid RFC 1950 zlib stream.
///
/// `effort`: `0` (fast greedy), `1` (balanced lazy), `2` (deep lazy search).
/// Picks the smallest valid block encoding (stored, fixed Huffman, or dynamic Huffman)
/// independently for each 32 KiB block.
#[must_use]
pub fn compress_zlib(data: &[u8], effort: u8) -> Vec<u8> {
    let mut out = Vec::with_capacity(data.len() / 2 + 16);
    // RFC 1950 header: CMF = 0x78 (Deflate, 32 KiB window), FLG = 0x9C (level 2/default, FCHECK valid).
    out.push(0x78);
    out.push(match effort {
        0 => 0x01,
        1 => 0x9c,
        _ => 0xda,
    });

    if data.is_empty() {
        let mut bw = BitWriter::new(&mut out);
        bw.write_bits(1, 1);
        bw.write_bits(1, 2);
        let lit_lens = fixed_lit_len_lengths();
        let lit_codes = assign_canonical_codes(&lit_lens);
        bw.write_code(lit_codes[256], lit_lens[256]);
        bw.flush();
        out.extend_from_slice(&adler32(data).to_be_bytes());
        return out;
    }

    let mut head = vec![NIL; HASH_SIZE];
    let mut prev = vec![NIL; WINDOW_SIZE];
    let mut tokens = Vec::with_capacity(MAX_BLOCK_IN.min(data.len()));

    // Note: each block flushes byte-aligned when switching to stored; to keep bitstreams
    // clean and exact without cross-block bit stitching, emit stored fallback per block
    // only when byte-aligned, OR emit a single continuous BitWriter when not stored.
    // Here we compare block sizes by encoding directly into a per-block buffer when
    // storing is impossible, or byte-aligning safely: actually RFC 1951 permits sequential
    // blocks where a non-final dynamic/fixed block's trailing zero-bits could be read as
    // bits of the next block! So we MUST pack all blocks with ONE BitWriter unless we
    // choose stored for the entire stream (when compressed > stored).
    let num_blocks = data.len().div_ceil(MAX_BLOCK_IN);
    let mut block_tokens: Vec<(usize, usize, Vec<Token>)> = Vec::with_capacity(num_blocks);
    for b in 0..num_blocks {
        let start = b * MAX_BLOCK_IN;
        let end = (start + MAX_BLOCK_IN).min(data.len());
        lz77_tokenize(data, start, end, &mut head, &mut prev, effort, &mut tokens);
        block_tokens.push((start, end, tokens.clone()));
    }

    // Check whether packing all blocks with one continuous BitWriter using dynamic/fixed
    // per block beats stored encoding.
    let mut deflate_body = Vec::with_capacity(data.len() / 2 + 32);
    {
        let mut bw = BitWriter::new(&mut deflate_body);
        for (idx, (_, _, toks)) in block_tokens.iter().enumerate() {
            let is_final = idx + 1 == block_tokens.len();
            let dyn_est = estimate_dynamic_bits(toks);
            let fix_est = estimate_fixed_bits(toks);
            if dyn_est < fix_est {
                write_dynamic_block_continuous(&mut bw, toks, is_final);
            } else {
                write_fixed_block_continuous(&mut bw, toks, is_final);
            }
        }
        bw.flush();
    }

    // Compare against stored blocks (guaranteed worst-case overhead <= 5 bytes per 65535 B).
    let stored_size = data.chunks(65_535).map(|c| 5 + c.len()).sum::<usize>();

    if stored_size < deflate_body.len() {
        let total = data.len().div_ceil(65_535);
        for (i, chunk) in data.chunks(65_535).enumerate() {
            encode_stored_block(&mut out, chunk, i + 1 == total);
        }
    } else {
        out.extend_from_slice(&deflate_body);
    }

    out.extend_from_slice(&adler32(data).to_be_bytes());
    out
}

fn estimate_fixed_bits(tokens: &[Token]) -> usize {
    let lit_lens = fixed_lit_len_lengths();
    let mut bits = 3 + usize::from(lit_lens[256]);
    for &tok in tokens {
        match tok {
            Token::Lit(b) => bits += usize::from(lit_lens[usize::from(b)]),
            Token::Match { len, dist } => {
                let (li, _, lbits) = len_code(len);
                let (_, _, dbits) = dist_code(dist);
                bits +=
                    usize::from(lit_lens[257 + li]) + usize::from(lbits) + 5 + usize::from(dbits);
            }
        }
    }
    bits
}

fn estimate_dynamic_bits(tokens: &[Token]) -> usize {
    let mut lit_freqs = [0u32; 286];
    let mut dist_freqs = [0u32; 30];
    lit_freqs[256] = 1;
    for &tok in tokens {
        match tok {
            Token::Lit(b) => lit_freqs[usize::from(b)] += 1,
            Token::Match { len, dist } => {
                lit_freqs[257 + len_code(len).0] += 1;
                dist_freqs[dist_code(dist).0] += 1;
            }
        }
    }
    if dist_freqs.iter().all(|&f| f == 0) {
        dist_freqs[0] = 1;
    }
    let lit_lens = build_code_lengths(&lit_freqs, 15);
    let dist_lens = build_code_lengths(&dist_freqs, 15);
    let hlit = lit_lens
        .iter()
        .rposition(|&l| l > 0)
        .map_or(257, |i| (i + 1).max(257));
    let hdist = dist_lens
        .iter()
        .rposition(|&l| l > 0)
        .map_or(1, |i| (i + 1).max(1));
    let mut combined = Vec::with_capacity(hlit + hdist);
    combined.extend_from_slice(&lit_lens[..hlit]);
    combined.extend_from_slice(&dist_lens[..hdist]);
    let rle = rle_code_lengths(&combined);
    let mut cl_freqs = [0u32; 19];
    for &(sym, _) in &rle {
        cl_freqs[usize::from(sym)] += 1;
    }
    let cl_lens = build_code_lengths(&cl_freqs, 7);
    let hclen = CL_ORDER
        .iter()
        .rposition(|&idx| cl_lens[idx] > 0)
        .map_or(4, |i| (i + 1).max(4));
    let mut bits = 3 + 5 + 5 + 4 + hclen * 3;
    for &(sym, _) in &rle {
        bits += usize::from(cl_lens[usize::from(sym)]);
        bits += match sym {
            16 => 2,
            17 => 3,
            18 => 7,
            _ => 0,
        };
    }
    for (i, &f) in lit_freqs.iter().enumerate() {
        bits += f as usize * usize::from(lit_lens[i]);
    }
    for (i, &f) in dist_freqs.iter().enumerate() {
        bits += f as usize * usize::from(dist_lens[i]);
    }
    for &tok in tokens {
        if let Token::Match { len, dist } = tok {
            bits += usize::from(len_code(len).2) + usize::from(dist_code(dist).2);
        }
    }
    bits
}

fn write_fixed_block_continuous(bw: &mut BitWriter<'_>, tokens: &[Token], is_final: bool) {
    let lit_lens = fixed_lit_len_lengths();
    let dist_lens = [5u8; 30];
    let lit_codes = assign_canonical_codes(&lit_lens);
    let dist_codes = assign_canonical_codes(&dist_lens);
    bw.write_bits(u32::from(is_final), 1);
    bw.write_bits(1, 2);
    write_tokens(bw, tokens, &lit_codes, &lit_lens, &dist_codes, &dist_lens);
}

fn write_dynamic_block_continuous(bw: &mut BitWriter<'_>, tokens: &[Token], is_final: bool) {
    let mut lit_freqs = [0u32; 286];
    let mut dist_freqs = [0u32; 30];
    lit_freqs[256] = 1;
    for &tok in tokens {
        match tok {
            Token::Lit(b) => lit_freqs[usize::from(b)] += 1,
            Token::Match { len, dist } => {
                lit_freqs[257 + len_code(len).0] += 1;
                dist_freqs[dist_code(dist).0] += 1;
            }
        }
    }
    if dist_freqs.iter().all(|&f| f == 0) {
        dist_freqs[0] = 1;
    }
    let lit_lens = build_code_lengths(&lit_freqs, 15);
    let dist_lens = build_code_lengths(&dist_freqs, 15);
    let hlit = lit_lens
        .iter()
        .rposition(|&l| l > 0)
        .map_or(257, |i| (i + 1).max(257));
    let hdist = dist_lens
        .iter()
        .rposition(|&l| l > 0)
        .map_or(1, |i| (i + 1).max(1));

    let mut combined = Vec::with_capacity(hlit + hdist);
    combined.extend_from_slice(&lit_lens[..hlit]);
    combined.extend_from_slice(&dist_lens[..hdist]);
    let rle = rle_code_lengths(&combined);

    let mut cl_freqs = [0u32; 19];
    for &(sym, _) in &rle {
        cl_freqs[usize::from(sym)] += 1;
    }
    let cl_lens = build_code_lengths(&cl_freqs, 7);
    let cl_codes = assign_canonical_codes(&cl_lens);
    let hclen = CL_ORDER
        .iter()
        .rposition(|&idx| cl_lens[idx] > 0)
        .map_or(4, |i| (i + 1).max(4));

    let lit_codes = assign_canonical_codes(&lit_lens);
    let dist_codes = assign_canonical_codes(&dist_lens);

    bw.write_bits(u32::from(is_final), 1);
    bw.write_bits(2, 2);
    #[allow(clippy::cast_possible_truncation)]
    {
        bw.write_bits((hlit - 257) as u32, 5);
        bw.write_bits((hdist - 1) as u32, 5);
        bw.write_bits((hclen - 4) as u32, 4);
    }
    for &idx in &CL_ORDER[..hclen] {
        bw.write_bits(u32::from(cl_lens[idx]), 3);
    }
    for &(sym, extra) in &rle {
        let s = usize::from(sym);
        bw.write_code(cl_codes[s], cl_lens[s]);
        match sym {
            16 => bw.write_bits(u32::from(extra), 2),
            17 => bw.write_bits(u32::from(extra), 3),
            18 => bw.write_bits(u32::from(extra), 7),
            _ => {}
        }
    }
    write_tokens(bw, tokens, &lit_codes, &lit_lens, &dist_codes, &dist_lens);
}

#[cfg(test)]
pub(crate) fn inflate_zlib_for_test(zlib: &[u8]) -> Result<Vec<u8>, &'static str> {
    if zlib.len() < 6 {
        return Err("zlib stream too short");
    }
    let cmf = u16::from(zlib[0]);
    let flg = u16::from(zlib[1]);
    if (cmf & 0x0f) != 8 || ((cmf << 8) | flg) % 31 != 0 || (flg & 0x20) != 0 {
        return Err("invalid zlib header");
    }
    let mut reader = TestBitReader::new(&zlib[2..zlib.len() - 4]);
    let mut out = Vec::new();
    loop {
        let bfinal = reader.read_bits(1)?;
        let btype = reader.read_bits(2)?;
        match btype {
            0 => {
                reader.align_byte();
                let len = reader.read_u16_le()?;
                let nlen = reader.read_u16_le()?;
                if len != !nlen {
                    return Err("stored block length mismatch");
                }
                for _ in 0..len {
                    out.push(reader.read_byte()?);
                }
            }
            1 => {
                let lit_lens = fixed_lit_len_lengths();
                let dist_lens = [5u8; 30];
                decode_huffman_block(&mut reader, &lit_lens, &dist_lens, &mut out)?;
            }
            2 => {
                let hlit = reader.read_bits(5)? as usize + 257;
                let hdist = reader.read_bits(5)? as usize + 1;
                let hclen = reader.read_bits(4)? as usize + 4;
                let mut cl_lens = [0u8; 19];
                for &idx in &CL_ORDER[..hclen] {
                    #[allow(clippy::cast_possible_truncation)]
                    {
                        cl_lens[idx] = reader.read_bits(3)? as u8;
                    }
                }
                let cl_tree = TestHuff::build(&cl_lens)?;
                let mut lens = Vec::with_capacity(hlit + hdist);
                while lens.len() < hlit + hdist {
                    let sym = cl_tree.decode(&mut reader)?;
                    match sym {
                        #[allow(clippy::cast_possible_truncation)]
                        0..=15 => lens.push(sym as u8),
                        16 => {
                            let prev_l = *lens.last().ok_or("repeat without previous")?;
                            let count = reader.read_bits(2)? as usize + 3;
                            lens.extend(std::iter::repeat_n(prev_l, count));
                        }
                        17 => {
                            let count = reader.read_bits(3)? as usize + 3;
                            lens.extend(std::iter::repeat_n(0, count));
                        }
                        18 => {
                            let count = reader.read_bits(7)? as usize + 11;
                            lens.extend(std::iter::repeat_n(0, count));
                        }
                        _ => return Err("invalid cl symbol"),
                    }
                }
                lens.truncate(hlit + hdist);
                decode_huffman_block(&mut reader, &lens[..hlit], &lens[hlit..], &mut out)?;
            }
            _ => return Err("invalid deflate btype"),
        }
        if bfinal == 1 {
            break;
        }
    }
    let expected_adler = u32::from_be_bytes([
        zlib[zlib.len() - 4],
        zlib[zlib.len() - 3],
        zlib[zlib.len() - 2],
        zlib[zlib.len() - 1],
    ]);
    if adler32(&out) != expected_adler {
        return Err("adler32 mismatch");
    }
    Ok(out)
}

#[cfg(test)]
struct TestBitReader<'a> {
    data: &'a [u8],
    pos: usize,
    buf: u64,
    bits: u8,
}

#[cfg(test)]
impl<'a> TestBitReader<'a> {
    fn new(data: &'a [u8]) -> Self {
        Self {
            data,
            pos: 0,
            buf: 0,
            bits: 0,
        }
    }

    fn fill(&mut self, n: u8) -> Result<(), &'static str> {
        while self.bits < n {
            if self.pos >= self.data.len() {
                return Err("unexpected EOF");
            }
            self.buf |= u64::from(self.data[self.pos]) << self.bits;
            self.pos += 1;
            self.bits += 8;
        }
        Ok(())
    }

    fn read_bits(&mut self, n: u8) -> Result<u32, &'static str> {
        self.fill(n)?;
        #[allow(clippy::cast_possible_truncation)]
        let val = (self.buf & ((1u64 << n) - 1)) as u32;
        self.buf >>= n;
        self.bits -= n;
        Ok(val)
    }

    fn align_byte(&mut self) {
        let drop = self.bits % 8;
        self.buf >>= drop;
        self.bits -= drop;
    }

    fn read_byte(&mut self) -> Result<u8, &'static str> {
        #[allow(clippy::cast_possible_truncation)]
        Ok(self.read_bits(8)? as u8)
    }

    fn read_u16_le(&mut self) -> Result<u16, &'static str> {
        let lo = u16::from(self.read_byte()?);
        let hi = u16::from(self.read_byte()?);
        Ok(lo | (hi << 8))
    }
}

#[cfg(test)]
struct TestHuff {
    symbols: Vec<(u8, u16, usize)>, // (len, canonical msb-first code, symbol)
    max_len: u8,
}

#[cfg(test)]
impl TestHuff {
    fn build(lens: &[u8]) -> Result<Self, &'static str> {
        let max_len = lens.iter().copied().max().unwrap_or(0);
        if max_len > 15 {
            return Err("code length > 15");
        }
        let mut bl_count = [0u16; 16];
        for &l in lens {
            if l > 0 {
                bl_count[usize::from(l)] += 1;
            }
        }
        let mut next_code = [0u16; 16];
        let mut code = 0u16;
        for bits in 1..=usize::from(max_len) {
            code = (code + bl_count[bits - 1]) << 1;
            next_code[bits] = code;
        }
        let mut symbols = Vec::new();
        for (sym, &l) in lens.iter().enumerate() {
            if l > 0 {
                let ul = usize::from(l);
                symbols.push((l, next_code[ul], sym));
                next_code[ul] += 1;
            }
        }
        Ok(Self { symbols, max_len })
    }

    fn decode(&self, reader: &mut TestBitReader<'_>) -> Result<usize, &'static str> {
        let mut code = 0u16;
        for len in 1..=self.max_len {
            #[allow(clippy::cast_possible_truncation)]
            let bit = reader.read_bits(1)? as u16;
            code = (code << 1) | bit;
            if let Some(&(_, _, sym)) = self
                .symbols
                .iter()
                .find(|&&(l, c, _)| l == len && c == code)
            {
                return Ok(sym);
            }
        }
        Err("invalid huffman code")
    }
}

#[cfg(test)]
fn decode_huffman_block(
    reader: &mut TestBitReader<'_>,
    lit_lens: &[u8],
    dist_lens: &[u8],
    out: &mut Vec<u8>,
) -> Result<(), &'static str> {
    let lit_tree = TestHuff::build(lit_lens)?;
    let dist_tree = TestHuff::build(dist_lens)?;
    loop {
        let sym = lit_tree.decode(reader)?;
        match sym {
            #[allow(clippy::cast_possible_truncation)]
            0..=255 => out.push(sym as u8),
            256 => return Ok(()),
            257..=285 => {
                let li = sym - 257;
                let len = usize::from(LEN_BASE[li]) + reader.read_bits(LEN_EXTRA[li])? as usize;
                let di = dist_tree.decode(reader)?;
                if di >= 30 {
                    return Err("invalid dist symbol");
                }
                let dist = usize::from(DIST_BASE[di]) + reader.read_bits(DIST_EXTRA[di])? as usize;
                if dist == 0 || dist > out.len() {
                    return Err("invalid match distance");
                }
                for _ in 0..len {
                    let b = out[out.len() - dist];
                    out.push(b);
                }
            }
            _ => return Err("invalid litlen symbol"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crc32_and_adler32_match_known_vectors() {
        assert_eq!(crc32(b"123456789"), 0xcbf4_3926);
        assert_eq!(adler32(b"Wikipedia"), 0x11e6_0398);
    }

    #[test]
    fn zlib_round_trips_empty_repetitive_random_and_multiblock() {
        let empty = compress_zlib(&[], 2);
        assert_eq!(inflate_zlib_for_test(&empty).unwrap(), Vec::<u8>::new());

        let zeros = vec![0u8; 40_000];
        let cz = compress_zlib(&zeros, 2);
        assert!(
            cz.len() < 300,
            "expected strong compression, got {}",
            cz.len()
        );
        assert_eq!(inflate_zlib_for_test(&cz).unwrap(), zeros);

        // Pseudo-random incompressible bytes (should pick stored fallback cleanly).
        let mut seed = 0x1234_5678_u32;
        let noise: Vec<u8> = (0..10_000)
            .map(|_| {
                seed ^= seed << 13;
                seed ^= seed >> 17;
                seed ^= seed << 5;
                #[allow(clippy::cast_possible_truncation)]
                {
                    seed as u8
                }
            })
            .collect();
        let cn = compress_zlib(&noise, 1);
        assert!(cn.len() <= noise.len() + 16);
        assert_eq!(inflate_zlib_for_test(&cn).unwrap(), noise);

        // Multi-block structured pattern across all efforts.
        let mut pattern = Vec::with_capacity(80_000);
        for i in 0..80_000usize {
            #[allow(clippy::cast_possible_truncation)]
            pattern.push(((i / 16) ^ (i % 7)) as u8);
        }
        for effort in 0..=2u8 {
            let cp = compress_zlib(&pattern, effort);
            assert!(cp.len() < pattern.len() / 4);
            assert_eq!(inflate_zlib_for_test(&cp).unwrap(), pattern);
        }
    }

    #[test]
    fn dynamic_and_fixed_helpers_round_trip() {
        let toks = vec![
            Token::Lit(b'A'),
            Token::Lit(b'B'),
            Token::Match { len: 10, dist: 2 },
        ];
        let mut fix = vec![0x78, 0x9c];
        fix.extend_from_slice(&encode_fixed_block(&toks, true));
        fix.extend_from_slice(&adler32(b"ABABABABABAB").to_be_bytes());
        assert_eq!(inflate_zlib_for_test(&fix).unwrap(), b"ABABABABABAB");

        let mut dynb = vec![0x78, 0x9c];
        dynb.extend_from_slice(&encode_dynamic_block(&toks, true));
        dynb.extend_from_slice(&adler32(b"ABABABABABAB").to_be_bytes());
        assert_eq!(inflate_zlib_for_test(&dynb).unwrap(), b"ABABABABABAB");
    }
}
