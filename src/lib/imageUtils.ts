// ═══════════════════════════════════════════════════════════════════
// PicEdit — Shared Image Utilities
// ═══════════════════════════════════════════════════════════════════

import type { ImageInfo, OutputFormat } from '@/types';

/** Create an offscreen canvas of the given dimensions */
export function createCanvas(width: number, height: number): HTMLCanvasElement {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	return canvas;
}

/** Load an image element from a data URL or src string */
export async function loadImage(src: string): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const img = new Image();
		img.crossOrigin = 'anonymous';
		img.onload = () => resolve(img);
		img.onerror = reject;
		img.src = src;
	});
}

/** Read a File as a data URL string */
export async function fileToDataUrl(file: File): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(reader.result as string);
		reader.onerror = reject;
		reader.readAsDataURL(file);
	});
}

/** Extract metadata from a File object (width/height set to 0 until image loads) */
export function getImageInfo(file: File): ImageInfo {
	const lastDot = file.name.lastIndexOf('.');
	const fileName = lastDot > 0 ? file.name.substring(0, lastDot) : file.name;
	return {
		fileName,
		fileSize: file.size,
		width: 0,
		height: 0,
		type: file.type,
	};
}

/** Generate a unique string ID */
export function generateId(): string {
	return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
}

/** Format bytes to human-readable string (e.g. 1.2 MB) */
export function formatBytes(bytes: number): string {
	if (bytes === 0) return '0 B';
	const sign = bytes < 0 ? '-' : '';
	const abs = Math.abs(bytes);
	const k = 1024;
	const sizes = ['B', 'KB', 'MB', 'GB'];
	const i = Math.floor(Math.log(abs) / Math.log(k));
	return `${sign}${parseFloat((abs / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

/** Estimate the raw byte size of a base64 data URL */
export function estimateDataUrlSize(dataUrl: string): number {
	const base64Length = dataUrl.split(',')[1]?.length || 0;
	return Math.round((base64Length * 3) / 4);
}

/** Calculate compression percentage between two sizes */
export function calculateCompressionPercent(originalSize: number, newSize: number): number {
	if (originalSize === 0) return 0;
	return Math.round((1 - newSize / originalSize) * 100);
}

/** Convert data URL to Blob */
export async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
	const res = await fetch(dataUrl);
	return res.blob();
}

/** Get extension string from OutputFormat */
export function formatToExtension(format: OutputFormat): string {
	const map: Record<OutputFormat, string> = {
		'image/png': 'png',
		'image/jpeg': 'jpg',
		'image/webp': 'webp',
	};
	return map[format];
}

/** Download a data URL as a file */
export function triggerDownload(dataUrl: string, filename: string): void {
	const link = document.createElement('a');
	link.download = filename;
	link.href = dataUrl;
	link.click();
}

/** Convert a Blob to a data URL string */
export function blobToDataUrl(blob: Blob): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(reader.result as string);
		reader.onerror = () => reject(new Error('Failed to read blob'));
		reader.readAsDataURL(blob);
	});
}

/** Format bytes-per-second to human-readable speed string */
export function formatSpeed(bytesPerSec: number): string {
	if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(0)} KB/s`;
	return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
}

// ── Worker Timeout ──────────────────────────────────────────────────────────

const BASE_TIMEOUT_MS = 30_000;
const MS_PER_MB = 10_000;
const MS_PER_MEGAPIXEL = 5_000;

/**
 * Compute a generous worker timeout based on input size.
 * Uses file byte-size when available, pixel dimensions when not.
 *
 * Formula: 30s base + 10s per MB of file size + 5s per megapixel.
 */
export function workerTimeout(
	opts: { fileSize?: number; width?: number; height?: number } = {},
): number {
	let ms = BASE_TIMEOUT_MS;
	if (opts.fileSize && opts.fileSize > 0) {
		ms += (opts.fileSize / (1024 * 1024)) * MS_PER_MB;
	}
	if (opts.width && opts.height) {
		ms += ((opts.width * opts.height) / 1_000_000) * MS_PER_MEGAPIXEL;
	}
	return Math.max(BASE_TIMEOUT_MS, Math.round(ms));
}

/** Map a format or extension name to its canonical MIME type. */
export function getMimeType(format: string): string {
	switch (format.trim().toLowerCase().replace(/^\./, '')) {
		case 'jpeg':
		case 'jpg':
			return 'image/jpeg';
		case 'png':
			return 'image/png';
		case 'webp':
			return 'image/webp';
		case 'avif':
			return 'image/avif';
		case 'bmp':
			return 'image/bmp';
		case 'tiff':
		case 'tif':
			return 'image/tiff';
		case 'ico':
			return 'image/x-icon';
		case 'svg':
			return 'image/svg+xml';
		case 'pdf':
			return 'application/pdf';
		default:
			return 'application/octet-stream';
	}
}
