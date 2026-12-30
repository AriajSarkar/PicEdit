/**
 * Unified Image Resizer v2 processing core.
 *
 * Shared by `resizeWorker.ts` (Web Worker) and `resizeImage.ts` (main-thread fallback)
 * with zero React or `@/` alias dependencies (relative imports only for Turbopack workers).
 */

import type { ResizerWasmModule } from '@/types/wasm';
import { encodeToTargetBytes } from '../../../lib/targetSizeEncode';
import type { CropRect, FocalPoint, ResizerConfig, TargetCompliance } from '../types';
import {
	calculateOutputDimensions,
	clampCropRect,
	computeContainRect,
	computeCropRectFromFocus,
	getCoverTargetDimensions,
	isSmartFillFit,
} from './dimensions';
import { findPreset } from './resizePresets';
import { composeSmartFillCanvas, type AnyCanvas, type AnyCtx } from './backgroundFill';

// ── Canvas helpers ──────────────────────────────────────────────────────────

export function resetCanvas(canvas: AnyCanvas | null): void {
	if (canvas) {
		canvas.width = 0;
		canvas.height = 0;
	}
}

export function makeCanvas(w: number, h: number): { canvas: AnyCanvas; ctx: AnyCtx } {
	const safeW = Math.max(1, Math.round(w));
	const safeH = Math.max(1, Math.round(h));
	if (typeof OffscreenCanvas === 'undefined') {
		throw new Error('OffscreenCanvas is unavailable in this browser');
	}
	const c = new OffscreenCanvas(safeW, safeH);
	const ctx = c.getContext('2d');
	if (!ctx) throw new Error('Canvas 2D context unavailable');
	return { canvas: c, ctx };
}

export function canvasToBlob(canvas: AnyCanvas, type: string, quality?: number): Promise<Blob> {
	return canvas.convertToBlob(quality !== undefined ? { type, quality } : { type });
}

export function resolveOutputMime(
	config: Pick<ResizerConfig, 'outputFormat'>,
	originalType: string,
	forceJpeg?: boolean,
): string {
	if (forceJpeg) return 'image/jpeg';
	if (config.outputFormat === 'preserve') {
		if (originalType === 'image/png') return 'image/png';
		if (originalType === 'image/webp') return 'image/webp';
		return 'image/jpeg';
	}
	if (config.outputFormat === 'jpeg') return 'image/jpeg';
	if (config.outputFormat === 'png') return 'image/png';
	return 'image/webp';
}

export async function decodeOrientedBitmap(file: File): Promise<ImageBitmap> {
	try {
		return await createImageBitmap(file, { imageOrientation: 'from-image' });
	} catch {
		return createImageBitmap(file);
	}
}

export function bitmapToRGBA(bitmap: ImageBitmap): { data: Uint8Array; w: number; h: number } {
	const w = bitmap.width;
	const h = bitmap.height;
	const { canvas, ctx } = makeCanvas(w, h);
	try {
		ctx.drawImage(bitmap, 0, 0);
		const imgData = ctx.getImageData(0, 0, w, h);
		return { data: new Uint8Array(imgData.data.buffer), w, h };
	} finally {
		resetCanvas(canvas);
	}
}

function rgbaToCanvas(rgba: Uint8Array, w: number, h: number): AnyCanvas {
	const { canvas, ctx } = makeCanvas(w, h);
	const copy = new Uint8ClampedArray(rgba.length);
	copy.set(rgba);
	ctx.putImageData(new ImageData(copy, w, h), 0, 0);
	return canvas;
}

// ── Encoding with optional Target-KB closed loop ────────────────────────────

