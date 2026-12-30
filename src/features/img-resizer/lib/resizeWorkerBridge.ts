/**
 * Resize Worker Bridge — single shared `WorkerPoolBridge` for resize,
 * multi-platform packs, carousel slicing, and saliency heatmap requests.
 *
 * Returns revocable `blob:` Object URLs (zero base64 dataUrl overhead!).
 */

import type {
	CarouselSliceOutput,
	CropRect,
	FocalPoint,
	PackOutputItem,
	ResizerConfig,
	ResizeResult,
	TargetCompliance,
} from '@/features/img-resizer/types';
import { WorkerPoolBridge } from '@/lib/workerPoolBridge';

export type { CropRect };

export interface SaliencyResult {
	heatmap: Uint8Array;
	suggestedCrop?: CropRect | undefined;
}

type BridgePayload =
	| { kind: 'resize'; data: ResizeResult }
	| { kind: 'pack'; data: PackOutputItem[] }
	| { kind: 'carousel'; data: CarouselSliceOutput[] }
	| { kind: 'saliency'; data: SaliencyResult };

interface RawPackWire {
	presetId: string;
	label: string;
	platform: string;
	width: number;
	height: number;
	format: string;
	arrayBuf: ArrayBuffer;
	newSize: number;
	targetCompliance?: TargetCompliance | undefined;
}

interface RawCarouselWire {
	index: number;
	total: number;
	width: number;
	height: number;
	format: string;
	arrayBuf: ArrayBuffer;
	newSize: number;
}

const bridge = new WorkerPoolBridge<BridgePayload>({
	scope: 'img-resizer',
	workerFactory: () =>
		new Worker(new URL('./resizeWorker.ts', import.meta.url), { type: 'module' }),
	wasmJsPath: '/wasm/resizer/resizer.js',
	wasmBgPath: '/wasm/resizer/resizer_bg.wasm',
	messageType: 'resize',
	transformResult: (r) => {
		const kind = r.kind as BridgePayload['kind'];

		if (kind === 'pack') {
			const rawItems = (r.items as RawPackWire[] | undefined) ?? [];
			const data: PackOutputItem[] = rawItems.map((item) => {
				const blob = new Blob([item.arrayBuf], { type: `image/${item.format}` });
				return {
					presetId: item.presetId,
					label: item.label,
					platform: item.platform,
					width: item.width,
					height: item.height,
					format: item.format,
					blob,
					url: URL.createObjectURL(blob),
					newSize: item.newSize,
					...(item.targetCompliance !== undefined
						? { targetCompliance: item.targetCompliance }
						: {}),
				};
			});
			return { kind: 'pack', data };
		}

		if (kind === 'carousel') {
			const rawItems = (r.items as RawCarouselWire[] | undefined) ?? [];
			const data: CarouselSliceOutput[] = rawItems.map((item) => {
				const blob = new Blob([item.arrayBuf], { type: `image/${item.format}` });
				return {
					index: item.index,
					total: item.total,
					width: item.width,
					height: item.height,
					format: item.format,
					blob,
					url: URL.createObjectURL(blob),
					newSize: item.newSize,
				};
			});
			return { kind: 'carousel', data };
		}

		if (kind === 'saliency') {
			const heatmap = new Uint8Array(r.heatmapBuf as ArrayBuffer);
			const suggestedCrop = r.suggestedCrop as CropRect | undefined;
			return {
				kind: 'saliency',
				data: {
					heatmap,
					...(suggestedCrop !== undefined ? { suggestedCrop } : {}),
				},
			};
		}

		const format = r.format as string;
		const blob = new Blob([r.arrayBuf as ArrayBuffer], { type: `image/${format}` });
		const targetCompliance = r.targetCompliance as TargetCompliance | undefined;
		return {
			kind: 'resize',
			data: {
				blob,
				dataUrl: URL.createObjectURL(blob),
				width: r.width as number,
				height: r.height as number,
				originalSize: r.originalSize as number,
				newSize: r.newSize as number,
				format,
				...(targetCompliance !== undefined ? { targetCompliance } : {}),
			},
		};
	},
});

export function initResizeWorkers(): Promise<boolean> {
	return bridge.init();
}

export async function resizeImageInWorker(
	file: File,
	config: ResizerConfig,
	onProgress?: (stage: string, percent: number) => void,
	crop?: CropRect,
	focalPoint?: FocalPoint,
	signal?: AbortSignal,
): Promise<ResizeResult> {
	const result = await bridge.execute(
		{ file, config, crop, focalPoint },
		onProgress,
		undefined,
		undefined,
		{ messageType: 'resize', signal },
	);
	if (result === null) {
		const { resizeImage } = await import('./resizeImage');
		return resizeImage(file, config, onProgress, crop, focalPoint);
	}
	if (result.kind !== 'resize') {
		throw new Error('Unexpected worker response kind');
	}
	return result.data;
}

export async function resizePackInWorker(
	file: File,
	config: ResizerConfig,
	focalPoint?: FocalPoint,
	onProgress?: (stage: string, percent: number) => void,
	signal?: AbortSignal,
): Promise<PackOutputItem[]> {
	const result = await bridge.execute(
		{ file, config, focalPoint },
		onProgress,
		undefined,
		undefined,
		{ messageType: 'pack', signal },
	);
	if (result === null) {
		const { runMainThreadPack } = await import('./resizeImage');
		return runMainThreadPack(file, config, focalPoint, onProgress);
	}
	if (result.kind !== 'pack') {
		throw new Error('Unexpected worker response kind');
	}
	return result.data;
}

export async function sliceCarouselInWorker(
	file: File,
	config: ResizerConfig,
	focalPoint?: FocalPoint,
	onProgress?: (stage: string, percent: number) => void,
	signal?: AbortSignal,
): Promise<CarouselSliceOutput[]> {
	const result = await bridge.execute(
		{ file, config, focalPoint },
		onProgress,
		undefined,
		undefined,
		{ messageType: 'carousel', signal },
	);
	if (result === null) {
		const { runMainThreadCarousel } = await import('./resizeImage');
		return runMainThreadCarousel(file, config, focalPoint, onProgress);
	}
	if (result.kind !== 'carousel') {
		throw new Error('Unexpected worker response kind');
	}
	return result.data;
}

export async function computeSaliencyInWorker(
	file: File,
	targetW?: number,
	targetH?: number,
): Promise<SaliencyResult> {
	const result = await bridge.execute(
		{ file, targetW, targetH },
		undefined,
		undefined,
		undefined,
		{ messageType: 'saliency' },
	);
	if (result === null) {
		const { runMainThreadSaliency } = await import('./resizeImage');
		return runMainThreadSaliency(file, targetW, targetH);
	}
	if (result.kind !== 'saliency') {
		throw new Error('Unexpected worker response kind');
	}
	return result.data;
}

export function terminateResizeWorkers(): void {
	bridge.terminate();
}
