// ═══════════════════════════════════════════════════════════════════
// PicEdit — Document Scanner Worker Bridge
//
// Single dedicated WorkerPoolBridge (maxPoolSize: 1) for 10 Hz live quad
// detection, homography rectification, enhancement, and quality analysis.
// Falls back to main-thread WASM cleanly when Web Workers are unavailable.
// ═══════════════════════════════════════════════════════════════════

import { loadCompiledWasmModule } from '@/lib/wasmModuleCache';
import { WorkerPoolBridge } from '@/lib/workerPoolBridge';
import type { ScannerWasmModule } from '@/types/wasm';
import {
	SCAN_PRESET_CODE,
	parseDetectionOutput,
	parseQualityOutput,
	type DetectionResult,
	type ScanPresetId,
	type ScanQuality,
} from './scannerTypes';

const SCANNER_WASM_JS = '/wasm/scanner/scanner.js';
const SCANNER_WASM_BG = '/wasm/scanner/scanner_bg.wasm';

interface DetectResult {
	kind: 'detect';
	detection: DetectionResult;
}

interface WarpEnhanceBridgeResult {
	kind: 'warp-enhance';
	rgbaBuffer?: ArrayBuffer;
	jpegBlob?: Blob;
	width: number;
	height: number;
	quality: ScanQuality | null;
}

interface EnhanceOnlyResult {
	kind: 'enhance-only';
	rgbaBuffer: ArrayBuffer;
	width: number;
	height: number;
}

interface QualityBridgeResult {
	kind: 'analyze-quality';
	quality: ScanQuality | null;
}

type ScannerPoolResult =
	| DetectResult
	| WarpEnhanceBridgeResult
	| EnhanceOnlyResult
	| QualityBridgeResult;

export interface WarpEnhanceParams {
	rgba: Uint8Array;
	srcW: number;
	srcH: number;
	cornersPx: Float32Array;
	focalPx?: number;
	maxEdge: number;
	preset: ScanPresetId;
	strength: number;
	withQuality?: boolean;
	encodeJpeg?: boolean;
	jpegQuality?: number;
}

export interface WarpEnhanceOutput {
	rgbaBuffer?: ArrayBuffer;
	jpegBlob?: Blob;
	width: number;
	height: number;
	quality: ScanQuality | null;
}

const scannerBridge = new WorkerPoolBridge<ScannerPoolResult>({
	workerFactory: () =>
		new Worker(new URL('./scannerWorker.ts', import.meta.url), { type: 'module' }),
	wasmJsPath: SCANNER_WASM_JS,
	wasmBgPath: SCANNER_WASM_BG,
	messageType: 'detect',
	maxPoolSize: 1,
	requestTimeoutMs: 25_000,
	scope: 'scanner',
	transformResult: (r, messageType) => {
		if (messageType === 'detect') {
			const arr = new Float32Array(r.buffer as ArrayBuffer);
			return { kind: 'detect', detection: parseDetectionOutput(arr) };
		}
		if (messageType === 'enhance-only') {
			return {
				kind: 'enhance-only',
				rgbaBuffer: r.rgbaBuffer as ArrayBuffer,
				width: r.width as number,
				height: r.height as number,
			};
		}
		if (messageType === 'analyze-quality') {
			const arr = new Float32Array(r.buffer as ArrayBuffer);
			return { kind: 'analyze-quality', quality: parseQualityOutput(arr) };
		}
		const qualityBuf = r.qualityBuffer as ArrayBuffer | null | undefined;
		const quality = qualityBuf ? parseQualityOutput(new Float32Array(qualityBuf)) : null;
		const jpegBuffer = r.jpegBuffer as ArrayBuffer | undefined;
		const rgbaBuffer = r.rgbaBuffer as ArrayBuffer | undefined;
		return {
			kind: 'warp-enhance',
			...(jpegBuffer ? { jpegBlob: new Blob([jpegBuffer], { type: 'image/jpeg' }) } : {}),
			...(rgbaBuffer ? { rgbaBuffer } : {}),
			width: r.width as number,
			height: r.height as number,
			quality,
		};
	},
});

let fallbackWasmPromise: Promise<ScannerWasmModule> | null = null;

async function getMainThreadWasm(): Promise<ScannerWasmModule> {
	if (fallbackWasmPromise) return fallbackWasmPromise;
	fallbackWasmPromise = (async () => {
		const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';
		const origin = typeof window !== 'undefined' ? window.location.origin : '';
		const jsUrl = `${origin}${basePath}${SCANNER_WASM_JS}`;
		const bgUrl = `${origin}${basePath}${SCANNER_WASM_BG}`;
		const compiled = await loadCompiledWasmModule(bgUrl);
		const wasmJs = (await import(
			/* webpackIgnore: true */ /* turbopackIgnore: true */ jsUrl
		)) as ScannerWasmModule;
		await wasmJs.default({ module_or_path: compiled ?? bgUrl });
		return wasmJs;
	})();
	try {
		return await fallbackWasmPromise;
	} catch (err) {
		fallbackWasmPromise = null;
		throw err;
	}
}

function toOwnedBuffer(bytes: Uint8Array): ArrayBuffer {
	const copy = new Uint8Array(bytes.byteLength);
	copy.set(bytes);
	return copy.buffer;
}

export function initScannerWorker(): Promise<boolean> {
	if (typeof Worker === 'undefined') return Promise.resolve(false);
	return scannerBridge.init();
}

export function terminateScannerWorker(): void {
	scannerBridge.terminate();
}

