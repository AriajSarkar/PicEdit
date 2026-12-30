// ═══════════════════════════════════════════════════════════════════
// PicEdit — CRC-32 (IEEE 802.3)
//
// Shared algorithm used by ZIP generation and PNG metadata embedding.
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

/** Compute CRC-32 checksum for a byte array. */
export function crc32(data: Uint8Array): number {
	let crc = 0xffffffff;
	for (let i = 0; i < data.length; i++) {
		const byte = data[i] ?? 0;
		const entry = CRC_TABLE[(crc ^ byte) & 0xff] ?? 0;
		crc = entry ^ (crc >>> 8);
	}
	return (crc ^ 0xffffffff) >>> 0;
}
