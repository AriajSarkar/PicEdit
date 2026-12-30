/**
 * Compression-specific utility functions (main-thread pure Canvas fallback).
 * Used when the Web Worker pool is unavailable — does NOT spawn a second worker.
 */

import type { CompressorConfig } from '@/features/img-compressor/types';
import { blobToDataUrl, getMimeType } from '@/lib/imageUtils';

export interface CompressedResult {
	blob: Blob;
	dataUrl: string;
	width: number;
	height: number;
	originalSize: number;
	compressedSize: number;
	compressionRatio: number;
	format: string;
	ssim?: number | undefined;
}

/**
 * Compress an image file on the main thread using Canvas encoding.
 */
export async function compressImage(
	file: File,
	config: CompressorConfig,
	onProgress?: (stage: string, percent: number) => void,
): Promise<CompressedResult> {
	onProgress?.('Loading image', 10);

	let bitmap: ImageBitmap | null = null;
	let canvas: OffscreenCanvas | null = null;
	let blob: Blob;
	let width = 0;
	let height = 0;

	try {
		bitmap = await createImageBitmap(file);
		width = bitmap.width;
		height = bitmap.height;

		if (
			config.maxDimension > 0 &&
			(width > config.maxDimension || height > config.maxDimension)
		) {
			const scale = config.maxDimension / Math.max(width, height);
			width = Math.round(width * scale);
			height = Math.round(height * scale);
		}

		onProgress?.('Processing', 30);

		canvas = new OffscreenCanvas(width, height);
		const ctx = canvas.getContext('2d');
		if (!ctx) {
			throw new Error('Failed to get 2D canvas context');
		}
		ctx.drawImage(bitmap, 0, 0, width, height);
		bitmap.close();
		bitmap = null;

		onProgress?.('Encoding', 80);

		const mimeType = getMimeType(config.format);
		const quality = config.format === 'png' ? undefined : config.quality;

		if (config.targetSize > 0 && config.format !== 'png') {
			blob = await binarySearchQuality(canvas, mimeType, config.targetSize);
		} else {
			blob = await canvas.convertToBlob(
				quality !== undefined ? { type: mimeType, quality } : { type: mimeType },
			);
		}
		if (blob.size === 0) {
			throw new Error(
				'Canvas encoding produced an empty file (image may exceed browser limits).',
			);
		}
	} finally {
		bitmap?.close();
		if (canvas) {
			canvas.width = 0;
			canvas.height = 0;
		}
	}

	onProgress?.('Finalizing', 95);

	const dataUrl = await blobToDataUrl(blob);
	const originalSize = file.size;
	const compressedSize = blob.size;

	onProgress?.('Done', 100);

	return {
		blob,
		dataUrl,
		width,
		height,
		originalSize,
		compressedSize,
		compressionRatio: originalSize > 0 ? (1 - compressedSize / originalSize) * 100 : 0,
		format: config.format,
	};
}

/**
 * Binary search for the quality that produces a file closest to targetSize.
 */
async function binarySearchQuality(
	canvas: OffscreenCanvas,
	mimeType: string,
	targetSize: number,
	maxIterations: number = 8,
): Promise<Blob> {
	let lo = 0.01;
	let hi = 1.0;
	let bestBlob = await canvas.convertToBlob({ type: mimeType, quality: hi });

	for (let i = 0; i < maxIterations; i++) {
		const mid = (lo + hi) / 2;
		const blob = await canvas.convertToBlob({ type: mimeType, quality: mid });

		if (blob.size <= targetSize) {
			bestBlob = blob;
			lo = mid;
		} else {
			hi = mid;
		}

		if (Math.abs(blob.size - targetSize) / targetSize < 0.05) {
			bestBlob = blob;
			break;
		}
	}

	return bestBlob;
}
