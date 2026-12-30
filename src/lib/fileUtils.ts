// ═══════════════════════════════════════════════════════════════════
// PicEdit — Shared File Utilities & Security Guards
// ═══════════════════════════════════════════════════════════════════

export type DetectedImageFormat =
	| 'png'
	| 'jpeg'
	| 'gif'
	| 'webp'
	| 'bmp'
	| 'tiff'
	| 'ico'
	| 'avif'
	| 'svg';

export interface MagicByteValidation {
	valid: boolean;
	format: DetectedImageFormat | null;
	reason?: string | undefined;
}

export interface DimensionLimits {
	maxPixels?: number | undefined;
	maxDimension?: number | undefined;
}

export interface DimensionValidation {
	valid: boolean;
	pixels: number;
	reason?: string | undefined;
}

/** Conservative decompression-bomb limits for browser decoding. */
export const MAX_IMAGE_PIXELS = 100_000_000;
export const MAX_IMAGE_DIMENSION = 16_384;
export const MAX_FILENAME_UTF8_BYTES = 200;
export const MAGIC_BYTE_HEADER_LENGTH = 64;

const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;
const UTF8_ENCODER = new TextEncoder();

function truncateUtf8PreservingExt(filename: string, maxBytes: number): string {
	if (UTF8_ENCODER.encode(filename).byteLength <= maxBytes) return filename;

	const lastDot = filename.lastIndexOf('.');
	const hasExt = lastDot > 0 && filename.length - lastDot <= 16;
	const ext = hasExt ? filename.slice(lastDot) : '';
	const stem = hasExt ? filename.slice(0, lastDot) : filename;
	const extBytes = UTF8_ENCODER.encode(ext).byteLength;
	const budget = Math.max(1, maxBytes - extBytes);

	let result = '';
	let used = 0;
	for (const char of stem) {
		const size = UTF8_ENCODER.encode(char).byteLength;
		if (used + size > budget) break;
		result += char;
		used += size;
	}

	const trimmedStem = result.replace(/[.\s]+$/g, '') || 'file';
	return `${trimmedStem}${ext}`;
}

/**
 * Sanitize a filename to prevent zip-slip path traversal, control characters,
 * Windows reserved device names, and excessive UTF-8 byte lengths.
 * PicEdit outputs are flat, so directory components are stripped to basename.
 */
