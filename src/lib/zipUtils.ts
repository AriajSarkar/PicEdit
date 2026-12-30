// ═══════════════════════════════════════════════════════════════════
// PicEdit — Streaming & Chunked ZIP Creator (Store method, zero deps)
//
// - Tier 1: direct-to-disk streaming via `window.showSaveFilePicker`
// - Tier 2: sequential chunked `BlobPart[]` (never holds decoded copies
//   of all files in RAM simultaneously)
// - Sanitizes filenames against zip-slip / reserved names and dedupes
//   case-insensitively.
// ═══════════════════════════════════════════════════════════════════

import { CRC32_INIT, crc32, crc32Finalize, crc32Update } from './crc32';
import { dedupeFilename } from './fileUtils';

export const DOWNLOAD_REVOKE_DELAY_MS = 10_000;

const ZIP32_MAX_ENTRIES = 0xffff;
const ZIP32_MAX_BYTES = 0xffffffff;
const UTF8_FLAG = 0x0800;
const DATA_DESCRIPTOR_FLAG = 0x0008;
const UTF8_ENCODER = new TextEncoder();

export interface ZipEntry {
	name: string;
	data: Uint8Array;
}

export interface ZipBlobEntry {
	name: string;
	blob: Blob;
}

export interface StreamingZipOptions {
	signal?: AbortSignal | undefined;
	onProgress?: ((completed: number, total: number) => void) | undefined;
}

interface FileSystemWritableLike {
	write: (data: BufferSource | Blob | string) => Promise<void>;
	close: () => Promise<void>;
	abort?: (reason?: unknown) => Promise<void>;
}

interface FileSystemFileHandleLike {
	createWritable: () => Promise<FileSystemWritableLike>;
}

type SaveFilePickerFn = (options?: {
	suggestedName?: string;
	types?: { description?: string; accept: Record<string, string[]> }[];
}) => Promise<FileSystemFileHandleLike>;

function toBlobPart(data: Uint8Array): Uint8Array<ArrayBuffer> {
	if (
		data.buffer instanceof ArrayBuffer &&
		data.byteOffset === 0 &&
		data.byteLength === data.buffer.byteLength
	) {
		return data as Uint8Array<ArrayBuffer>;
	}
	const copy = new Uint8Array(data.byteLength);
	copy.set(data);
	return copy;
}

function buildLocalHeader(
	nameBytes: Uint8Array,
	flags: number,
	crc: number,
	size: number,
): Uint8Array<ArrayBuffer> {
	const header = new Uint8Array(30 + nameBytes.length);
	const view = new DataView(header.buffer);
	view.setUint32(0, 0x04034b50, true);
	view.setUint16(4, 20, true);
	view.setUint16(6, flags, true);
	view.setUint16(8, 0, true); // Store
	view.setUint16(10, 0, true);
	view.setUint16(12, 0, true);
	view.setUint32(14, crc, true);
	view.setUint32(18, size, true);
	view.setUint32(22, size, true);
	view.setUint16(26, nameBytes.length, true);
	view.setUint16(28, 0, true);
	header.set(nameBytes, 30);
	return header;
}

function buildDataDescriptor(crc: number, size: number): Uint8Array<ArrayBuffer> {
	const desc = new Uint8Array(16);
	const view = new DataView(desc.buffer);
	view.setUint32(0, 0x08074b50, true);
	view.setUint32(4, crc, true);
	view.setUint32(8, size, true);
	view.setUint32(12, size, true);
	return desc;
}

function buildCentralDirEntry(
	nameBytes: Uint8Array,
	flags: number,
	crc: number,
	size: number,
	localHeaderOffset: number,
): Uint8Array<ArrayBuffer> {
	const entry = new Uint8Array(46 + nameBytes.length);
	const view = new DataView(entry.buffer);
	view.setUint32(0, 0x02014b50, true);
	view.setUint16(4, 20, true);
	view.setUint16(6, 20, true);
	view.setUint16(8, flags, true);
	view.setUint16(10, 0, true); // Store
	view.setUint16(12, 0, true);
	view.setUint16(14, 0, true);
	view.setUint32(16, crc, true);
	view.setUint32(20, size, true);
	view.setUint32(24, size, true);
	view.setUint16(28, nameBytes.length, true);
	view.setUint16(30, 0, true);
	view.setUint16(32, 0, true);
	view.setUint16(34, 0, true);
	view.setUint16(36, 0, true);
	view.setUint32(38, 0, true);
	view.setUint32(42, localHeaderOffset, true);
	entry.set(nameBytes, 46);
	return entry;
}

