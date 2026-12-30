/**
 * Resize Web Worker — offloads ALL heavy image processing off the main thread.
 *
 * Pipeline per image:
 *  1. createImageBitmap (decode)
 *  2. Extract RGBA pixels via OffscreenCanvas
 *  3. WASM Lanczos3 resize (or Canvas fallback)
 *  4. Encode to target format blob
 *  5. Convert blob → dataUrl
 *  6. Transfer result back
 *
 * Messages:
 *  Main → Worker: { type: 'init', wasmJsUrl, wasmBgUrl }
 *  Main → Worker: { type: 'resize', id, file, config, effectiveConfig }
 *  Worker → Main: { type: 'ready' }
 *  Worker → Main: { type: 'init-error', message }
 *  Worker → Main: { id, type: 'progress', stage, percent }
 *  Worker → Main: { id, type: 'result', result }
 *  Worker → Main: { id, type: 'error', message }
 */

import type { ResizerWasmModule } from '@/types/wasm';
import type { ResizerConfig } from '../types';
import { calculateOutputDimensions, getCoverTargetDimensions } from './dimensions';

// ── WASM state ──────────────────────────────────────────────────────────────

let wasmResize: ResizerWasmModule['resize_rgba'] | null = null;
let initDone: Promise<boolean> | null = null;

// ── Canvas helpers (OffscreenCanvas — always available in worker) ────────────

function bitmapToRGBA(bitmap: ImageBitmap): { data: Uint8Array; w: number; h: number } {
	const w = bitmap.width;
	const h = bitmap.height;
	const canvas = new OffscreenCanvas(w, h);
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('Failed to get 2D context');
	ctx.drawImage(bitmap, 0, 0);
	const imgData = ctx.getImageData(0, 0, w, h);
	return { data: new Uint8Array(imgData.data.buffer), w, h };
}

function rgbaToBlob(
	rgba: Uint8Array,
	w: number,
	h: number,
	mimeType: string,
	quality?: number,
): Promise<Blob> {
	const canvas = new OffscreenCanvas(w, h);
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('Failed to get 2D context');
	const copy = new Uint8ClampedArray(rgba.length);
	copy.set(rgba);
	ctx.putImageData(new ImageData(copy, w, h), 0, 0);
	return canvas.convertToBlob(
		quality !== undefined ? { type: mimeType, quality } : { type: mimeType },
	);
}

function resolveOutputMime(config: ResizerConfig, originalType: string): string {
	if (config.outputFormat === 'preserve') {
		if (originalType === 'image/png') return 'image/png';
		if (originalType === 'image/webp') return 'image/webp';
		return 'image/jpeg';
	}
	const map: Record<string, string> = {
		jpeg: 'image/jpeg',
		png: 'image/png',
		webp: 'image/webp',
	};
	return map[config.outputFormat] || 'image/jpeg';
}

function blobToDataUrl(blob: Blob): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(reader.result as string);
		reader.onerror = () => reject(new Error('Failed to read blob'));
		reader.readAsDataURL(blob);
	});
}

// ── Resize implementations ──────────────────────────────────────────────────

async function resizeWithWasm(
	bitmap: ImageBitmap,
	outW: number,
	outH: number,
	mimeType: string,
	quality: number | undefined,
	postProgress: (stage: string, percent: number) => void,
): Promise<{ blob: Blob; width: number; height: number }> {
	postProgress('Extracting pixels', 30);
	const { data, w: srcW, h: srcH } = bitmapToRGBA(bitmap);
	postProgress('WASM Lanczos3 resize', 50);
	const resized = wasmResize!(data, srcW, srcH, outW, outH, 0);
	postProgress('Encoding', 80);
	const blob = await rgbaToBlob(resized, outW, outH, mimeType, quality);
	return { blob, width: outW, height: outH };
}

async function resizeWithCanvas(
	bitmap: ImageBitmap,
	outW: number,
	outH: number,
	mimeType: string,
	quality: number | undefined,
	postProgress: (stage: string, percent: number) => void,
): Promise<{ blob: Blob; width: number; height: number }> {
	postProgress('Resizing (Canvas)', 40);
	const canvas = new OffscreenCanvas(outW, outH);
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('Failed to get 2D context');
	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(bitmap, 0, 0, outW, outH);
	postProgress('Encoding', 80);
	const blob = await canvas.convertToBlob(
		quality !== undefined ? { type: mimeType, quality } : { type: mimeType },
	);
	return { blob, width: outW, height: outH };
}

async function resizeCoverWithCanvas(
	bitmap: ImageBitmap,
	targetW: number,
	targetH: number,
	mimeType: string,
	quality: number | undefined,
	postProgress: (stage: string, percent: number) => void,
): Promise<{ blob: Blob; width: number; height: number }> {
	postProgress('Resizing (cover)', 40);
	const canvas = new OffscreenCanvas(targetW, targetH);
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('Failed to get 2D context');
	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = 'high';
	const scale = Math.max(targetW / bitmap.width, targetH / bitmap.height);
	const scaledW = bitmap.width * scale;
	const scaledH = bitmap.height * scale;
	ctx.drawImage(bitmap, (targetW - scaledW) / 2, (targetH - scaledH) / 2, scaledW, scaledH);
	postProgress('Encoding', 80);
	const blob = await canvas.convertToBlob(
		quality !== undefined ? { type: mimeType, quality } : { type: mimeType },
	);
	return { blob, width: targetW, height: targetH };
}

