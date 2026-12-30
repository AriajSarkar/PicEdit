/**
 * Compression Web Worker — offloads ALL heavy image processing off the main thread.
 * Transfers raw ArrayBuffer bytes only (zero base64 dataUrl double-RAM copy).
 *
 * Messages:
 *  Main → Worker: { type: 'init', wasmJsUrl, wasmBgUrl, wasmModule? }
 *  Main → Worker: { type: 'compress', id, file, config }
 *  Main → Worker: { type: 'cancel', id }
 *  Worker → Main: { type: 'ready', hasWasm }
 *  Worker → Main: { id, type: 'progress', stage, percent }
 *  Worker → Main: { id, type: 'result', result }
 *  Worker → Main: { id, type: 'error', message }
 */

import type { CompressorWasmModule } from '@/types/wasm';
import type {
	CompressorConfig,
	ContentClass,
	TargetBudgetInfo,
} from '@/features/img-compressor/types';
import { parseClassificationJson } from '@/features/img-compressor/lib/compressorMeta';
import {
	computePerceptualMetrics,
	decodeOrientedBitmap,
	encodeJpegOrWebp,
	encodePngV2,
} from '@/features/img-compressor/lib/compressionEncode';

let wasmModule: CompressorWasmModule | null = null;
let initDone: Promise<boolean> | null = null;
const cancelledIds = new Set<number>();

function throwIfCancelled(id: number): void {
	if (cancelledIds.has(id)) {
		cancelledIds.delete(id);
		throw new DOMException('Cancelled', 'AbortError');
	}
}

function getMimeType(format: CompressorConfig['format']): string {
	if (format === 'png') return 'image/png';
	if (format === 'webp') return 'image/webp';
	return 'image/jpeg';
}