export async function encodeCanvasResult(
	canvas: AnyCanvas,
	mimeType: string,
	baseQuality: number,
	targetMaxKB: number,
	targetMinKB: number,
): Promise<{ blob: Blob; targetCompliance?: TargetCompliance | undefined }> {
	const quality = mimeType === 'image/png' ? undefined : baseQuality;
	const supportsQuality = mimeType === 'image/jpeg' || mimeType === 'image/webp';
	const maxBytes = targetMaxKB > 0 ? Math.round(targetMaxKB * 1024) : 0;
	const minBytes = targetMinKB > 0 ? Math.round(targetMinKB * 1024) : 0;

	if (maxBytes <= 0 || !supportsQuality) {
		const blob = await canvasToBlob(canvas, mimeType, quality);
		return { blob };
	}

	const result = await encodeToTargetBytes((q) => canvasToBlob(canvas, mimeType, q), {
		maxBytes,
		minBytes,
	});
	return {
		blob: result.blob,
		targetCompliance: {
			targetMaxBytes: maxBytes,
			targetMinBytes: minBytes,
			withinBudget: result.withinBudget,
			exceededMax: result.exceededMax,
			belowMin: result.belowMin,
			quality: result.quality,
		},
	};
}

// ── WASM / Canvas resize primitives ─────────────────────────────────────────

export function pickSmartCrop(
	wasm: ResizerWasmModule | null,
	rgba: Uint8Array,
	srcW: number,
	srcH: number,
	dstW: number,
	dstH: number,
	cropMode: ResizerConfig['cropMode'],
	focalPoint: FocalPoint | undefined,
): CropRect {
	if (focalPoint && (cropMode === 'pin' || cropMode === 'auto')) {
		return computeCropRectFromFocus(srcW, srcH, dstW, dstH, focalPoint);
	}
	if (cropMode === 'auto' && wasm) {
		try {
			const rect = wasm.suggest_smart_crop(rgba, srcW, srcH, dstW, dstH);
			if (rect.length >= 4) {
				const rx = rect[0] ?? 0;
				const ry = rect[1] ?? 0;
				const rw = rect[2] ?? srcW;
				const rh = rect[3] ?? srcH;
				if (rw > 0 && rh > 0) {
					return clampCropRect({ x: rx, y: ry, w: rw, h: rh }, srcW, srcH);
				}
			}
		} catch {
			/* fall back to centered crop */
		}
	}
	return computeCropRectFromFocus(srcW, srcH, dstW, dstH, focalPoint);
}

export function resizeToCanvasWithWasmOrFallback(
	wasm: ResizerWasmModule | null,
	bitmap: ImageBitmap,
	rgba: Uint8Array | null,
	origW: number,
	origH: number,
	crop: CropRect | null,
	outW: number,
	outH: number,
	filter: ResizerConfig['filter'],
	autoSharpen: boolean,
): AnyCanvas {
	if (wasm && rgba) {
		try {
			const pixels = crop
				? wasm.resize_crop_rgba(
						rgba,
						origW,
						origH,
						crop.x,
						crop.y,
						crop.w,
						crop.h,
						outW,
						outH,
						filter,
						autoSharpen,
					)
				: wasm.resize_with_filter(rgba, origW, origH, outW, outH, filter, autoSharpen);
			// Copy out of WASM linear memory before ImageData wraps it
			const safeCopy = new Uint8Array(pixels);
			return rgbaToCanvas(safeCopy, outW, outH);
		} catch {
			/* fall through to Canvas fallback */
		}
	}

	const { canvas, ctx } = makeCanvas(outW, outH);
	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = 'high';
	if (crop) {
		ctx.drawImage(bitmap, crop.x, crop.y, crop.w, crop.h, 0, 0, outW, outH);
	} else {
		ctx.drawImage(bitmap, 0, 0, outW, outH);
	}
	return canvas;
}

// ── Public single, pack, carousel, and saliency pipelines ───────────────────

export interface EncodedResizeOutput {
	blob: Blob;
	width: number;
	height: number;
	originalSize: number;
	newSize: number;
	format: string;
	targetCompliance?: TargetCompliance | undefined;
}

export interface CoreResizeOptions {
	crop?: CropRect | undefined;
	focalPoint?: FocalPoint | undefined;
	onProgress?: ((stage: string, percent: number) => void) | undefined;
	checkCancelled?: (() => void) | undefined;
}