// ── Main resize orchestrator ────────────────────────────────────────────────

async function processResize(
	id: number,
	file: File,
	config: ResizerConfig,
	crop?: { x: number; y: number; w: number; h: number },
) {
	const postProgress = (stage: string, percent: number) => {
		self.postMessage({ id, type: 'progress', stage, percent });
	};

	let bitmap: ImageBitmap | null = null;
	let fullBitmap: ImageBitmap | null = null;
	try {
		postProgress('Loading image', 10);
		// If crop is specified, extract only the crop region from the source image
		let origWidth: number;
		let origHeight: number;

		if (crop && crop.w > 0 && crop.h > 0) {
			// First decode full image to get dimensions
			fullBitmap = await createImageBitmap(file);
			// Clamp crop to image bounds
			const cx = Math.max(0, Math.min(crop.x, fullBitmap.width));
			const cy = Math.max(0, Math.min(crop.y, fullBitmap.height));
			const cw = Math.min(crop.w, fullBitmap.width - cx);
			const ch = Math.min(crop.h, fullBitmap.height - cy);
			if (cw > 0 && ch > 0) {
				// Extract cropped region
				bitmap = await createImageBitmap(fullBitmap, cx, cy, cw, ch);
				fullBitmap.close();
				fullBitmap = null;
			} else {
				// Clamped crop region is empty — fall back to uncropped image
				bitmap = fullBitmap;
				fullBitmap = null;
			}
			origWidth = bitmap.width;
			origHeight = bitmap.height;
		} else {
			bitmap = await createImageBitmap(file);
			origWidth = bitmap.width;
			origHeight = bitmap.height;
		}

		postProgress('Calculating dimensions', 20);
		const { width: outW, height: outH } = calculateOutputDimensions(
			origWidth,
			origHeight,
			config,
		);
		const mimeType = resolveOutputMime(config, file.type);
		const quality = mimeType === 'image/png' ? undefined : config.quality;

		let result: { blob: Blob; width: number; height: number };

		// Cover mode needs separate handling
		if (config.fit === 'cover' && config.method !== 'percentage') {
			const { targetW, targetH } = getCoverTargetDimensions(config, outW, outH);
			// Cover requires scale-and-crop semantics. Use the dedicated cover path.
			result = await resizeCoverWithCanvas(
				bitmap,
				targetW,
				targetH,
				mimeType,
				quality,
				postProgress,
			);
		} else {
			if (wasmResize) {
				try {
					result = await resizeWithWasm(
						bitmap,
						outW,
						outH,
						mimeType,
						quality,
						postProgress,
					);
				} catch {
					result = await resizeWithCanvas(
						bitmap,
						outW,
						outH,
						mimeType,
						quality,
						postProgress,
					);
				}
			} else {
				result = await resizeWithCanvas(
					bitmap,
					outW,
					outH,
					mimeType,
					quality,
					postProgress,
				);
			}
		}

		postProgress('Finalizing', 90);

		const dataUrl = await blobToDataUrl(result.blob);

		postProgress('Done', 100);

		// Transfer the blob's array buffer for zero-copy
		const arrayBuf = await result.blob.arrayBuffer();

		self.postMessage(
			{
				id,
				type: 'result',
				result: {
					arrayBuf,
					dataUrl,
					width: result.width,
					height: result.height,
					originalSize: file.size,
					newSize: result.blob.size,
					format: mimeType.replace('image/', ''),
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
		bitmap?.close();
		fullBitmap?.close();
	}
}

// ── Message handler ─────────────────────────────────────────────────────────

self.onmessage = async (e: MessageEvent) => {
	const msg = e.data;

	// ── Init WASM ──────────────────────────────────────────────────────
	if (msg.type === 'init') {
		initDone = (async () => {
			try {
				const mod = (await import(
					/* webpackIgnore: true */ /* turbopackIgnore: true */ msg.wasmJsUrl
				)) as ResizerWasmModule;
				await mod.default({ module_or_path: msg.wasmBgUrl });
				wasmResize = mod.resize_rgba;
				self.postMessage({ type: 'ready', hasWasm: true });
				return true;
			} catch {
				// WASM not available — will use Canvas fallback
				self.postMessage({ type: 'ready', hasWasm: false });
				return false;
			}
		})();
		return;
	}

	// ── Resize request ─────────────────────────────────────────────────
	if (msg.type === 'resize') {
		// Wait for init to complete
		if (initDone) await initDone;
		await processResize(msg.id, msg.file, msg.config, msg.crop);
		return;
	}
};