function buildEocd(entryCount: number, cdSize: number, cdOffset: number): Uint8Array<ArrayBuffer> {
	const eocd = new Uint8Array(22);
	const view = new DataView(eocd.buffer);
	view.setUint32(0, 0x06054b50, true);
	view.setUint16(4, 0, true);
	view.setUint16(6, 0, true);
	view.setUint16(8, entryCount, true);
	view.setUint16(10, entryCount, true);
	view.setUint32(12, cdSize, true);
	view.setUint32(16, cdOffset, true);
	view.setUint16(20, 0, true);
	return eocd;
}

function assertZip32Limits(entryCount: number, totalBytes: number): void {
	if (entryCount > ZIP32_MAX_ENTRIES) {
		throw new Error(`ZIP archive exceeds ${ZIP32_MAX_ENTRIES} file limit.`);
	}
	if (totalBytes > ZIP32_MAX_BYTES) {
		throw new Error('ZIP archive exceeds 4 GiB ZIP32 limit. Export in smaller batches.');
	}
}

function throwIfAborted(signal?: AbortSignal): void {
	if (signal?.aborted) {
		throw new DOMException('ZIP export cancelled', 'AbortError');
	}
}

async function computeBlobCrc32(blob: Blob, signal?: AbortSignal): Promise<number> {
	let crc = CRC32_INIT;
	if (typeof blob.stream === 'function') {
		const reader = blob.stream().getReader();
		try {
			while (true) {
				throwIfAborted(signal);
				const { value, done } = await reader.read();
				if (done) break;
				if (value) crc = crc32Update(crc, value);
			}
		} finally {
			reader.releaseLock();
		}
		return crc32Finalize(crc);
	}
	throwIfAborted(signal);
	const buf = await blob.arrayBuffer();
	return crc32Finalize(crc32Update(crc, new Uint8Array(buf)));
}

/**
 * Create a ZIP Blob synchronously from in-memory byte arrays.
 * Sanitizes filenames against zip-slip / reserved names and deduplicates collisions.
 */
export function createZip(entries: readonly ZipEntry[]): Blob {
	assertZip32Limits(entries.length, 0);

	const parts: BlobPart[] = [];
	const centralDir: Uint8Array<ArrayBuffer>[] = [];
	const usedNames = new Set<string>();
	let offset = 0;

	for (const entry of entries) {
		const safeName = dedupeFilename(entry.name, usedNames);
		const nameBytes = UTF8_ENCODER.encode(safeName);
		const crc = crc32(entry.data);
		const size = entry.data.length;

		assertZip32Limits(entries.length, offset + 30 + nameBytes.length + size);

		const localHeader = buildLocalHeader(nameBytes, UTF8_FLAG, crc, size);
		parts.push(localHeader);
		parts.push(toBlobPart(entry.data));

		centralDir.push(buildCentralDirEntry(nameBytes, UTF8_FLAG, crc, size, offset));
		offset += localHeader.length + size;
	}

	const cdSize = centralDir.reduce((sum, entry) => sum + entry.length, 0);
	assertZip32Limits(entries.length, offset + cdSize + 22);
	parts.push(...centralDir, buildEocd(entries.length, cdSize, offset));

	return new Blob(parts, { type: 'application/zip' });
}

/**
 * Tier 2 chunked ZIP builder: reads one Blob at a time only for incremental CRC-32,
 * keeping original Blob references in `BlobPart[]` (no full decoded copy in RAM).
 */
export async function createZipFromBlobs(
	entries: readonly ZipBlobEntry[],
	options?: StreamingZipOptions,
): Promise<Blob> {
	assertZip32Limits(entries.length, 0);

	const parts: BlobPart[] = [];
	const centralDir: Uint8Array<ArrayBuffer>[] = [];
	const usedNames = new Set<string>();
	let offset = 0;

	for (let i = 0; i < entries.length; i++) {
		throwIfAborted(options?.signal);
		const entry = entries[i]!;
		const safeName = dedupeFilename(entry.name, usedNames);
		const nameBytes = UTF8_ENCODER.encode(safeName);
		const size = entry.blob.size;
		const crc = await computeBlobCrc32(entry.blob, options?.signal);

		assertZip32Limits(entries.length, offset + 30 + nameBytes.length + size);

		const localHeader = buildLocalHeader(nameBytes, UTF8_FLAG, crc, size);
		parts.push(localHeader);
		parts.push(entry.blob);

		centralDir.push(buildCentralDirEntry(nameBytes, UTF8_FLAG, crc, size, offset));
		offset += localHeader.length + size;
		options?.onProgress?.(i + 1, entries.length);
	}

	const cdSize = centralDir.reduce((sum, entry) => sum + entry.length, 0);
	assertZip32Limits(entries.length, offset + cdSize + 22);
	parts.push(...centralDir, buildEocd(entries.length, cdSize, offset));

	return new Blob(parts, { type: 'application/zip' });
}