export function sanitizeFilename(name: string): string {
	const normalized = name.replace(/\\/g, '/').replace(/^[a-zA-Z]:/, '');
	const segments = normalized
		.split('/')
		.map((segment) => segment.trim())
		.filter((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
	const rawBase = segments[segments.length - 1] ?? '';

	let cleaned = rawBase
		// oxlint-disable-next-line no-control-regex
		.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '')
		.replace(/\.{2,}/g, '.')
		.trim()
		.replace(/^[.\s]+|[.\s]+$/g, '');

	if (!cleaned || cleaned === '.' || cleaned === '..') {
		return 'file';
	}

	if (WINDOWS_RESERVED_RE.test(cleaned)) {
		cleaned = `_${cleaned}`;
	}

	return truncateUtf8PreservingExt(cleaned, MAX_FILENAME_UTF8_BYTES);
}

/**
 * Build an output filename by stripping any existing extension and appending
 * a suffix plus normalized format extension.
 */
export function getOutputFilename(originalName: string, suffix: string, format: string): string {
	const safeOriginal = sanitizeFilename(originalName);
	const normalizedFormat = format.trim().toLowerCase().replace(/^\./, '');
	const ext = normalizedFormat === 'jpeg' ? 'jpg' : normalizedFormat || 'bin';
	const lastDot = safeOriginal.lastIndexOf('.');
	const rawBase = lastDot > 0 ? safeOriginal.slice(0, lastDot) : safeOriginal;
	const baseName = sanitizeFilename(rawBase);
	const cleanSuffix = suffix ? (suffix.startsWith('-') ? suffix : `-${suffix}`) : '';
	return truncateUtf8PreservingExt(`${baseName}${cleanSuffix}.${ext}`, MAX_FILENAME_UTF8_BYTES);
}

/**
 * Deduplicate filenames case-insensitively (e.g. `photo.png`, `photo (2).png`).
 * Mutates `used` to reserve the returned lowercase key.
 */
export function dedupeFilename(filename: string, used: Set<string>): string {
	const safe = sanitizeFilename(filename);
	const key = safe.toLowerCase();
	if (!used.has(key)) {
		used.add(key);
		return safe;
	}

	const lastDot = safe.lastIndexOf('.');
	const base = lastDot > 0 ? safe.slice(0, lastDot) : safe;
	const ext = lastDot > 0 ? safe.slice(lastDot) : '';

	let counter = 2;
	while (true) {
		const suffix = ` (${counter})${ext}`;
		const maxStem = Math.max(
			1,
			MAX_FILENAME_UTF8_BYTES - UTF8_ENCODER.encode(suffix).byteLength,
		);
		const candidate = `${truncateUtf8PreservingExt(base, maxStem)}${suffix}`;
		const candidateKey = candidate.toLowerCase();
		if (!used.has(candidateKey)) {
			used.add(candidateKey);
			return candidate;
		}
		counter++;
	}
}

function matchesAscii(bytes: Uint8Array, offset: number, text: string): boolean {
	if (bytes.length < offset + text.length) return false;
	for (let i = 0; i < text.length; i++) {
		if (bytes[offset + i] !== text.charCodeAt(i)) return false;
	}
	return true;
}

function looksLikeSvg(bytes: Uint8Array): boolean {
	const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
	const cleaned = text
		.replace(/^\uFEFF/, '')
		.replace(/^(?:\s|<!--[\s\S]*?-->|<\?xml[\s\S]*?\?>)*/i, '');
	return /^<svg[\s>/]/i.test(cleaned);
}

/**
 * Inspect the leading bytes (up to 64 bytes) to identify known image signatures.
 */
export function detectImageFormatFromBytes(bytes: Uint8Array): DetectedImageFormat | null {
	if (bytes.length < 2) return null;

	// PNG: 89 50 4E 47 0D 0A 1A 0A
	if (
		bytes.length >= 8 &&
		bytes[0] === 0x89 &&
		bytes[1] === 0x50 &&
		bytes[2] === 0x4e &&
		bytes[3] === 0x47 &&
		bytes[4] === 0x0d &&
		bytes[5] === 0x0a &&
		bytes[6] === 0x1a &&
		bytes[7] === 0x0a
	) {
		return 'png';
	}

	// JPEG: FF D8 FF
	if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
		return 'jpeg';
	}

	// GIF: GIF87a or GIF89a
	if (
		bytes.length >= 6 &&
		matchesAscii(bytes, 0, 'GIF8') &&
		(bytes[4] === 0x37 || bytes[4] === 0x39) &&
		bytes[5] === 0x61
	) {
		return 'gif';
	}

	// WebP: RIFF....WEBP
	if (bytes.length >= 12 && matchesAscii(bytes, 0, 'RIFF') && matchesAscii(bytes, 8, 'WEBP')) {
		return 'webp';
	}

	// BMP: BM
	if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
		return 'bmp';
	}

	// TIFF: II*\0 (LE) or MM\0* (BE)
	if (
		bytes.length >= 4 &&
		((bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
			(bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a))
	) {
		return 'tiff';
	}

	// ICO: 00 00 01 00
	if (
		bytes.length >= 4 &&
		bytes[0] === 0x00 &&
		bytes[1] === 0x00 &&
		bytes[2] === 0x01 &&
		bytes[3] === 0x00
	) {
		return 'ico';
	}

	// AVIF / HEIF container: ....ftyp<brand>
	if (bytes.length >= 12 && matchesAscii(bytes, 4, 'ftyp')) {
		const brand = String.fromCharCode(
			bytes[8] ?? 0,
			bytes[9] ?? 0,
			bytes[10] ?? 0,
			bytes[11] ?? 0,
		).toLowerCase();
		if (
			brand === 'avif' ||
			brand === 'avis' ||
			brand === 'mif1' ||
			brand === 'msf1' ||
			brand === 'heic' ||
			brand === 'heix'
		) {
			return 'avif';
		}
	}

	if (looksLikeSvg(bytes)) {
		return 'svg';
	}

	return null;
}

/**
 * Validate a File/Blob's leading 64 magic bytes instead of trusting MIME type
 * or file extension alone.
 */
export async function validateImageMagicBytes(
	file: Blob,
	options?: { allowSvg?: boolean | undefined },
): Promise<MagicByteValidation> {
	if (file.size === 0) {
		return { valid: false, format: null, reason: 'File is empty.' };
	}

	try {
		const header = await file.slice(0, MAGIC_BYTE_HEADER_LENGTH).arrayBuffer();
		const format = detectImageFormatFromBytes(new Uint8Array(header));
		if (!format) {
			return { valid: false, format: null, reason: 'Unrecognized image file signature.' };
		}
		if (format === 'svg' && options?.allowSvg === false) {
			return { valid: false, format: 'svg', reason: 'SVG input is not allowed here.' };
		}
		return { valid: true, format };
	} catch {
		return { valid: false, format: null, reason: 'Could not read file header.' };
	}
}

/**
 * Guard against decompression-bomb images before allocating full RGBA buffers.
 */
export function validateImageDimensions(
	width: number,
	height: number,
	limits?: DimensionLimits,
): DimensionValidation {
	const maxPixels = limits?.maxPixels ?? MAX_IMAGE_PIXELS;
	const maxDimension = limits?.maxDimension ?? MAX_IMAGE_DIMENSION;

	if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
		return { valid: false, pixels: 0, reason: 'Image dimensions must be positive integers.' };
	}

	if (width > maxDimension || height > maxDimension) {
		return {
			valid: false,
			pixels: width * height,
			reason: `Image axis exceeds ${maxDimension} px safety limit (${width}×${height}).`,
		};
	}

	const pixels = width * height;
	if (pixels > maxPixels) {
		const mp = (pixels / 1_000_000).toFixed(1);
		const limitMp = Math.round(maxPixels / 1_000_000);
		return {
			valid: false,
			pixels,
			reason: `Image exceeds ${limitMp} MP safety limit (${mp} MP).`,
		};
	}

	return { valid: true, pixels };
}
