/**
 * Compression-specific utility functions (main-thread pure Canvas fallback).
 * Used when the Web Worker pool is unavailable — does NOT spawn a second worker.
 */

import type {
	CompressorConfig,
	ContentClass,
	TargetBudgetInfo,
} from '@/features/img-compressor/types';
import { getMimeType } from '@/lib/imageUtils';
import { encodeToTargetBytes } from '@/lib/targetSizeEncode';

export interface CompressedResult {
	blob: Blob;
	/** Revocable Object URL (`blob:`) created on the main thread for preview rendering. */
	dataUrl: string;
	width: number;
	height: number;
	originalSize: number;
	compressedSize: number;
	compressionRatio: number;
	format: string;
	ssim?: number | undefined;
	msSsim?: number | undefined;
	contentClass?: ContentClass | undefined;
	targetBudget?: TargetBudgetInfo | undefined;
	keptOriginal?: boolean | undefined;
	metadataStripped?: boolean | undefined;
	usedNativePng?: boolean | undefined;
}

async function decodeOrientedBitmap(file: File): Promise<ImageBitmap> {
	try {
		return await createImageBitmap(file, { imageOrientation: 'from-image' });
	} catch {
		return createImageBitmap(file);
	}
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
	let targetBudget: TargetBudgetInfo | undefined;

	try {
		bitmap = await decodeOrientedBitmap(file);
		width = bitmap.width;
		height = bitmap.height;

		if (
			config.maxDimension > 0 &&
			(width > config.maxDimension || height > config.maxDimension)
		) {
			const scale = config.maxDimension / Math.max(width, height);
			width = Math.max(1, Math.round(width * scale));
			height = Math.max(1, Math.round(height * scale));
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
			const activeCanvas = canvas;
			const targetRes = await encodeToTargetBytes(
				(q) => activeCanvas.convertToBlob({ type: mimeType, quality: q }),
				{
					maxBytes: config.targetSize,
					minBytes: config.targetMinSize > 0 ? config.targetMinSize : 0,
					minQuality: 0.05,
					maxQuality: 0.98,
					maxIterations: 10,
					fillRatio: 0.9,
				},
			);
			blob = targetRes.blob;
			targetBudget = {
				withinBudget: targetRes.withinBudget,
				exceededMax: targetRes.exceededMax,
				belowMin: targetRes.belowMin,
				targetBytes: config.targetSize,
				minBytes: config.targetMinSize > 0 ? config.targetMinSize : undefined,
				quality: targetRes.quality,
			};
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

	const dataUrl = URL.createObjectURL(blob);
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
		targetBudget,
		metadataStripped: config.metadataPolicy === 'strip-all',
	};
}
