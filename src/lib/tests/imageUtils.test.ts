import { describe, expect, it } from 'bun:test';
import {
	calculateCompressionPercent,
	estimateDataUrlSize,
	formatBytes,
	formatSpeed,
	formatToExtension,
	generateId,
	getMimeType,
	workerTimeout,
} from '../imageUtils';

describe('imageUtils', () => {
	it('formats byte counts cleanly', () => {
		expect(formatBytes(0)).toBe('0 B');
		expect(formatBytes(512)).toBe('512 B');
		expect(formatBytes(1024)).toBe('1 KB');
		expect(formatBytes(1536 * 1024)).toBe('1.5 MB');
		expect(formatBytes(-2048)).toBe('-2 KB');
	});

	it('estimates base64 data URL byte size and compression percent', () => {
		expect(estimateDataUrlSize('data:image/png;base64,AAAA')).toBe(3);
		expect(calculateCompressionPercent(1000, 250)).toBe(75);
		expect(calculateCompressionPercent(0, 100)).toBe(0);
	});

	it('maps formats to extensions and canonical MIME types', () => {
		expect(formatToExtension('image/jpeg')).toBe('jpg');
		expect(formatToExtension('image/png')).toBe('png');
		expect(formatToExtension('image/webp')).toBe('webp');

		expect(getMimeType('.JPG')).toBe('image/jpeg');
		expect(getMimeType('jpeg')).toBe('image/jpeg');
		expect(getMimeType('png')).toBe('image/png');
		expect(getMimeType('webp')).toBe('image/webp');
		expect(getMimeType('avif')).toBe('image/avif');
		expect(getMimeType('bmp')).toBe('image/bmp');
		expect(getMimeType('tif')).toBe('image/tiff');
		expect(getMimeType('ico')).toBe('image/x-icon');
		expect(getMimeType('svg')).toBe('image/svg+xml');
		expect(getMimeType('pdf')).toBe('application/pdf');
		expect(getMimeType('unknown')).toBe('application/octet-stream');
	});

	it('formats transfer speeds and scales worker timeouts', () => {
		expect(formatSpeed(512 * 1024)).toBe('512 KB/s');
		expect(formatSpeed(2.5 * 1024 * 1024)).toBe('2.5 MB/s');

		expect(workerTimeout()).toBe(30_000);
		expect(workerTimeout({ fileSize: 2 * 1024 * 1024 })).toBe(50_000);
		expect(workerTimeout({ width: 2000, height: 1000 })).toBe(40_000);
	});

	it('generates distinct string IDs', () => {
		const a = generateId();
		const b = generateId();
		expect(a).not.toBe(b);
	});
});
