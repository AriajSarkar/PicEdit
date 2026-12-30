/**
 * Conversion Worker Bridge — single shared typed WorkerPoolBridge.
 *
 * Consolidates format conversion, SVG tracing, TIFF preview decoding, and
 * multi-page PDF assembly into ONE worker pool (1–4 workers total instead
 * of 13). Uses revocable Object URLs instead of base64 data URLs.
 */

import type {
	ConverterConfig,
	ConvertedResult,
	TracerConfig,
	TraceResult,
} from '@/features/img-converter/types';
import { workerTimeout } from '@/lib/imageUtils';
import { sanitizeSvg } from '@/lib/svgSanitizer';
import { WorkerPoolBridge } from '@/lib/workerPoolBridge';

// ── Internal discriminated union for the shared pool ────────────────────────

interface ConvertedBlobResult {
	kind: 'convert';
	blob: Blob;
	previewBlob?: Blob;
	mimeType: string;
	originalSize: number;
	convertedSize: number;
	originalFormat: string;
	outputFormat: string;
	width: number;
	height: number;
}

interface TraceBridgeResult {
	kind: 'trace';
	result: TraceResult;
}

interface TiffPreviewBridgeResult {
	kind: 'decode-preview';
	previewUrl: string;
	thumbnailUrl: string;
	width: number;
	height: number;
}

interface MultiPdfBridgeResult {
	kind: 'build-multi-pdf';
	blob: Blob;
	pageCount: number;
	originalSize: number;
	convertedSize: number;
}

type ConverterPoolResult =
	| ConvertedBlobResult
	| TraceBridgeResult
	| TiffPreviewBridgeResult
	| MultiPdfBridgeResult;

export interface TiffPreviewResult {
	previewUrl: string;
	thumbnailUrl: string;
	width: number;
	height: number;
}

// ── Single shared worker pool ───────────────────────────────────────────────

const sharedBridge = new WorkerPoolBridge<ConverterPoolResult>({
	workerFactory: () =>
		new Worker(new URL('./conversionWorker.ts', import.meta.url), { type: 'module' }),
	wasmJsPath: '/wasm/converter/converter.js',
	wasmBgPath: '/wasm/converter/converter_bg.wasm',
	messageType: 'convert',
	scope: 'converter',
	transformResult: (r, messageType) => {
		if (messageType === 'trace') {
			const rawSvg = r.svg as string;
			const svg = sanitizeSvg(rawSvg) || rawSvg;
			const blob = new Blob([svg], { type: 'image/svg+xml' });
			return {
				kind: 'trace',
				result: {
					svg,
					blob,
					url: URL.createObjectURL(blob),
					svgSize: blob.size,
					originalSize: r.originalSize as number,
					durationMs: r.durationMs as number,
				},
			};
		}

		if (messageType === 'decode-preview') {
			const previewBlob = new Blob([r.previewBuffer as ArrayBuffer], { type: 'image/png' });
			const thumbBlob = new Blob([r.thumbBuffer as ArrayBuffer], { type: 'image/jpeg' });
			return {
				kind: 'decode-preview',
				previewUrl: URL.createObjectURL(previewBlob),
				thumbnailUrl: URL.createObjectURL(thumbBlob),
				width: r.width as number,
				height: r.height as number,
			};
		}

		if (messageType === 'build-multi-pdf') {
			const blob =
				r.blob instanceof Blob
					? r.blob
					: new Blob([r.buffer as ArrayBuffer], { type: 'application/pdf' });
			return {
				kind: 'build-multi-pdf',
				blob,
				pageCount: r.pageCount as number,
				originalSize: r.originalSize as number,
				convertedSize: r.convertedSize as number,
			};
		}

		const previewBuffer = r.previewBuffer as ArrayBuffer | null | undefined;
		return {
			kind: 'convert',
			blob: new Blob([r.buffer as ArrayBuffer], { type: r.mimeType as string }),
			...(previewBuffer
				? { previewBlob: new Blob([previewBuffer], { type: 'image/jpeg' }) }
				: {}),
			mimeType: r.mimeType as string,
			originalSize: r.originalSize as number,
			convertedSize: r.convertedSize as number,
			originalFormat: r.originalFormat as string,
			outputFormat: r.outputFormat as string,
			width: r.width as number,
			height: r.height as number,
		};
	},
});

let activePoolUsers = 0;

function retainPool(): Promise<boolean> {
	activePoolUsers++;
	return sharedBridge.init();
}

function releasePool(): void {
	activePoolUsers = Math.max(0, activePoolUsers - 1);
	if (activePoolUsers === 0) {
		sharedBridge.terminate();
	}
}

function buildPreviewObjectUrl(blob: Blob, mimeType: string, previewBlob?: Blob): string {
	if (previewBlob) return URL.createObjectURL(previewBlob);
	if (mimeType === 'application/pdf') return '';
	return URL.createObjectURL(blob);
}

// ── Public API (100% compatible signatures) ─────────────────────────────────

export function initConversionWorkers(): Promise<boolean> {
	return retainPool();
}

