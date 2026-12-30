import { describe, expect, it } from 'bun:test';
import { crc32 } from '../crc32';
import { createZip, createZipFromBlobs } from '../zipUtils';

const dec = new TextDecoder();
const enc = new TextEncoder();

function parseZipEntries(bytes: Uint8Array): { name: string; crc: number; data: Uint8Array }[] {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const results: { name: string; crc: number; data: Uint8Array }[] = [];
	let pos = 0;

	while (pos + 4 <= bytes.length && view.getUint32(pos, true) === 0x04034b50) {
		const flags = view.getUint16(pos + 6, true);
		expect(flags & 0x0800).toBe(0x0800); // UTF-8 filename flag
		const crc = view.getUint32(pos + 14, true);
		const compSize = view.getUint32(pos + 18, true);
		const nameLen = view.getUint16(pos + 26, true);
		const extraLen = view.getUint16(pos + 28, true);
		const nameStart = pos + 30;
		const dataStart = nameStart + nameLen + extraLen;
		const name = dec.decode(bytes.subarray(nameStart, nameStart + nameLen));
		const data = bytes.subarray(dataStart, dataStart + compSize);
		results.push({ name, crc, data });
		pos = dataStart + compSize;
	}

	expect(view.getUint32(pos, true)).toBe(0x02014b50); // Central directory signature
	const eocdOffset = bytes.length - 22;
	expect(view.getUint32(eocdOffset, true)).toBe(0x06054b50); // EOCD signature
	return results;
}

describe('createZip', () => {
	it('writes valid ZIP with sanitized and deduplicated filenames', async () => {
		const a = enc.encode('alpha-bytes');
		const b = enc.encode('beta-bytes');
		const zipBlob = createZip([
			{ name: '../secret/photo.png', data: a },
			{ name: 'PHOTO.png', data: b },
		]);

		expect(zipBlob.type).toBe('application/zip');
		const entries = parseZipEntries(new Uint8Array(await zipBlob.arrayBuffer()));
		expect(entries.length).toBe(2);
		expect(entries[0]?.name).toBe('photo.png');
		expect(entries[0]?.crc).toBe(crc32(a));
		expect(dec.decode(entries[0]?.data)).toBe('alpha-bytes');
		expect(entries[1]?.name).toBe('PHOTO (2).png');
		expect(entries[1]?.crc).toBe(crc32(b));
		expect(dec.decode(entries[1]?.data)).toBe('beta-bytes');
	});
});

describe('createZipFromBlobs', () => {
	it('builds chunked ZIP matching CRC-32 and reports progress', async () => {
		const progress: [number, number][] = [];
		const first = enc.encode('first-image-payload');
		const second = enc.encode('second-image-payload');

		const zipBlob = await createZipFromBlobs(
			[
				{ name: 'a.jpg', blob: new Blob([first], { type: 'image/jpeg' }) },
				{ name: 'a.jpg', blob: new Blob([second], { type: 'image/jpeg' }) },
			],
			{ onProgress: (done, total) => progress.push([done, total]) },
		);

		expect(progress).toEqual([
			[1, 2],
			[2, 2],
		]);
		const entries = parseZipEntries(new Uint8Array(await zipBlob.arrayBuffer()));
		expect(entries.map((e) => e.name)).toEqual(['a.jpg', 'a (2).jpg']);
		expect(entries[0]?.crc).toBe(crc32(first));
		expect(entries[1]?.crc).toBe(crc32(second));
	});

	it('respects an aborted AbortSignal', async () => {
		const controller = new AbortController();
		controller.abort();
		await expect(
			createZipFromBlobs([{ name: 'x.png', blob: new Blob(['abc']) }], {
				signal: controller.signal,
			}),
		).rejects.toThrow('cancelled');
	});
});