async function processCompress(id: number, file: File, config: CompressorConfig) {
	const postProgress = (stage: string, percent: number) => {
		self.postMessage({ id, type: 'progress', stage, percent });
	};

	let bitmap: ImageBitmap | null = null;
	let canvas: OffscreenCanvas | null = null;

	try {
		throwIfCancelled(id);
		postProgress('Loading image', 10);
		bitmap = await decodeOrientedBitmap(file);
		const origWidth = bitmap.width;
		const origHeight = bitmap.height;
		let width = origWidth;
		let height = origHeight;

		if (
			config.maxDimension > 0 &&
			(width > config.maxDimension || height > config.maxDimension)
		) {
			const scale = config.maxDimension / Math.max(width, height);
			width = Math.max(1, Math.round(width * scale));
			height = Math.max(1, Math.round(height * scale));
		}

		throwIfCancelled(id);
		postProgress('Processing', 30);

		canvas = new OffscreenCanvas(width, height);
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('Failed to get 2D canvas context');
		ctx.drawImage(bitmap, 0, 0, width, height);
		bitmap.close();
		bitmap = null;

		const imageData = ctx.getImageData(0, 0, width, height);
		const rawRgba = new Uint8Array(imageData.data.buffer);

		let contentClass: ContentClass | undefined;
		if (wasmModule) {
			try {
				contentClass = parseClassificationJson(
					wasmModule.classify_image(rawRgba, width, height),
				)?.contentClass;
			} catch {
				// Classification is non-fatal
			}
		}

		// Preserve untouched pre-optimization pixels only when metric verification is enabled.
		const sourceRgbaForMetric =
			config.verifySsim && wasmModule ? new Uint8Array(rawRgba) : null;

		if (
			config.format !== 'png' &&
			config.enableWasmOptimize &&
			wasmModule &&
			config.optimizeStrength > 0
		) {
			try {
				throwIfCancelled(id);
				postProgress('Optimizing', 50);
				const optimized = wasmModule.optimize_for_compression(
					rawRgba,
					width,
					height,
					config.optimizeStrength,
				);
				const copy = new Uint8ClampedArray(optimized.length);
				copy.set(optimized);
				ctx.putImageData(new ImageData(copy, width, height), 0, 0);
			} catch (err) {
				if (err instanceof DOMException && err.name === 'AbortError') throw err;
				console.warn('[compression-worker] WASM optimization failed:', err);
			}
		}

		throwIfCancelled(id);
		postProgress('Encoding', 75);
		const mimeType = getMimeType(config.format);
		const keepColorProfile = config.metadataPolicy === 'keep-color-profile';

		let outputBytes: Uint8Array<ArrayBuffer>;
		let targetBudget: TargetBudgetInfo | undefined;
		let keptOriginal = false;
		let metadataStripped = false;
		let usedNativePng = false;

		if (config.format === 'png') {
			const res = await encodePngV2(
				file,
				canvas,
				rawRgba,
				width,
				height,
				origWidth,
				origHeight,
				config,
				wasmModule,
				keepColorProfile,
			);
			outputBytes = res.bytes;
			keptOriginal = res.keptOriginal;
			metadataStripped = res.metadataStripped;
			usedNativePng = res.usedNativePng;
		} else {
			const res = await encodeJpegOrWebp(
				canvas,
				config,
				mimeType,
				wasmModule,
				keepColorProfile,
				() => throwIfCancelled(id),
			);
			outputBytes = res.bytes;
			targetBudget = res.targetBudget;
			metadataStripped = res.metadataStripped;
		}

		// Release source canvas immediately before metric decode/allocation.
		canvas.width = 0;
		canvas.height = 0;
		canvas = null;

		throwIfCancelled(id);
		postProgress('Finalizing', 92);

		let ssim: number | undefined;
		let msSsim: number | undefined;
		if (sourceRgbaForMetric && wasmModule) {
			const metrics = await computePerceptualMetrics(
				wasmModule,
				outputBytes,
				mimeType,
				sourceRgbaForMetric,
				width,
				height,
			);
			ssim = metrics.ssim;
			msSsim = metrics.msSsim;
		}

		throwIfCancelled(id);
		const originalSize = file.size;
		const compressedSize = outputBytes.byteLength;
		const arrayBuf: ArrayBuffer = outputBytes.buffer;

		postProgress('Done', 100);
		self.postMessage(
			{
				id,
				type: 'result',
				result: {
					arrayBuf,
					width,
					height,
					originalSize,
					compressedSize,
					compressionRatio:
						originalSize > 0 ? (1 - compressedSize / originalSize) * 100 : 0,
					format: config.format,
					ssim,
					msSsim,
					contentClass,
					targetBudget,
					keptOriginal,
					metadataStripped,
					usedNativePng,
				},
			},
			[arrayBuf],
		);
	} catch (err: unknown) {
		self.postMessage({
			id,
			type: 'error',
			message: err instanceof Error ? err.message : String(err),
		});
	} finally {
		cancelledIds.delete(id);
		bitmap?.close();
		if (canvas) {
			canvas.width = 0;
			canvas.height = 0;
		}
	}
}

self.onmessage = async (e: MessageEvent) => {
	const msg = e.data;

	if (msg.type === 'cancel' && typeof msg.id === 'number') {
		cancelledIds.add(msg.id);
		return;
	}

	if (msg.type === 'init') {
		initDone = (async () => {
			try {
				const mod = (await import(
					/* webpackIgnore: true */ /* turbopackIgnore: true */ msg.wasmJsUrl
				)) as CompressorWasmModule;
				await mod.default({
					module_or_path: msg.wasmModule ?? msg.wasmBgUrl,
				});
				wasmModule = mod;
				self.postMessage({ type: 'ready', hasWasm: true });
				return true;
			} catch {
				self.postMessage({ type: 'ready', hasWasm: false });
				return false;
			}
		})();
		return;
	}

	if (msg.type === 'compress') {
		if (initDone) await initDone;
		await processCompress(msg.id, msg.file, msg.config);
	}
};
