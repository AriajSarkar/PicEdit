// ═══════════════════════════════════════════════════════════════════
// PicEdit — CRC-32 (IEEE 802.3)
//
// Shared incremental & one-shot algorithm used by streaming ZIP
// generation and PNG metadata embedding.
// ═══════════════════════════════════════════════════════════════════

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let i = 0; i < 256; i++) {
		let c = i;
		for (let j = 0; j < 8; j++) {
			c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		}
		table[i] = c;
	}
	return table;
})();

/** Initial running CRC-32 accumulator value before feeding chunks. */
export const CRC32_INIT = 0xffffffff;

/**
 * Update a running CRC-32 checksum with the next byte chunk.
 * Pass `CRC32_INIT` for the first chunk, then pass the return value into
 * subsequent calls, and finish with `crc32Finalize(crc)`.
 */
export function crc32Update(crc: number, data: Uint8Array): number {
	let current = crc >>> 0;
	for (let i = 0; i < data.length; i++) {
		const byte = data[i] ?? 0;
		const entry = CRC_TABLE[(current ^ byte) & 0xff] ?? 0;
		current = entry ^ (current >>> 8);
	}
	return current >>> 0;
}

/** Finalize a running CRC-32 checksum into its unsigned 32-bit digest. */
export function crc32Finalize(crc: number): number {
	return (crc ^ 0xffffffff) >>> 0;
}

/** Compute CRC-32 checksum for a complete byte array. */
export function crc32(data: Uint8Array): number {
	return crc32Finalize(crc32Update(CRC32_INIT, data));
}
