/**
 * Resize Web Worker — offloads heavy resampling, smart cropping, smart fill,
 * multi-platform packs, carousel slicing, and saliency heatmaps off the main thread.
 *
 * Uses zero-copy ArrayBuffer transfers (no base64 dataUrl bloat!).
 */

import type { ResizerWasmModule } from '@/types/wasm';
import type { CropRect, FocalPoint, ResizerConfig } from '../types';
import { runCoreResize } from './resizeCore';
import { runCoreCarousel, runCorePack, runCoreSaliency } from './resizeBatchOps';

interface InitMessage {
	type: 'init';
	wasmJsUrl: string;
	wasmBgUrl: string;
	wasmModule?: WebAssembly.Module;
}

interface CancelMessage {
	type: 'cancel';
	id: number;
}

interface ResizeMessage {
	type: 'resize';
	id: number;
	file: File;
	config: ResizerConfig;
	crop?: CropRect;
	focalPoint?: FocalPoint;
}

interface PackMessage {
	type: 'pack';
	id: number;
	file: File;
	config: ResizerConfig;
	focalPoint?: FocalPoint;
}

interface CarouselMessage {
	type: 'carousel';
	id: number;
	file: File;
	config: ResizerConfig;
	focalPoint?: FocalPoint;
}

interface SaliencyMessage {
	type: 'saliency';
	id: number;
	file: File;
	targetW?: number;
	targetH?: number;
}

type IncomingMessage =
	| InitMessage
	| CancelMessage
	| ResizeMessage
	| PackMessage
	| CarouselMessage
	| SaliencyMessage;

let wasmMod: ResizerWasmModule | null = null;
let initDone: Promise<boolean> | null = null;
const cancelledIds = new Set<number>();

function makeCancelGuard(id: number): () => void {
	return () => {
		if (cancelledIds.has(id)) {
			cancelledIds.delete(id);
			throw new DOMException('Cancelled', 'AbortError');
		}
	};
}

function makeProgressPoster(id: number): (stage: string, percent: number) => void {
	return (stage, percent) => {
		self.postMessage({ id, type: 'progress', stage, percent });
	};
}

function postError(id: number, err: unknown): void {
	cancelledIds.delete(id);
	self.postMessage({
		id,
		type: 'error',
		message: err instanceof Error ? err.message : String(err),
	});
}

async function initWasm(msg: InitMessage): Promise<boolean> {
	try {
		const mod = (await import(
			/* webpackIgnore: true */ /* turbopackIgnore: true */ msg.wasmJsUrl
		)) as ResizerWasmModule;
		if (msg.wasmModule) {
			try {
				await mod.default({ module_or_path: msg.wasmModule });
			} catch {
				await mod.default({ module_or_path: msg.wasmBgUrl });
			}
		} else {
			await mod.default({ module_or_path: msg.wasmBgUrl });
		}
		wasmMod = mod;
		self.postMessage({ type: 'ready', hasWasm: true });
		return true;
	} catch {
		wasmMod = null;
		self.postMessage({ type: 'ready', hasWasm: false });
		return false;
	}
}

self.onmessage = async (e: MessageEvent<IncomingMessage>) => {
	const msg = e.data;
	if (!msg) return;

	if (msg.type === 'init') {
		initDone = initWasm(msg);
		return;
	}

	if (msg.type === 'cancel') {
		cancelledIds.add(msg.id);
		return;
	}

	if (initDone) await initDone;

	if (msg.type === 'resize') {
		try {
			const res = await runCoreResize(wasmMod, msg.file, msg.config, {
				crop: msg.crop,
				focalPoint: msg.focalPoint,
				onProgress: makeProgressPoster(msg.id),
				checkCancelled: makeCancelGuard(msg.id),
			});
			const arrayBuf = await res.blob.arrayBuffer();
			cancelledIds.delete(msg.id);
			self.postMessage(
				{
					id: msg.id,
					type: 'result',
					result: {
						kind: 'resize',
						arrayBuf,
						width: res.width,
						height: res.height,
						originalSize: res.originalSize,
						newSize: res.newSize,
						format: res.format,
						targetCompliance: res.targetCompliance,
					},
				},
				[arrayBuf],
			);
		} catch (err) {
			postError(msg.id, err);
		}
		return;
	}

	if (msg.type === 'pack') {
		try {
			const entries = await runCorePack(
				wasmMod,
				msg.file,
				msg.config,
				msg.focalPoint,
				makeProgressPoster(msg.id),
				makeCancelGuard(msg.id),
			);
			const transfers: Transferable[] = [];
			const serialized = [];
			for (const item of entries) {
				const arrayBuf = await item.blob.arrayBuffer();
				transfers.push(arrayBuf);
				serialized.push({
					presetId: item.presetId,
					label: item.label,
					platform: item.platform,
					width: item.width,
					height: item.height,
					format: item.format,
					arrayBuf,
					newSize: item.newSize,
					targetCompliance: item.targetCompliance,
				});
			}
			cancelledIds.delete(msg.id);
			self.postMessage(
				{ id: msg.id, type: 'result', result: { kind: 'pack', items: serialized } },
				transfers,
			);
		} catch (err) {
			postError(msg.id, err);
		}
		return;
	}

	if (msg.type === 'carousel') {
		try {
			const slices = await runCoreCarousel(
				wasmMod,
				msg.file,
				msg.config,
				msg.focalPoint,
				makeProgressPoster(msg.id),
				makeCancelGuard(msg.id),
			);
			const transfers: Transferable[] = [];
			const serialized = [];
			for (const s of slices) {
				const arrayBuf = await s.blob.arrayBuffer();
				transfers.push(arrayBuf);
				serialized.push({
					index: s.index,
					total: s.total,
					width: s.width,
					height: s.height,
					format: s.format,
					arrayBuf,
					newSize: s.newSize,
				});
			}
			cancelledIds.delete(msg.id);
			self.postMessage(
				{ id: msg.id, type: 'result', result: { kind: 'carousel', items: serialized } },
				transfers,
			);
		} catch (err) {
			postError(msg.id, err);
		}
		return;
	}

	if (msg.type === 'saliency') {
		try {
			const res = await runCoreSaliency(wasmMod, msg.file, msg.targetW, msg.targetH);
			const heatmapBuf = res.heatmap.buffer.slice(
				res.heatmap.byteOffset,
				res.heatmap.byteOffset + res.heatmap.byteLength,
			) as ArrayBuffer;
			self.postMessage(
				{
					id: msg.id,
					type: 'result',
					result: {
						kind: 'saliency',
						heatmapBuf,
						suggestedCrop: res.suggestedCrop,
					},
				},
				[heatmapBuf],
			);
		} catch (err) {
			postError(msg.id, err);
		}
	}
};
