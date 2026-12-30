import { describe, expect, it } from 'bun:test';
import { CRC32_INIT, crc32, crc32Finalize, crc32Update } from '../crc32';

const enc = new TextEncoder();

describe('crc32', () => {
	it('computes 0 for empty input', () => {
		expect(crc32(new Uint8Array(0))).toBe(0x00000000);
	});

	it('matches standard IEEE 802.3 test vector', () => {
		expect(crc32(enc.encode('123456789'))).toBe(0xcbf43926);
	});

	it('matches one-shot digest across incremental chunks', () => {
		const payload = enc.encode('The quick brown fox jumps over the lazy dog');
		const expected = crc32(payload);

		let acc = CRC32_INIT;
		acc = crc32Update(acc, payload.subarray(0, 10));
		acc = crc32Update(acc, payload.subarray(10, 27));
		acc = crc32Update(acc, payload.subarray(27));
		expect(crc32Finalize(acc)).toBe(expected);
	});

	it('handles single-byte incremental updates', () => {
		const payload = new Uint8Array([0, 1, 2, 127, 128, 254, 255]);
		let acc = CRC32_INIT;
		for (let i = 0; i < payload.length; i++) {
			acc = crc32Update(acc, payload.subarray(i, i + 1));
		}
		expect(crc32Finalize(acc)).toBe(crc32(payload));
	});
});