/**
 * Tier 1 direct-to-disk streaming ZIP via File System Access API (`showSaveFilePicker`).
 * Returns `'unsupported'` when unavailable so callers can fall back to `createZipFromBlobs`.
 */
export async function streamZipToFilePicker(
	entries: readonly ZipBlobEntry[],
	suggestedName: string,
	options?: StreamingZipOptions,
): Promise<'saved' | 'cancelled' | 'unsupported'> {
	if (typeof window === 'undefined' || !window.isSecureContext) return 'unsupported';
	const picker = (window as Window & { showSaveFilePicker?: SaveFilePickerFn })
		.showSaveFilePicker;
	if (typeof picker !== 'function') return 'unsupported';

	assertZip32Limits(entries.length, 0);

	let handle: FileSystemFileHandleLike;
	try {
		handle = await picker({
			suggestedName,
			types: [{ description: 'ZIP Archive', accept: { 'application/zip': ['.zip'] } }],
		});
	} catch (err) {
		if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled';
		return 'unsupported';
	}

	const writable = await handle.createWritable();
	const centralDir: Uint8Array<ArrayBuffer>[] = [];
	const usedNames = new Set<string>();
	const flags = UTF8_FLAG | DATA_DESCRIPTOR_FLAG;
	let offset = 0;

	try {
		for (let i = 0; i < entries.length; i++) {
			throwIfAborted(options?.signal);
			const entry = entries[i]!;
			const safeName = dedupeFilename(entry.name, usedNames);
			const nameBytes = UTF8_ENCODER.encode(safeName);

			const localHeader = buildLocalHeader(nameBytes, flags, 0, 0);
			await writable.write(localHeader);

			let crc = CRC32_INIT;
			let size = 0;

			if (typeof entry.blob.stream === 'function') {
				const reader = entry.blob.stream().getReader();
				try {
					while (true) {
						throwIfAborted(options?.signal);
						const { value, done } = await reader.read();
						if (done) break;
						if (value && value.byteLength > 0) {
							crc = crc32Update(crc, value);
							size += value.byteLength;
							await writable.write(toBlobPart(value));
						}
					}
				} finally {
					reader.releaseLock();
				}
			} else {
				const bytes = new Uint8Array(await entry.blob.arrayBuffer());
				crc = crc32Update(crc, bytes);
				size = bytes.byteLength;
				await writable.write(toBlobPart(bytes));
			}

			const finalCrc = crc32Finalize(crc);
			const descriptor = buildDataDescriptor(finalCrc, size);
			await writable.write(descriptor);

			assertZip32Limits(
				entries.length,
				offset + localHeader.length + size + descriptor.length,
			);
			centralDir.push(buildCentralDirEntry(nameBytes, flags, finalCrc, size, offset));
			offset += localHeader.length + size + descriptor.length;
			options?.onProgress?.(i + 1, entries.length);
		}

		const cdSize = centralDir.reduce((sum, entry) => sum + entry.length, 0);
		assertZip32Limits(entries.length, offset + cdSize + 22);
		for (const cdEntry of centralDir) {
			await writable.write(cdEntry);
		}
		await writable.write(buildEocd(entries.length, cdSize, offset));
		await writable.close();
		return 'saved';
	} catch (err) {
		await writable.abort?.(err).catch(() => {});
		if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled';
		throw err;
	}
}

/**
 * Trigger a browser download for a Blob with delayed Object URL revocation
 * so mobile browsers (Safari/iOS/Firefox) do not truncate large downloads.
 */
export function triggerBlobDownload(
	blob: Blob,
	filename: string,
	revokeDelayMs = DOWNLOAD_REVOKE_DELAY_MS,
): void {
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	a.rel = 'noopener';
	a.style.display = 'none';
	document.body.appendChild(a);
	a.click();
	document.body.removeChild(a);
	window.setTimeout(() => URL.revokeObjectURL(url), revokeDelayMs);
}

/** Download a Blob as a file (alias of `triggerBlobDownload`). */
export function downloadBlob(blob: Blob, filename: string): void {
	triggerBlobDownload(blob, filename);
}
