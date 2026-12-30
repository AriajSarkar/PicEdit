/**
 * Multi-Platform Pack, Carousel Slicer, and Saliency core operations.
 * Split from `resizeCore.ts` to keep modules concise (`<= 350` LOC).
 * Relative imports only for Web Worker bundling compatibility.
 */

import type { ResizerWasmModule } from '@/types/wasm';
import type { CropRect, FocalPoint, ResizerConfig, TargetCompliance } from '../types';
import {
	clampCropRect,
	computeCarouselSlices,
	computeCarouselStripRect,
	computeContainRect,
	isSmartFillFit,
} from './dimensions';
import { findPreset, resolvePackPresets } from './resizePresets';
import { composeSmartFillCanvas, type AnyCanvas } from './backgroundFill';
import {
	bitmapToRGBA,
	canvasToBlob,
	decodeOrientedBitmap,
	encodeCanvasResult,
	makeCanvas,
	pickSmartCrop,
	resetCanvas,
	resizeToCanvasWithWasmOrFallback,
	resolveOutputMime,
} from './resizeCore';

export interface RawPackEntry {
	presetId: string;
	label: string;
	platform: string;
	width: number;
	height: number;
	format: string;
	blob: Blob;
	newSize: number;
	targetCompliance?: TargetCompliance | undefined;
}

export async function runCorePack(
	wasm: ResizerWasmModule | null,
	file: File,
	config: ResizerConfig,
	focalPoint?: FocalPoint,
	onProgress?: (stage: string, percent: number) => void,
	checkCancelled?: () => void,
): Promise<RawPackEntry[]> {
	const presets = resolvePackPresets(config.packId, config.packPresetIds);
	if (presets.length === 0) return [];

	let bitmap: ImageBitmap | null = null;
	try {
		onProgress?.('Decoding master image', 10);
		bitmap = await decodeOrientedBitmap(file);
		checkCancelled?.();

		const origW = bitmap.width;
		const origH = bitmap.height;
		const rgba = wasm ? bitmapToRGBA(bitmap).data : null;
		const smartFill = isSmartFillFit(config.fit);
		const results: RawPackEntry[] = [];

		for (let i = 0; i < presets.length; i++) {
			checkCancelled?.();
			const preset = presets[i]!;
			const pct = Math.round(15 + (i / presets.length) * 80);
			onProgress?.(`${i + 1}/${presets.length} ${preset.label}`, pct);

			const mimeType = resolveOutputMime(config, file.type, preset.forceJpeg);
			const targetMaxKB = preset.targetMaxKB ?? 0;
			const targetMinKB = preset.targetMinKB ?? 0;

			let outCanvas: AnyCanvas | null = null;
			let fgCanvas: AnyCanvas | null = null;
			try {
				if (smartFill) {
					const fgRect = computeContainRect(origW, origH, preset.width, preset.height);
					fgCanvas = resizeToCanvasWithWasmOrFallback(
						wasm,
						bitmap,
						rgba,
						origW,
						origH,
						null,
						fgRect.w,
						fgRect.h,
						config.filter,
						config.autoSharpen,
					);
					outCanvas = composeSmartFillCanvas(
						bitmap,
						fgCanvas,
						preset.width,
						preset.height,
						fgRect,
						config.fit,
						config.fillColor,
						makeCanvas,
					);
				} else {
					const crop = pickSmartCrop(
						wasm,
						rgba ?? new Uint8Array(),
						origW,
						origH,
						preset.width,
						preset.height,
						focalPoint ? 'pin' : config.cropMode,
						focalPoint,
					);
					outCanvas = resizeToCanvasWithWasmOrFallback(
						wasm,
						bitmap,
						rgba,
						origW,
						origH,
						crop,
						preset.width,
						preset.height,
						config.filter,
						config.autoSharpen,
					);
				}

				const encoded = await encodeCanvasResult(
					outCanvas,
					mimeType,
					config.quality,
					targetMaxKB,
					targetMinKB,
				);
				results.push({
					presetId: preset.id,
					label: preset.label,
					platform: preset.platform,
					width: preset.width,
					height: preset.height,
					format: mimeType.replace('image/', ''),
					blob: encoded.blob,
					newSize: encoded.blob.size,
					...(encoded.targetCompliance !== undefined
						? { targetCompliance: encoded.targetCompliance }
						: {}),
				});
			} finally {
				resetCanvas(fgCanvas);
				resetCanvas(outCanvas);
			}
		}

		onProgress?.('Done', 100);
		return results;
	} finally {
		bitmap?.close();
	}
}

