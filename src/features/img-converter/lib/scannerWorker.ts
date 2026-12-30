/**
 * Document Scanner Web Worker
 *
 * Handles `'detect' | 'warp-enhance' | 'enhance-only' | 'analyze-quality' | 'cancel'`
 * using a single isolated `wasm/scanner` instance. Accepts pre-compiled
 * `WebAssembly.Module` instances and never transfers `wasm.memory.buffer`.
 */

import type { ScannerWasmModule } from '@/types/wasm';

let wasmModule: ScannerWasmModule | null = null;
let initDone: Promise<void> | null = null;
const cancelledIds = new Set<number>();

function throwIfCancelled(id: number): void {
	if (cancelledIds.has(id)) {
		cancelledIds.delete(id);
		throw new DOMException('Cancelled', 'AbortError');
	}
}

function copyBuffer(view: Uint8Array | Float32Array): ArrayBuffer {
	const copy = new Uint8Array(view.byteLength);
	copy.set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
	return copy.buffer;
}

function resetCanvas(canvas: OffscreenCanvas | null): void {
	if (canvas) {
		canvas.width = 0;
		canvas.height = 0;
	}
}

function requireWasm(): ScannerWasmModule {
	if (!wasmModule) {
		throw new Error('Scanner WASM module unavailable. Please reload the page.');
	}
	return wasmModule;
}

function handleDetect(
	id: number,
	rgbaBuffer: ArrayBuffer,
	width: number,
	height: number,
	thorough: boolean,
): void {
	throwIfCancelled(id);
	const wasm = requireWasm();
	const out = wasm.detect_document_quad(new Uint8Array(rgbaBuffer), width, height, thorough);
	const buffer = copyBuffer(out);
	self.postMessage({ id, type: 'result', result: { buffer } }, [buffer]);
}

async function handleWarpEnhance(
	id: number,
	msg: {
		rgba: ArrayBuffer;
		srcW: number;
		srcH: number;
		cornersPx: Float32Array;
		focalPx?: number;
		maxEdge: number;
		preset: number;
		strength: number;
		withQuality?: boolean;
		encodeJpeg?: boolean;
		jpegQuality?: number;
	},
): Promise<void> {
	throwIfCancelled(id);
	const wasm = requireWasm();
	const dims = wasm.estimate_warp_size(
		msg.cornersPx,
		msg.srcW,
		msg.srcH,
		msg.focalPx ?? 0,
		msg.maxEdge,
	);
	const dstW = dims[0] ?? 0;
	const dstH = dims[1] ?? 0;
	if (dstW <= 0 || dstH <= 0) {
		throw new Error('Could not rectify document from selected corners.');
	}

	const warped = wasm.warp_perspective(
		new Uint8Array(msg.rgba),
		msg.srcW,
		msg.srcH,
		msg.cornersPx,
		dstW,
		dstH,
	);
	throwIfCancelled(id);

	const enhanced =
		msg.preset === 0 ? warped : wasm.enhance_scan(warped, dstW, dstH, msg.preset, msg.strength);
	throwIfCancelled(id);

	let qualityBuffer: ArrayBuffer | null = null;
	if (msg.withQuality) {
		const unitQuad = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
		const qualityOut = wasm.analyze_scan_quality(enhanced, dstW, dstH, unitQuad);
		qualityBuffer = copyBuffer(qualityOut);
	}

	if (msg.encodeJpeg) {
		let canvas: OffscreenCanvas | null = null;
		try {
			canvas = new OffscreenCanvas(dstW, dstH);
			const ctx = canvas.getContext('2d');
			if (!ctx) throw new Error('Canvas 2D context unavailable');
			const clamped = new Uint8ClampedArray(enhanced.length);
			clamped.set(enhanced);
			ctx.putImageData(new ImageData(clamped, dstW, dstH), 0, 0);
			const blob = await canvas.convertToBlob({
				type: 'image/jpeg',
				quality: msg.jpegQuality ?? 0.9,
			});
			if (blob.size === 0) throw new Error('Failed to encode scanned page JPEG.');
			const jpegBuffer = await blob.arrayBuffer();
			const transfers: Transferable[] = [jpegBuffer];
			if (qualityBuffer) transfers.push(qualityBuffer);
			self.postMessage(
				{
					id,
					type: 'result',
					result: { jpegBuffer, width: dstW, height: dstH, qualityBuffer },
				},
				transfers,
			);
			return;
		} finally {
			resetCanvas(canvas);
		}
	}

	const rgbaBuffer = copyBuffer(enhanced);
	const transfers: Transferable[] = [rgbaBuffer];
	if (qualityBuffer) transfers.push(qualityBuffer);
	self.postMessage(
		{
			id,
			type: 'result',
			result: { rgbaBuffer, width: dstW, height: dstH, qualityBuffer },
		},
		transfers,
	);
}

function handleEnhanceOnly(
	id: number,
	rgbaBuffer: ArrayBuffer,
	width: number,
	height: number,
	preset: number,
	strength: number,
): void {
	throwIfCancelled(id);
	const wasm = requireWasm();
	const input = new Uint8Array(rgbaBuffer);
	const enhanced =
		preset === 0 ? input : wasm.enhance_scan(input, width, height, preset, strength);
	const outBuffer = copyBuffer(enhanced);
	self.postMessage({ id, type: 'result', result: { rgbaBuffer: outBuffer, width, height } }, [
		outBuffer,
	]);
}

function handleAnalyzeQuality(
	id: number,
	rgbaBuffer: ArrayBuffer,
	width: number,
	height: number,
	cornersNorm: Float32Array,
): void {
	throwIfCancelled(id);
	const wasm = requireWasm();
	const out = wasm.analyze_scan_quality(new Uint8Array(rgbaBuffer), width, height, cornersNorm);
	const buffer = copyBuffer(out);
	self.postMessage({ id, type: 'result', result: { buffer } }, [buffer]);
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
				)) as ScannerWasmModule;
				await wasmJs.default({
					module_or_path: msg.wasmModule ?? bgUrl,
				});
				wasmModule = wasmJs;
			} catch (err) {
				console.warn('[scanner-worker] WASM init failed:', err);
			}
			self.postMessage({ type: 'ready' });
		})();
		return;
	}

	if (initDone) await initDone;

	const id = msg.id as number;
	try {
		if (msg.type === 'detect') {
			handleDetect(id, msg.rgba, msg.width, msg.height, Boolean(msg.thorough));
		} else if (msg.type === 'warp-enhance') {
			await handleWarpEnhance(id, msg);
		} else if (msg.type === 'enhance-only') {
			handleEnhanceOnly(id, msg.rgba, msg.width, msg.height, msg.preset, msg.strength);
		} else if (msg.type === 'analyze-quality') {
			handleAnalyzeQuality(id, msg.rgba, msg.width, msg.height, msg.cornersNorm);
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