export async function convertImageInWorker(
	file: File,
	config: ConverterConfig,
	onProgress?: (stage: string, percent: number) => void,
): Promise<ConvertedResult> {
	const timeout = workerTimeout({ fileSize: file.size });
	const result = await sharedBridge.execute({ file, config }, onProgress, timeout, undefined, {
		messageType: 'convert',
	});

	if (result === null || result.kind !== 'convert') {
		return convertImageFallback(file, config, onProgress);
	}

	const originalSize = result.originalSize;
	const convertedSize = result.convertedSize;
	const compressionRatio =
		originalSize > 0 ? ((originalSize - convertedSize) / originalSize) * 100 : 0;

	return {
		blob: result.blob,
		dataUrl: buildPreviewObjectUrl(result.blob, result.mimeType, result.previewBlob),
		originalSize,
		convertedSize,
		originalFormat: result.originalFormat,
		outputFormat: result.outputFormat,
		width: result.width,
		height: result.height,
		format: result.outputFormat,
		compressionRatio,
	};
}

export function terminateConversionWorkers(): void {
	releasePool();
}

export function initTracerWorkers(): Promise<boolean> {
	return retainPool();
}

export async function traceImageInWorker(
	file: File,
	config: TracerConfig,
	onProgress?: (stage: string, percent: number) => void,
): Promise<TraceResult> {
	const timeout = workerTimeout({ fileSize: file.size });
	const result = await sharedBridge.execute({ file, config }, onProgress, timeout, undefined, {
		messageType: 'trace',
	});
	if (result === null || result.kind !== 'trace') {
		throw new Error('SVG tracer workers unavailable. Please reload the page.');
	}
	return result.result;
}

export function terminateTracerWorkers(): void {
	releasePool();
}

export async function decodeTiffPreview(
	file: File,
	maxSize = 88,
): Promise<TiffPreviewResult | null> {
	const result = await sharedBridge.execute(
		{ file, maxSize },
		undefined,
		workerTimeout({ fileSize: file.size }),
		undefined,
		{ messageType: 'decode-preview' },
	);
	if (result === null || result.kind !== 'decode-preview') return null;
	return {
		previewUrl: result.previewUrl,
		thumbnailUrl: result.thumbnailUrl,
		width: result.width,
		height: result.height,
	};
}

export function terminatePreviewWorkers(): void {
	if (activePoolUsers === 0) {
		sharedBridge.terminate();
	}
}

export async function buildMultiPagePdfInWorker(
	files: File[],
	config: ConverterConfig,
	onProgress?: (stage: string, percent: number) => void,
): Promise<{ blob: Blob; pageCount: number; originalSize: number; convertedSize: number }> {
	const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
	const timeout = Math.max(60_000, workerTimeout({ fileSize: totalBytes }));
	const result = await sharedBridge.execute({ files, config }, onProgress, timeout, undefined, {
		messageType: 'build-multi-pdf',
	});

	if (result === null || result.kind !== 'build-multi-pdf') {
		throw new Error('PDF worker unavailable. Please reload the page.');
	}

	return {
		blob: result.blob,
		pageCount: result.pageCount,
		originalSize: result.originalSize,
		convertedSize: result.convertedSize,
	};
}

// ── Main-thread Canvas fallback ─────────────────────────────────────────────

const CANVAS_MIME: Record<string, string> = {
	jpeg: 'image/jpeg',
	png: 'image/png',
	webp: 'image/webp',
	avif: 'image/avif',
};

async function convertImageFallback(
	file: File,
	config: ConverterConfig,
	onProgress?: (stage: string, percent: number) => void,
): Promise<ConvertedResult> {
	if (['bmp', 'tiff', 'ico', 'pdf'].includes(config.outputFormat)) {
		throw new Error(
			`${config.outputFormat.toUpperCase()} encoding requires WASM. Please reload the page and try again.`,
		);
	}

	onProgress?.('Decoding', 10);
	let img: ImageBitmap | null = null;
	let canvas: HTMLCanvasElement | null = null;
	let blob: Blob;
	let width = 0;
	let height = 0;

	try {
		img = await createImageBitmap(file);
		width = img.width;
		height = img.height;

		canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('Canvas 2D context unavailable');

		if (config.outputFormat === 'jpeg' || !config.preserveTransparency) {
			ctx.fillStyle = config.backgroundColor;
			ctx.fillRect(0, 0, width, height);
		}

		ctx.drawImage(img, 0, 0);
		img.close();
		img = null;

		onProgress?.('Encoding', 60);

		const mimeType = CANVAS_MIME[config.outputFormat] || 'image/png';
		const quality = ['jpeg', 'webp'].includes(config.outputFormat) ? config.quality : undefined;

		blob = await new Promise<Blob>((resolve, reject) => {
			canvas!.toBlob(
				(b) => (b && b.size > 0 ? resolve(b) : reject(new Error('Canvas encoding failed'))),
				mimeType,
				quality,
			);
		});
	} finally {
		img?.close();
		if (canvas) {
			canvas.width = 0;
			canvas.height = 0;
		}
	}

	onProgress?.('Done', 100);

	const originalSize = file.size;
	const convertedSize = blob.size;
	const origType = file.type || 'image/unknown';
	const origFmt = origType.replace('image/', '').replace('x-icon', 'ico');

	return {
		blob,
		dataUrl: URL.createObjectURL(blob),
		originalSize,
		convertedSize,
		originalFormat: origFmt,
		outputFormat: config.outputFormat,
		width,
		height,
		format: config.outputFormat,
		compressionRatio:
			originalSize > 0 ? ((originalSize - convertedSize) / originalSize) * 100 : 0,
	};
}