export interface RawCarouselSlice {
	index: number;
	total: number;
	width: number;
	height: number;
	format: string;
	blob: Blob;
	newSize: number;
}

export async function runCoreCarousel(
	wasm: ResizerWasmModule | null,
	file: File,
	config: ResizerConfig,
	focalPoint?: FocalPoint,
	onProgress?: (stage: string, percent: number) => void,
	checkCancelled?: () => void,
): Promise<RawCarouselSlice[]> {
	const preset = findPreset(config.carouselPresetId) ?? findPreset('ig-feed-34')!;
	const slides = Math.max(2, Math.min(10, Math.round(config.carouselSlides)));
	let bitmap: ImageBitmap | null = null;
	try {
		onProgress?.('Decoding panorama', 10);
		bitmap = await decodeOrientedBitmap(file);
		checkCancelled?.();

		const origW = bitmap.width;
		const origH = bitmap.height;
		const rgba = wasm ? bitmapToRGBA(bitmap).data : null;
		const mimeType = resolveOutputMime(config, file.type);
		const quality = mimeType === 'image/png' ? undefined : config.quality;

		const stripRect = computeCarouselStripRect(
			origW,
			origH,
			preset.width,
			preset.height,
			slides,
			focalPoint,
		);
		const slices = computeCarouselSlices(stripRect, slides);
		const outputs: RawCarouselSlice[] = [];

		for (let i = 0; i < slices.length; i++) {
			checkCancelled?.();
			const slice = slices[i]!;
			onProgress?.(`Slide ${i + 1}/${slides}`, Math.round(15 + (i / slides) * 80));

			let outCanvas: AnyCanvas | null = null;
			try {
				outCanvas = resizeToCanvasWithWasmOrFallback(
					wasm,
					bitmap,
					rgba,
					origW,
					origH,
					slice,
					preset.width,
					preset.height,
					config.filter,
					config.autoSharpen,
				);
				const blob = await canvasToBlob(outCanvas, mimeType, quality);
				outputs.push({
					index: i + 1,
					total: slides,
					width: preset.width,
					height: preset.height,
					format: mimeType.replace('image/', ''),
					blob,
					newSize: blob.size,
				});
			} finally {
				resetCanvas(outCanvas);
			}
		}

		onProgress?.('Done', 100);
		return outputs;
	} finally {
		bitmap?.close();
	}
}

export async function runCoreSaliency(
	wasm: ResizerWasmModule | null,
	file: File,
	targetW?: number,
	targetH?: number,
): Promise<{ heatmap: Uint8Array; suggestedCrop?: CropRect | undefined }> {
	if (!wasm) return { heatmap: new Uint8Array(64 * 64) };
	let bitmap: ImageBitmap | null = null;
	try {
		bitmap = await decodeOrientedBitmap(file);
		const { data, w, h } = bitmapToRGBA(bitmap);
		const heatmap = new Uint8Array(wasm.compute_saliency_heatmap(data, w, h));
		let suggestedCrop: CropRect | undefined;
		if (targetW && targetH && targetW > 0 && targetH > 0) {
			const rect = wasm.suggest_smart_crop(data, w, h, targetW, targetH);
			if (rect.length >= 4) {
				suggestedCrop = clampCropRect(
					{
						x: rect[0] ?? 0,
						y: rect[1] ?? 0,
						w: rect[2] ?? w,
						h: rect[3] ?? h,
					},
					w,
					h,
				);
			}
		}
		return {
			heatmap,
			...(suggestedCrop !== undefined ? { suggestedCrop } : {}),
		};
	} finally {
		bitmap?.close();
	}
}
