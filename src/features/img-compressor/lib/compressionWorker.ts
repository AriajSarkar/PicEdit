/**
 * Compression Web Worker — offloads ALL heavy image processing off the main thread.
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

interface CompressorConfig {
	quality: number;
	format: 'jpeg' | 'png' | 'webp';
	enableWasmOptimize: boolean;
	optimizeStrength: number;
	maxColors: number;
	verifySsim: boolean;
	targetSize: number;
	maxDimension: number;
}

let wasmModule: CompressorWasmModule | null = null;
let initDone: Promise<boolean> | null = null;
const cancelledIds = new Set<number>();

function throwIfCancelled(id: number): void {
	if (cancelledIds.has(id)) {
		cancelledIds.delete(id);
		throw new DOMException('Cancelled', 'AbortError');
	}
}

function getMimeType(format: string): string {
	switch (format) {
		case 'jpeg':
			return 'image/jpeg';
		case 'webp':
			return 'image/webp';
		case 'png':
			return 'image/png';
		default:
			return 'image/jpeg';
	}
}

function blobToDataUrl(blob: Blob): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(reader.result as string);
		reader.onerror = () => reject(new Error('Failed to read blob'));
		reader.readAsDataURL(blob);
	});
}

async function binarySearchQuality(
	canvas: OffscreenCanvas,
	mimeType: string,
	targetSize: number,
	maxIterations: number = 8,
): Promise<Blob> {
	let lo = 0.01;
	let hi = 1.0;
	let bestBlob = await canvas.convertToBlob({ type: mimeType, quality: lo });

	for (let i = 0; i < maxIterations; i++) {
		const mid = (lo + hi) / 2;
		const blob = await canvas.convertToBlob({ type: mimeType, quality: mid });

		if (blob.size <= targetSize) {
			bestBlob = blob;
			lo = mid;
		} else {
			if (blob.size < bestBlob.size) {
				bestBlob = blob;
			}
			hi = mid;
		}

		if (Math.abs(blob.size - targetSize) / targetSize < 0.05) {
			const currentDelta = Math.abs(blob.size - targetSize);
			const bestDelta = Math.abs(bestBlob.size - targetSize);
			if (currentDelta < bestDelta) {
				bestBlob = blob;
			}
			break;
		}
	}

	return bestBlob;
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
		bitmap = await createImageBitmap(file);
		let { width, height } = bitmap;

		if (
			config.maxDimension > 0 &&
			(width > config.maxDimension || height > config.maxDimension)
		) {
			const scale = config.maxDimension / Math.max(width, height);
			width = Math.round(width * scale);
			height = Math.round(height * scale);
		}

		throwIfCancelled(id);
		postProgress('Processing', 30);

		canvas = new OffscreenCanvas(width, height);
		const ctx = canvas.getContext('2d');
		if (!ctx) {
			throw new Error('Failed to get 2D canvas context');
		}
		ctx.drawImage(bitmap, 0, 0, width, height);
		bitmap.close();
		bitmap = null;

		let imageData = ctx.getImageData(0, 0, width, height);

		if (config.enableWasmOptimize && wasmModule) {
			try {
				throwIfCancelled(id);
				postProgress('Optimizing', 50);
				const input = new Uint8Array(imageData.data.buffer);
				const optimized = wasmModule.optimize_for_compression(
					input,
					width,
					height,
					config.optimizeStrength,
				);

				let finalData = optimized;
				if (config.format === 'png' && config.maxColors > 0) {
					throwIfCancelled(id);
					postProgress('Quantizing colors', 65);
					finalData = wasmModule.quantize_colors(
						finalData,
						width,
						height,
						config.maxColors,
					);
				}

				const copy = new Uint8ClampedArray(finalData.length);
				copy.set(finalData);
				const newImageData = new ImageData(copy, width, height);
				ctx.putImageData(newImageData, 0, 0);
				imageData = newImageData;
			} catch (err) {
				if (err instanceof DOMException && err.name === 'AbortError') throw err;
				console.warn('[compression-worker] WASM optimization failed:', err);
			}
		}

		throwIfCancelled(id);
		postProgress('Encoding', 80);
		const mimeType = getMimeType(config.format);
		const quality = config.format === 'png' ? undefined : config.quality;

		let blob: Blob;
		if (config.targetSize > 0 && config.format !== 'png') {
			blob = await binarySearchQuality(canvas, mimeType, config.targetSize);
		} else {
			blob = await canvas.convertToBlob(
				quality !== undefined ? { type: mimeType, quality } : { type: mimeType },
			);
		}
		if (blob.size === 0) {
			throw new Error('Canvas encoding produced an empty file.');
		}

		// Release source canvas immediately before SSIM decode/allocation.
		canvas.width = 0;
		canvas.height = 0;
		canvas = null;

		throwIfCancelled(id);
		postProgress('Finalizing', 90);

		let ssim: number | undefined;
		if (config.verifySsim && wasmModule) {
			let compressedBitmap: ImageBitmap | null = null;
			let compCanvas: OffscreenCanvas | null = null;
			try {
				compressedBitmap = await createImageBitmap(blob);
				compCanvas = new OffscreenCanvas(width, height);
				const compCtx = compCanvas.getContext('2d');
				if (compCtx) {
					compCtx.drawImage(compressedBitmap, 0, 0, width, height);
					const compData = compCtx.getImageData(0, 0, width, height);
					ssim = wasmModule.calculate_ssim(
						new Uint8Array(imageData.data.buffer),
						new Uint8Array(compData.data.buffer),
						width,
						height,
					);
				}
			} catch {
				// SSIM is optional — don't block on failure
			} finally {
				compressedBitmap?.close();
				if (compCanvas) {
					compCanvas.width = 0;
					compCanvas.height = 0;
				}
			}
		}

		throwIfCancelled(id);
		const dataUrl = await blobToDataUrl(blob);
		const originalSize = file.size;
		const compressedSize = blob.size;
		const arrayBuf = await blob.arrayBuffer();

		postProgress('Done', 100);

		self.postMessage(
			{
				id,
				type: 'result',
				result: {
					arrayBuf,
					dataUrl,
					width,
					height,
					originalSize,
					compressedSize,
					compressionRatio:
						originalSize > 0 ? (1 - compressedSize / originalSize) * 100 : 0,
					format: config.format,
					ssim,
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
