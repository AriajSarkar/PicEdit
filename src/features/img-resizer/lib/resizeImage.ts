/**
 * Main-thread fallback entry points — delegate directly to `resizeCore.ts`
 * so main-thread and worker pipelines share one implementation.
 */

import type {
	CarouselSliceOutput,
	CropRect,
	FocalPoint,
	PackOutputItem,
	ResizerConfig,
	ResizeResult,
} from '@/features/img-resizer/types';
import { tryLoadWasmModule } from './resizeImplementations';
import { runCoreResize } from './resizeCore';
import { runCoreCarousel, runCorePack, runCoreSaliency } from './resizeBatchOps';

export async function resizeImage(
	file: File,
	config: ResizerConfig,
	onProgress?: (stage: string, percent: number) => void,
	crop?: CropRect,
	focalPoint?: FocalPoint,
): Promise<ResizeResult> {
	const wasm = await tryLoadWasmModule();
	const out = await runCoreResize(wasm, file, config, {
		crop,
		focalPoint,
		onProgress,
	});
	return {
		blob: out.blob,
		dataUrl: URL.createObjectURL(out.blob),
		width: out.width,
		height: out.height,
		originalSize: out.originalSize,
		newSize: out.newSize,
		format: out.format,
		...(out.targetCompliance !== undefined ? { targetCompliance: out.targetCompliance } : {}),
	};
}

export async function runMainThreadPack(
	file: File,
	config: ResizerConfig,
	focalPoint?: FocalPoint,
	onProgress?: (stage: string, percent: number) => void,
): Promise<PackOutputItem[]> {
	const wasm = await tryLoadWasmModule();
	const entries = await runCorePack(wasm, file, config, focalPoint, onProgress);
	return entries.map((e) => ({
		presetId: e.presetId,
		label: e.label,
		platform: e.platform,
		width: e.width,
		height: e.height,
		format: e.format,
		blob: e.blob,
		url: URL.createObjectURL(e.blob),
		newSize: e.newSize,
		...(e.targetCompliance !== undefined ? { targetCompliance: e.targetCompliance } : {}),
	}));
}

export async function runMainThreadCarousel(
	file: File,
	config: ResizerConfig,
	focalPoint?: FocalPoint,
	onProgress?: (stage: string, percent: number) => void,
): Promise<CarouselSliceOutput[]> {
	const wasm = await tryLoadWasmModule();
	const slices = await runCoreCarousel(wasm, file, config, focalPoint, onProgress);
	return slices.map((s) => ({
		index: s.index,
		total: s.total,
		width: s.width,
		height: s.height,
		format: s.format,
		blob: s.blob,
		url: URL.createObjectURL(s.blob),
		newSize: s.newSize,
	}));
}

export async function runMainThreadSaliency(
	file: File,
	targetW?: number,
	targetH?: number,
): Promise<{ heatmap: Uint8Array; suggestedCrop?: CropRect | undefined }> {
	const wasm = await tryLoadWasmModule();
	return runCoreSaliency(wasm, file, targetW, targetH);
}
