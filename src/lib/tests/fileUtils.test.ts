import { describe, expect, it } from 'bun:test';
import {
	MAX_FILENAME_UTF8_BYTES,
	dedupeFilename,
	detectImageFormatFromBytes,
	getOutputFilename,
	sanitizeFilename,
	validateImageDimensions,
	validateImageMagicBytes,
} from '../fileUtils';

const enc = new TextEncoder();

describe('sanitizeFilename', () => {
	it('strips zip-slip traversal and directory prefixes', () => {
		expect(sanitizeFilename('../../../etc/passwd')).toBe('passwd');
		expect(sanitizeFilename('C:\\folder\\sub\\photo.png')).toBe('photo.png');
		expect(sanitizeFilename('/leading/slash/image.webp')).toBe('image.webp');
	});

	it('removes control and illegal filename characters', () => {
		expect(sanitizeFilename('my<bad>:"file|name?*\x00\x1f.png')).toBe('mybadfilename.png');
	});

	it('prefixes Windows reserved device names', () => {
		expect(sanitizeFilename('CON.png')).toBe('_CON.png');
		expect(sanitizeFilename('nul')).toBe('_nul');
		expect(sanitizeFilename('com1.txt')).toBe('_com1.txt');
		expect(sanitizeFilename('LPT9.jpg')).toBe('_LPT9.jpg');
	});

	it('falls back to "file" for empty or dot-only names', () => {
		expect(sanitizeFilename('')).toBe('file');
		expect(sanitizeFilename('...')).toBe('file');
		expect(sanitizeFilename('../..')).toBe('file');
	});

	it('truncates long UTF-8 names to <= 200 bytes while preserving extension', () => {
		const longName = `${'é'.repeat(150)}.png`;
		const sanitized = sanitizeFilename(longName);
		expect(enc.encode(sanitized).byteLength).toBeLessThanOrEqual(MAX_FILENAME_UTF8_BYTES);
		expect(sanitized.endsWith('.png')).toBe(true);
	});
});

describe('getOutputFilename', () => {
	it('normalizes jpeg extension to jpg and appends suffix', () => {
		expect(getOutputFilename('photo.PNG', 'compressed', 'JPEG')).toBe('photo-compressed.jpg');
		expect(getOutputFilename('../dir/scan.tif', '-converted', '.pdf')).toBe(
			'scan-converted.pdf',
		);
	});
});

describe('dedupeFilename', () => {
	it('deduplicates collisions case-insensitively', () => {
		const used = new Set<string>();
		expect(dedupeFilename('Photo.png', used)).toBe('Photo.png');
		expect(dedupeFilename('photo.png', used)).toBe('photo (2).png');
		expect(dedupeFilename('PHOTO.PNG', used)).toBe('PHOTO (3).PNG');
	});
});

describe('magic byte detection', () => {
	it('detects supported binary signatures', () => {
		expect(
			detectImageFormatFromBytes(
				new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
			),
		).toBe('png');
		expect(detectImageFormatFromBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg');
		expect(detectImageFormatFromBytes(enc.encode('GIF89a'))).toBe('gif');
		expect(detectImageFormatFromBytes(enc.encode('GIF87a'))).toBe('gif');
		expect(detectImageFormatFromBytes(enc.encode('RIFF\x00\x00\x00\x00WEBP'))).toBe('webp');
		expect(detectImageFormatFromBytes(new Uint8Array([0x42, 0x4d, 0x00, 0x00]))).toBe('bmp');
		expect(detectImageFormatFromBytes(new Uint8Array([0x49, 0x49, 0x2a, 0x00]))).toBe('tiff');
		expect(detectImageFormatFromBytes(new Uint8Array([0x4d, 0x4d, 0x00, 0x2a]))).toBe('tiff');
		expect(detectImageFormatFromBytes(new Uint8Array([0x00, 0x00, 0x01, 0x00]))).toBe('ico');
		expect(detectImageFormatFromBytes(enc.encode('\x00\x00\x00\x1cftypavif'))).toBe('avif');
	});

	it('detects SVG with optional BOM and XML prolog', () => {
		const svg = enc.encode(
			'\uFEFF<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>',
		);
		expect(detectImageFormatFromBytes(svg)).toBe('svg');
	});

	it('rejects spoofed text blobs and empty files', async () => {
		const fakePng = new Blob(['<html>not an image</html>'], { type: 'image/png' });
		expect((await validateImageMagicBytes(fakePng)).valid).toBe(false);
		expect((await validateImageMagicBytes(new Blob([]))).valid).toBe(false);

		const svgBlob = new Blob(['<svg></svg>'], { type: 'image/svg+xml' });
		expect((await validateImageMagicBytes(svgBlob)).valid).toBe(true);
		expect((await validateImageMagicBytes(svgBlob, { allowSvg: false })).valid).toBe(false);
	});
});

describe('validateImageDimensions', () => {
	it('accepts normal sizes and rejects decompression bombs', () => {
		expect(validateImageDimensions(1920, 1080).valid).toBe(true);
		expect(validateImageDimensions(0, 100).valid).toBe(false);
		expect(validateImageDimensions(20_000, 100).valid).toBe(false);
		expect(validateImageDimensions(12_000, 10_000).valid).toBe(false);
		expect(validateImageDimensions(5000, 5000, { maxPixels: 16_000_000 }).valid).toBe(false);
	});
});
