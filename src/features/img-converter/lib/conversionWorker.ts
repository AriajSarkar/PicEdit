/**
 * Format Conversion Web Worker
 *
 * Handles `'convert' | 'build-multi-pdf' | 'decode-preview' | 'trace' | 'cancel'`
 * inside a single shared worker pool so the converter uses at most 1–4 workers
 * instead of 13. Accepts pre-compiled `WebAssembly.Module` instances.
 */

import type { ConverterWasmModule } from '@/types/wasm';
import { type ConverterConfig, detectFormat, parseHexColor } from './workerTypes';
import { buildMultiPagePdfBlob, type PdfImagePage } from './pdfBuilder';
import { encodeToFormat } from './formatEncoders';

let wasmModule: ConverterWasmModule | null = null;
let initDone: Promise<void> | null = null;
const cancelledIds = new Set<number>();

function throwIfCancelled(id: number): void {
	if (cancelledIds.has(id)) {
		cancelledIds.delete(id);
		throw new DOMException('Cancelled', 'AbortError');
	}
}

function resetCanvas(canvas: OffscreenCanvas | null): void {
	if (canvas) {
		canvas.width = 0;
		canvas.height = 0;
	}
}

function unpackTiffRgba(packed: Uint8Array): {
	width: number;
	height: number;
	rgba: Uint8Array;
} {
	const view = new DataView(packed.buffer, packed.byteOffset, packed.byteLength);
	const width = view.getUint32(0, true);
	const height = view.getUint32(4, true);
	const rgba = new Uint8Array(packed.buffer, packed.byteOffset + 8, width * height * 4);
	return { width, height, rgba };
}

async function decodeToRgba(file: File): Promise<{
	width: number;
	height: number;
	rgba: Uint8Array;
}> {
	const fileFmt = detectFormat(file);
	if (fileFmt === 'tiff' && wasmModule?.decode_tiff) {
		const fileBuffer = await file.arrayBuffer();
		return unpackTiffRgba(wasmModule.decode_tiff(new Uint8Array(fileBuffer)));
	}

	let bitmap: ImageBitmap | null = null;
	let canvas: OffscreenCanvas | null = null;
	try {
		bitmap = await createImageBitmap(file);
		const { width, height } = bitmap;
		canvas = new OffscreenCanvas(width, height);
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('Canvas 2D context unavailable');
		ctx.drawImage(bitmap, 0, 0);
		const imageData = ctx.getImageData(0, 0, width, height);
		return {
			width,
			height,
			rgba: new Uint8Array(imageData.data.buffer),
		};
	} finally {
		bitmap?.close();
		resetCanvas(canvas);
	}
}

async function processMultiPdf(id: number, files: File[], config: ConverterConfig): Promise<void> {
	self.postMessage({ id, type: 'progress', stage: 'Preparing PDF', percent: 5 });

	const pdfQuality = Math.min(Math.max(config.quality || 0.85, 0.3), 0.95);
	const imagePages: PdfImagePage[] = [];

	for (let i = 0; i < files.length; i++) {
		throwIfCancelled(id);
		const file = files[i]!;
		const pct = 5 + Math.round((i / files.length) * 80);
		self.postMessage({
			id,
			type: 'progress',
			stage: `Encoding page ${i + 1}/${files.length}`,
			percent: pct,
		});

		let width = 0;
		let height = 0;
		let canvas: OffscreenCanvas | null = null;
		let bitmap: ImageBitmap | null = null;

		try {
			const fileFmt = detectFormat(file);
			if (fileFmt === 'tiff' && wasmModule?.decode_tiff) {
				const fileBuffer = await file.arrayBuffer();
				const unpacked = unpackTiffRgba(wasmModule.decode_tiff(new Uint8Array(fileBuffer)));
				width = unpacked.width;
				height = unpacked.height;
				canvas = new OffscreenCanvas(width, height);
				const ctx = canvas.getContext('2d');
				if (!ctx) throw new Error('Canvas 2D context unavailable');
				ctx.fillStyle = config.backgroundColor || '#ffffff';
				ctx.fillRect(0, 0, width, height);
				const clampedRgba = new Uint8ClampedArray(unpacked.rgba.length);
				clampedRgba.set(unpacked.rgba);
				ctx.putImageData(new ImageData(clampedRgba, width, height), 0, 0);
			} else {
				bitmap = await createImageBitmap(file);
				width = bitmap.width;
				height = bitmap.height;
				canvas = new OffscreenCanvas(width, height);
				const ctx = canvas.getContext('2d');
				if (!ctx) throw new Error('Canvas 2D context unavailable');
				ctx.fillStyle = config.backgroundColor || '#ffffff';
				ctx.fillRect(0, 0, width, height);
				ctx.drawImage(bitmap, 0, 0);
			}

			const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: pdfQuality });
			if (blob.size === 0) {
				throw new Error('Failed to encode PDF page JPEG.');
			}
			const buf = await blob.arrayBuffer();
			imagePages.push({
				jpegBytes: new Uint8Array(buf),
				pixelW: width,
				pixelH: height,
			});
		} finally {
			bitmap?.close();
			resetCanvas(canvas);
		}
	}

	throwIfCancelled(id);
	self.postMessage({ id, type: 'progress', stage: 'Building PDF', percent: 90 });

	// Build directly as BlobPart[] — eliminates the contiguous full-PDF Uint8Array copy.
	const pdfBlob = buildMultiPagePdfBlob(imagePages, config);

	self.postMessage({ id, type: 'progress', stage: 'Done', percent: 100 });
	self.postMessage({
		id,
		type: 'result',
		result: {
			blob: pdfBlob,
			mimeType: 'application/pdf',
			originalSize: files.reduce((s, f) => s + f.size, 0),
			convertedSize: pdfBlob.size,
			originalFormat: 'multi',
			outputFormat: 'pdf',
			width: 0,
			height: 0,
			pageCount: files.length,
		},
	});
}