export async function runCoreResize(
	wasm: ResizerWasmModule | null,
	file: File,
	config: ResizerConfig,
	options: CoreResizeOptions = {},
): Promise<EncodedResizeOutput> {
	const { crop, focalPoint, onProgress, checkCancelled } = options;
	let bitmap: ImageBitmap | null = null;
	let outCanvas: AnyCanvas | null = null;
	let fgCanvas: AnyCanvas | null = null;

	try {
		onProgress?.('Loading image', 10);
		bitmap = await decodeOrientedBitmap(file);
		checkCancelled?.();

		const origW = bitmap.width;
		const origH = bitmap.height;
		const preset = config.method === 'preset' ? findPreset(config.presetId) : undefined;
		const mimeType = resolveOutputMime(config, file.type, preset?.forceJpeg);
		const targetMaxKB =
			config.targetMaxKB > 0 ? config.targetMaxKB : (preset?.targetMaxKB ?? 0);
		const targetMinKB =
			config.targetMinKB > 0 ? config.targetMinKB : (preset?.targetMinKB ?? 0);

		const isCover = config.fit === 'cover' && config.method !== 'percentage';
		const isSmartFill = isSmartFillFit(config.fit) && config.method !== 'percentage';
		const rawDims = calculateOutputDimensions(origW, origH, config);
		const { targetW, targetH } =
			isCover || isSmartFill
				? getCoverTargetDimensions(config, rawDims.width, rawDims.height)
				: { targetW: rawDims.width, targetH: rawDims.height };

		const clampedExplicitCrop =
			crop && crop.w > 0 && crop.h > 0 ? clampCropRect(crop, origW, origH) : null;

		onProgress?.('Extracting pixels', 28);
		const rgba = wasm ? bitmapToRGBA(bitmap).data : null;
		checkCancelled?.();

		if (isSmartFill) {
			onProgress?.('Smart background fill', 55);
			const srcW = clampedExplicitCrop ? clampedExplicitCrop.w : origW;
			const srcH = clampedExplicitCrop ? clampedExplicitCrop.h : origH;
			const fgRect = computeContainRect(srcW, srcH, targetW, targetH);
			fgCanvas = resizeToCanvasWithWasmOrFallback(
				wasm,
				bitmap,
				rgba,
				origW,
				origH,
				clampedExplicitCrop,
				fgRect.w,
				fgRect.h,
				config.filter,
				config.autoSharpen,
			);
			outCanvas = composeSmartFillCanvas(
				bitmap,
				fgCanvas,
				targetW,
				targetH,
				fgRect,
				config.fit,
				config.fillColor,
				makeCanvas,
			);
			resetCanvas(fgCanvas);
			fgCanvas = null;
		} else {
			let effectiveCrop = clampedExplicitCrop;
			if (!effectiveCrop && isCover && rgba) {
				effectiveCrop = pickSmartCrop(
					wasm,
					rgba,
					origW,
					origH,
					targetW,
					targetH,
					config.cropMode,
					focalPoint,
				);
			} else if (!effectiveCrop && isCover) {
				effectiveCrop = computeCropRectFromFocus(
					origW,
					origH,
					targetW,
					targetH,
					focalPoint,
				);
			}

			onProgress?.(wasm ? 'WASM linear-light resize' : 'Canvas resize', 55);
			outCanvas = resizeToCanvasWithWasmOrFallback(
				wasm,
				bitmap,
				rgba,
				origW,
				origH,
				effectiveCrop,
				targetW,
				targetH,
				config.filter,
				config.autoSharpen,
			);
		}

		checkCancelled?.();
		onProgress?.(targetMaxKB > 0 ? 'Fitting target KB' : 'Encoding', 82);
		const encoded = await encodeCanvasResult(
			outCanvas,
			mimeType,
			config.quality,
			targetMaxKB,
			targetMinKB,
		);
		onProgress?.('Done', 100);

		return {
			blob: encoded.blob,
			width: targetW,
			height: targetH,
			originalSize: file.size,
			newSize: encoded.blob.size,
			format: mimeType.replace('image/', ''),
			...(encoded.targetCompliance !== undefined
				? { targetCompliance: encoded.targetCompliance }
				: {}),
		};
	} finally {
		resetCanvas(fgCanvas);
		resetCanvas(outCanvas);
		bitmap?.close();
	}
}