export async function detectDocumentInWorker(
	rgba: Uint8Array,
	width: number,
	height: number,
	thorough: boolean,
	signal?: AbortSignal,
): Promise<DetectionResult> {
	if (typeof Worker !== 'undefined') {
		const buffer = toOwnedBuffer(rgba);
		const res = await scannerBridge.execute(
			{ rgba: buffer, width, height, thorough },
			undefined,
			thorough ? 15_000 : 4_000,
			[buffer],
			{ messageType: 'detect', signal },
		);
		if (res && res.kind === 'detect') return res.detection;
	}

	const wasm = await getMainThreadWasm();
	return parseDetectionOutput(wasm.detect_document_quad(rgba, width, height, thorough));
}

export async function warpEnhanceInWorker(
	params: WarpEnhanceParams,
	signal?: AbortSignal,
): Promise<WarpEnhanceOutput> {
	const presetCode = SCAN_PRESET_CODE[params.preset];
	if (typeof Worker !== 'undefined') {
		const buffer = toOwnedBuffer(params.rgba);
		const res = await scannerBridge.execute(
			{
				rgba: buffer,
				srcW: params.srcW,
				srcH: params.srcH,
				cornersPx: params.cornersPx,
				focalPx: params.focalPx ?? 0,
				maxEdge: params.maxEdge,
				preset: presetCode,
				strength: params.strength,
				withQuality: Boolean(params.withQuality),
				encodeJpeg: Boolean(params.encodeJpeg),
				jpegQuality: params.jpegQuality ?? 0.9,
			},
			undefined,
			30_000,
			[buffer],
			{ messageType: 'warp-enhance', signal },
		);
		if (res && res.kind === 'warp-enhance') {
			return {
				...(res.rgbaBuffer ? { rgbaBuffer: res.rgbaBuffer } : {}),
				...(res.jpegBlob ? { jpegBlob: res.jpegBlob } : {}),
				width: res.width,
				height: res.height,
				quality: res.quality,
			};
		}
	}

	const wasm = await getMainThreadWasm();
	const dims = wasm.estimate_warp_size(
		params.cornersPx,
		params.srcW,
		params.srcH,
		params.focalPx ?? 0,
		params.maxEdge,
	);
	const dstW = dims[0] ?? 0;
	const dstH = dims[1] ?? 0;
	if (dstW <= 0 || dstH <= 0) {
		throw new Error('Could not rectify document from selected corners.');
	}
	const warped = wasm.warp_perspective(
		params.rgba,
		params.srcW,
		params.srcH,
		params.cornersPx,
		dstW,
		dstH,
	);
	const enhanced =
		presetCode === 0
			? warped
			: wasm.enhance_scan(warped, dstW, dstH, presetCode, params.strength);
	const quality = params.withQuality
		? parseQualityOutput(
				wasm.analyze_scan_quality(
					enhanced,
					dstW,
					dstH,
					new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
				),
			)
		: null;

	if (params.encodeJpeg) {
		const canvas = document.createElement('canvas');
		try {
			canvas.width = dstW;
			canvas.height = dstH;
			const ctx = canvas.getContext('2d');
			if (!ctx) throw new Error('Canvas 2D context unavailable');
			const clamped = new Uint8ClampedArray(enhanced.length);
			clamped.set(enhanced);
			ctx.putImageData(new ImageData(clamped, dstW, dstH), 0, 0);
			const jpegBlob = await new Promise<Blob>((resolve, reject) => {
				canvas.toBlob(
					(b) =>
						b && b.size > 0
							? resolve(b)
							: reject(new Error('Failed to encode scan JPEG.')),
					'image/jpeg',
					params.jpegQuality ?? 0.9,
				);
			});
			return { jpegBlob, width: dstW, height: dstH, quality };
		} finally {
			canvas.width = 0;
			canvas.height = 0;
		}
	}

	return { rgbaBuffer: toOwnedBuffer(enhanced), width: dstW, height: dstH, quality };
}

export async function enhanceScanInWorker(
	rgba: Uint8Array,
	width: number,
	height: number,
	preset: ScanPresetId,
	strength: number,
	signal?: AbortSignal,
): Promise<Uint8Array> {
	const presetCode = SCAN_PRESET_CODE[preset];
	if (presetCode === 0) return rgba;

	if (typeof Worker !== 'undefined') {
		const buffer = toOwnedBuffer(rgba);
		const res = await scannerBridge.execute(
			{ rgba: buffer, width, height, preset: presetCode, strength },
			undefined,
			15_000,
			[buffer],
			{ messageType: 'enhance-only', signal },
		);
		if (res && res.kind === 'enhance-only') {
			return new Uint8Array(res.rgbaBuffer);
		}
	}

	const wasm = await getMainThreadWasm();
	return wasm.enhance_scan(rgba, width, height, presetCode, strength);
}

export async function analyzeQualityInWorker(
	rgba: Uint8Array,
	width: number,
	height: number,
	cornersNorm: Float32Array,
	signal?: AbortSignal,
): Promise<ScanQuality | null> {
	if (typeof Worker !== 'undefined') {
		const buffer = toOwnedBuffer(rgba);
		const res = await scannerBridge.execute(
			{ rgba: buffer, width, height, cornersNorm },
			undefined,
			10_000,
			[buffer],
			{ messageType: 'analyze-quality', signal },
		);
		if (res && res.kind === 'analyze-quality') return res.quality;
	}

	const wasm = await getMainThreadWasm();
	return parseQualityOutput(wasm.analyze_scan_quality(rgba, width, height, cornersNorm));
}