async function processDecodePreview(id: number, file: File, maxSize: number): Promise<void> {
	if (!wasmModule?.decode_tiff) {
		throw new Error('TIFF decoding requires WASM module');
	}

	const fileBuffer = await file.arrayBuffer();
	const packed = wasmModule.decode_tiff(new Uint8Array(fileBuffer));
	const view = new DataView(packed.buffer, packed.byteOffset, packed.byteLength);
	const width = view.getUint32(0, true);
	const height = view.getUint32(4, true);
	const rgbaSlice = packed.slice(8, 8 + width * height * 4);
	const rgba = new Uint8ClampedArray(rgbaSlice.buffer);

	let previewCanvas: OffscreenCanvas | null = null;
	let thumbCanvas: OffscreenCanvas | null = null;
	try {
		previewCanvas = new OffscreenCanvas(width, height);
		const previewCtx = previewCanvas.getContext('2d');
		if (!previewCtx) throw new Error('Canvas 2D context unavailable');
		previewCtx.putImageData(new ImageData(rgba, width, height), 0, 0);
		const previewBlob = await previewCanvas.convertToBlob({ type: 'image/png' });
		const previewBuffer = await previewBlob.arrayBuffer();

		const scale = Math.min(maxSize / width, maxSize / height, 1);
		const tw = Math.round(width * scale) || 1;
		const th = Math.round(height * scale) || 1;
		thumbCanvas = new OffscreenCanvas(tw, th);
		const thumbCtx = thumbCanvas.getContext('2d');
		if (!thumbCtx) throw new Error('Canvas 2D context unavailable');
		thumbCtx.drawImage(previewCanvas, 0, 0, tw, th);
		const thumbBlob = await thumbCanvas.convertToBlob({ type: 'image/jpeg', quality: 0.7 });
		const thumbBuffer = await thumbBlob.arrayBuffer();

		self.postMessage(
			{
				id,
				type: 'result',
				result: { previewBuffer, thumbBuffer, width, height },
			},
			[previewBuffer, thumbBuffer],
		);
	} finally {
		resetCanvas(previewCanvas);
		resetCanvas(thumbCanvas);
	}
}

interface TraceWorkerConfig {
	colorMode: string;
	hierarchical: string;
	filterSpeckle: number;
	colorPrecision: number;
	layerDifference: number;
	cornerThreshold: number;
	lengthThreshold: number;
	spliceThreshold: number;
	maxIterations: number;
	pathPrecision: number;
}

async function processTrace(id: number, file: File, traceConfig: TraceWorkerConfig): Promise<void> {
	if (!wasmModule?.trace_to_svg) {
		throw new Error('SVG tracing requires WASM module. Please reload the page.');
	}

	throwIfCancelled(id);
	self.postMessage({ id, type: 'progress', stage: 'Decoding', percent: 10 });
	const { width, height, rgba } = await decodeToRgba(file);

	throwIfCancelled(id);
	self.postMessage({ id, type: 'progress', stage: 'Tracing', percent: 40 });
	const t0 = performance.now();

	const svg = wasmModule.trace_to_svg(
		rgba,
		width,
		height,
		traceConfig.colorMode,
		traceConfig.hierarchical,
		traceConfig.filterSpeckle,
		traceConfig.colorPrecision,
		traceConfig.layerDifference,
		traceConfig.cornerThreshold,
		traceConfig.lengthThreshold,
		traceConfig.spliceThreshold,
		traceConfig.maxIterations,
		traceConfig.pathPrecision,
	);

	const durationMs = Math.round(performance.now() - t0);
	self.postMessage({ id, type: 'progress', stage: 'Done', percent: 100 });

	self.postMessage({
		id,
		type: 'result',
		result: {
			svg,
			svgSize: new Blob([svg]).size,
			originalSize: file.size,
			width,
			height,
			durationMs,
		},
	});
}

async function processConvert(id: number, file: File, config: ConverterConfig): Promise<void> {
	const postProgress = (stage: string, percent: number) => {
		self.postMessage({ id, type: 'progress', stage, percent });
	};

	let outCanvas: OffscreenCanvas | null = null;
	try {
		throwIfCancelled(id);
		postProgress('Decoding', 10);
		const decoded = await decodeToRgba(file);
		const { width, height } = decoded;
		let rgba = decoded.rgba;

		if (config.grayscale) {
			throwIfCancelled(id);
			postProgress('Grayscale', 35);
			if (wasmModule?.to_grayscale) {
				rgba = new Uint8Array(wasmModule.to_grayscale(rgba, width, height));
			} else {
				for (let i = 0; i < rgba.length; i += 4) {
					const r = rgba[i] ?? 0;
					const g = rgba[i + 1] ?? 0;
					const b = rgba[i + 2] ?? 0;
					const y = (54 * r + 183 * g + 19 * b + 128) >> 8;
					rgba[i] = y;
					rgba[i + 1] = y;
					rgba[i + 2] = y;
				}
			}
		}

		const formatSupportsAlpha =
			config.outputFormat !== 'jpeg' &&
			config.outputFormat !== 'pdf' &&
			(config.outputFormat === 'png' ||
				config.outputFormat === 'webp' ||
				config.outputFormat === 'avif' ||
				config.outputFormat === 'bmp' ||
				config.outputFormat === 'tiff' ||
				config.outputFormat === 'ico');
		const shouldRemoveAlpha = !formatSupportsAlpha || !config.preserveTransparency;

		if (shouldRemoveAlpha) {
			throwIfCancelled(id);
			postProgress('Compositing', 45);
			const [bgR, bgG, bgB] = parseHexColor(config.backgroundColor);

			if (wasmModule?.alpha_composite) {
				rgba = new Uint8Array(
					wasmModule.alpha_composite(rgba, width, height, bgR, bgG, bgB),
				);
			} else {
				for (let i = 0; i < rgba.length; i += 4) {
					const a = (rgba[i + 3] ?? 255) / 255;
					const invA = 1 - a;
					rgba[i] = Math.round((rgba[i] ?? 0) * a + bgR * invA);
					rgba[i + 1] = Math.round((rgba[i + 1] ?? 0) * a + bgG * invA);
					rgba[i + 2] = Math.round((rgba[i + 2] ?? 0) * a + bgB * invA);
					rgba[i + 3] = 255;
				}
			}
		}

		throwIfCancelled(id);
		postProgress('Encoding', 60);
		outCanvas = new OffscreenCanvas(width, height);
		const outCtx = outCanvas.getContext('2d');
		if (!outCtx) throw new Error('Canvas 2D context unavailable');
		const clampedPixels = new Uint8ClampedArray(rgba.length);
		clampedPixels.set(rgba);
		outCtx.putImageData(new ImageData(clampedPixels, width, height), 0, 0);

		const { outputBuffer, mimeType, previewBuffer } = await encodeToFormat(
			config,
			outCanvas,
			rgba,
			width,
			height,
			wasmModule,
			postProgress,
			shouldRemoveAlpha,
		);

		postProgress('Done', 100);

		const transferBuffers = [outputBuffer];
		if (previewBuffer) transferBuffers.push(previewBuffer);

		self.postMessage(
			{
				id,
				type: 'result',
				result: {
					buffer: outputBuffer,
					previewBuffer,
					mimeType,
					originalSize: file.size,
					convertedSize: outputBuffer.byteLength,
					originalFormat: detectFormat(file),
					outputFormat: config.outputFormat,
					width,
					height,
				},
			},
			transferBuffers,
		);
	} finally {
		resetCanvas(outCanvas);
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
				const origin = self.location?.origin || '';
				const jsUrl = msg.wasmJsUrl.startsWith('http')
					? msg.wasmJsUrl
					: `${origin}${msg.wasmJsUrl}`;
				const bgUrl = msg.wasmBgUrl.startsWith('http')
					? msg.wasmBgUrl
					: `${origin}${msg.wasmBgUrl}`;

				const wasmJs = (await import(
					/* webpackIgnore: true */ /* turbopackIgnore: true */ jsUrl
				)) as ConverterWasmModule;
				await wasmJs.default({
					module_or_path: msg.wasmModule ?? bgUrl,
				});
				wasmModule = wasmJs;
			} catch (err) {
				console.warn('[converter-worker] WASM init failed:', err);
			}
			self.postMessage({ type: 'ready' });
		})();
		return;
	}

	if (initDone) await initDone;

	const id = msg.id as number;
	try {
		if (msg.type === 'convert') {
			await processConvert(id, msg.file, msg.config);
		} else if (msg.type === 'build-multi-pdf') {
			await processMultiPdf(id, msg.files, msg.config);
		} else if (msg.type === 'decode-preview') {
			await processDecodePreview(id, msg.file, msg.maxSize);
		} else if (msg.type === 'trace') {
			await processTrace(id, msg.file, msg.config);
		}
	} catch (err) {
		self.postMessage({
			id,
			type: 'error',
			message: err instanceof Error ? err.message : String(err),
		});
	} finally {
		cancelledIds.delete(id);
	}
};
