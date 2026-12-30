// ═══════════════════════════════════════════════════════════════════
// PicEdit — Direct MIT `onnxruntime-web` Inference Engine
//
// Zero React, zero AGPL deps, lazy dynamic imports only.
// Supports WebGPU when available with automatic WASM CPU fallback,
// working-resolution caps for 4K/mobile safety, and clean disposal.
// ═══════════════════════════════════════════════════════════════════

import type * as OrtTypes from 'onnxruntime-web';
import { recordDiagnostic } from '@/lib/diagnostics';
import type { DeviceType, ModelType, RgbaBuffer } from '../types';
import { computeModelInputDims, getModelSpec, type ModelExecutionProvider } from './modelRegistry';
import {
	applyAlphaMaskToRgba,
	bilinearUpsampleMask,
	computeWorkingDimensions,
	float16BitsToNumber,
	MAX_WORKING_SIDE_DESKTOP,
	MAX_WORKING_SIDE_MOBILE,
	normalizeOutputMask,
	rgbaToNchwFloat32,
} from './ortTensor';

export const ORT_VERSION = '1.22.0';
export const ORT_CDN_WASM_PATHS = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;

export interface OrtInferenceOptions {
	model: ModelType;
	modelBytes: ArrayBuffer;
	device: DeviceType;
	webGpuAvailable?: boolean;
	maxWorkingSide?: number;
	/** Optional relative (basePath-aware) or absolute URL prefix for ORT `.wasm` binaries. */
	wasmBasePath?: string;
	signal?: AbortSignal;
	onStatus?: (message: string) => void;
}

export interface OrtInferenceResult {
	rgba: Uint8Array;
	width: number;
	height: number;
	executionProvider: ModelExecutionProvider;
	inputWidth: number;
	inputHeight: number;
	elapsedMs: number;
	webGpuFallbackReason?: string;
}

export interface WebGpuAdapterLike {
	features?: { has?: (feature: string) => boolean };
	info?: { isFallbackAdapter?: boolean };
	isFallbackAdapter?: boolean;
	limits?: object;
	requestDevice?: unknown;
}

export interface WebGpuApiLike {
	requestAdapter?: (options?: {
		powerPreference?: 'low-power' | 'high-performance';
	}) => Promise<WebGpuAdapterLike | null>;
}

export interface WebGpuProbeResult {
	adapter: WebGpuAdapterLike | null;
	hasShaderF16: boolean;
}

type OrtModule = typeof OrtTypes;

interface ActiveSession {
	key: string;
	provider: ModelExecutionProvider;
	ort: OrtModule;
	session: OrtTypes.InferenceSession;
}

let activeSession: ActiveSession | null = null;
let cachedWebGpuProbe: WebGpuProbeResult | null = null;

/**
 * Resolves `ort.env.wasm.wasmPaths` for both root `/` (Vercel/dev) and
 * subpath `/PicEdit/` (GitHub Pages) deployments. Defaults to version-pinned jsDelivr CDN
 * so 33 MiB of ORT `.wasm` binaries never enter git or `public/wasm/`.
 */
export function resolveOrtWasmPaths(
	customBase?: string,
	basePath = process.env.NEXT_PUBLIC_BASE_PATH || '',
): string {
	if (!customBase) return ORT_CDN_WASM_PATHS;
	if (/^https?:\/\//i.test(customBase)) {
		return customBase.endsWith('/') ? customBase : `${customBase}/`;
	}
	const cleanBase = basePath.replace(/\/+$/, '');
	const cleanRel = customBase.startsWith('/') ? customBase : `/${customBase}`;
	const joined = `${cleanBase}${cleanRel}`;
	return joined.endsWith('/') ? joined : `${joined}/`;
}

function getDefaultWorkingSide(): number {
	if (typeof navigator !== 'undefined' && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)) {
		return MAX_WORKING_SIDE_MOBILE;
	}
	return MAX_WORKING_SIDE_DESKTOP;
}

function checkAborted(signal?: AbortSignal): void {
	if (signal?.aborted) {
		throw new DOMException('Inference aborted', 'AbortError');
	}
}

function isFallbackAdapter(adapter: WebGpuAdapterLike): boolean {
	return Boolean(adapter.isFallbackAdapter || adapter.info?.isFallbackAdapter);
}

/**
 * Probes WebGPU power preferences and prefers a non-fallback adapter with `shader-f16`
 * (critical on hybrid Optimus laptops where one GPU exposes `shader-f16` and the other does not).
 */
export async function selectWebGpuAdapter(gpu: WebGpuApiLike): Promise<WebGpuProbeResult> {
	if (typeof gpu.requestAdapter !== 'function') {
		return { adapter: null, hasShaderF16: false };
	}
	const attempts: Array<{ powerPreference?: 'low-power' | 'high-performance' } | undefined> = [
		{ powerPreference: 'low-power' },
		{ powerPreference: 'high-performance' },
		undefined,
	];
	let firstHardware: WebGpuAdapterLike | null = null;
	let firstAny: WebGpuAdapterLike | null = null;

	for (const options of attempts) {
		let adapter: WebGpuAdapterLike | null = null;
		try {
			adapter = await gpu.requestAdapter(options);
		} catch {
			continue;
		}
		if (!adapter) continue;
		if (!firstAny) firstAny = adapter;
		const fallback = isFallbackAdapter(adapter);
		if (!fallback && !firstHardware) firstHardware = adapter;
		if (!fallback && adapter.features?.has?.('shader-f16')) {
			return { adapter, hasShaderF16: true };
		}
	}

	const chosen = firstHardware ?? firstAny;
	return {
		adapter: chosen,
		hasShaderF16: Boolean(chosen?.features?.has?.('shader-f16')),
	};
}

async function probeWebGpuAdapter(): Promise<WebGpuProbeResult> {
	if (cachedWebGpuProbe?.adapter) return cachedWebGpuProbe;
	if (typeof navigator === 'undefined') return { adapter: null, hasShaderF16: false };
	const gpu = (navigator as Navigator & { gpu?: WebGpuApiLike }).gpu;
	if (!gpu || typeof gpu.requestAdapter !== 'function') {
		return { adapter: null, hasShaderF16: false };
	}
	const probe = await selectWebGpuAdapter(gpu);
	if (probe.adapter) cachedWebGpuProbe = probe;
	return probe;
}

export async function detectWebGpuSupport(): Promise<boolean> {
	const probe = await probeWebGpuAdapter();
	return probe.adapter !== null;
}

function resizeRgbaWithCanvas(
	rgba: Uint8Array,
	srcW: number,
	srcH: number,
	dstW: number,
	dstH: number,
): Uint8ClampedArray {
	if (srcW === dstW && srcH === dstH) {
		return new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength);
	}

	const makeCanvas = (w: number, h: number): OffscreenCanvas | HTMLCanvasElement => {
		if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
		if (typeof document !== 'undefined') {
			const c = document.createElement('canvas');
			c.width = w;
			c.height = h;
			return c;
		}
		throw new Error('No Canvas API available to resize image for inference');
	};

	const srcCanvas = makeCanvas(srcW, srcH);
	const dstCanvas = makeCanvas(dstW, dstH);
	try {
		const srcCtx = srcCanvas.getContext('2d') as
			| CanvasRenderingContext2D
			| OffscreenCanvasRenderingContext2D
			| null;
		const dstCtx = dstCanvas.getContext('2d') as
			| CanvasRenderingContext2D
			| OffscreenCanvasRenderingContext2D
			| null;
		if (!srcCtx || !dstCtx) {
			throw new Error('2D Canvas context unavailable');
		}
		const imgData = new ImageData(new Uint8ClampedArray(rgba), srcW, srcH);
		srcCtx.putImageData(imgData, 0, 0);
		dstCtx.imageSmoothingEnabled = true;
		dstCtx.imageSmoothingQuality = 'high';
		dstCtx.drawImage(srcCanvas as CanvasImageSource, 0, 0, dstW, dstH);
		return dstCtx.getImageData(0, 0, dstW, dstH).data;
	} finally {
		srcCanvas.width = 0;
		srcCanvas.height = 0;
		dstCanvas.width = 0;
		dstCanvas.height = 0;
	}
}

function configureOrtEnv(ort: OrtModule, wasmBasePath?: string, singleThreadSafe = false): void {
	ort.env.wasm.wasmPaths = resolveOrtWasmPaths(wasmBasePath);
	ort.env.wasm.proxy = false;
	// Suppress benign `[W:onnxruntime:]` constant-folding warnings on CPU fallback.
	ort.env.logLevel = 'error';
	const isolated = typeof self !== 'undefined' && self.crossOriginIsolated;
	const hw = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 1;
	ort.env.wasm.numThreads = !singleThreadSafe && isolated ? Math.min(Math.max(1, hw), 4) : 1;
}

function formatOrtError(err: unknown, modelLabel: string, provider: ModelExecutionProvider): Error {
	const raw = err instanceof Error ? err.message : String(err);
	if (/^\d{5,}$/.test(raw.trim())) {
		return new Error(
			`${modelLabel} hit a WASM runtime error on ${provider === 'webgpu' ? 'WebGPU' : 'CPU WASM'} (likely FP16 memory/kernel limit in this browser). Try Portrait AI (6.3 MiB) or Fast AI (4.4 MiB), or enable WebGPU in Chrome/Edge.`,
		);
	}
	return err instanceof Error ? err : new Error(raw);
}

async function loadOrtBackend(provider: ModelExecutionProvider): Promise<OrtModule> {
	const mod =
		provider === 'webgpu'
			? await import('onnxruntime-web/webgpu')
			: await import('onnxruntime-web/wasm');
	return mod as unknown as OrtModule;
}

export async function releaseOrtSessions(): Promise<void> {
	if (!activeSession) return;
	const toRelease = activeSession.session;
	activeSession = null;
	try {
		await toRelease.release();
	} catch {
		// Session may already be released after device loss.
	}
}

function applyPreferredWebGpuAdapter(ort: OrtModule, adapter: WebGpuAdapterLike | null): void {
	if (
		!adapter ||
		typeof adapter.limits !== 'object' ||
		adapter.limits === null ||
		typeof adapter.features !== 'object' ||
		adapter.features === null ||
		typeof adapter.requestDevice !== 'function'
	) {
		return;
	}
	// ORT locks `env.webgpu.adapter` non-writable after the first successful WebGPU init.
	const desc = Object.getOwnPropertyDescriptor(ort.env.webgpu, 'adapter');
	if (desc && desc.writable === false) return;
	(ort.env.webgpu as unknown as { adapter: WebGpuAdapterLike }).adapter = adapter;
}

async function getOrCreateSession(
	model: ModelType,
	modelBytes: ArrayBuffer,
	provider: ModelExecutionProvider,
	wasmBasePath?: string,
): Promise<ActiveSession> {
	const key = `${model}:${provider}:${modelBytes.byteLength}`;
	if (activeSession && activeSession.key === key) {
		return activeSession;
	}

	await releaseOrtSessions();
	const ort = await loadOrtBackend(provider);
	const spec = getModelSpec(model);
	const isHeavyFp16OnCpu = provider === 'wasm' && spec.webGpuRecommended;
	configureOrtEnv(ort, wasmBasePath, isHeavyFp16OnCpu);
	if (provider === 'webgpu') {
		const probe = await probeWebGpuAdapter();
		applyPreferredWebGpuAdapter(ort, probe.adapter);
	}

	// Copy view avoids detaching caller's cached ArrayBuffer.
	const bytes = new Uint8Array(modelBytes);
	const session = await ort.InferenceSession.create(bytes, {
		executionProviders: [provider],
		// Avoid aggressive constant-folding of FP16 WebGPU graphs on CPU WASM.
		graphOptimizationLevel: isHeavyFp16OnCpu ? 'basic' : 'all',
		logSeverityLevel: 3,
	});

	activeSession = { key, provider, ort, session };
	return activeSession;
}

function extractNumericOutput(tensor: OrtTypes.Tensor): ArrayLike<number> {
	const data = tensor.data;
	if (tensor.type === 'float16' && data instanceof Uint16Array) {
		const converted = new Float32Array(data.length);
		for (let i = 0; i < data.length; i++) {
			converted[i] = float16BitsToNumber(data[i] ?? 0);
		}
		return converted;
	}
	if (
		data instanceof Float32Array ||
		data instanceof Float64Array ||
		data instanceof Uint8Array
	) {
		return data;
	}
	throw new Error(`Unsupported ONNX output tensor type: ${tensor.type}`);
}

export async function runOrtBackgroundRemoval(
	input: RgbaBuffer,
	options: OrtInferenceOptions,
): Promise<OrtInferenceResult> {
	const startedAt = Date.now();
	const { model, modelBytes, device, signal, onStatus, wasmBasePath } = options;
	const spec = getModelSpec(model);

	checkAborted(signal);

	const maxSide = options.maxWorkingSide ?? getDefaultWorkingSide();
	const working = computeWorkingDimensions(input.width, input.height, maxSide);
	const workingRgba = working.scaled
		? new Uint8Array(
				resizeRgbaWithCanvas(
					input.data,
					input.width,
					input.height,
					working.width,
					working.height,
				),
			)
		: input.data;

	const inputDims = computeModelInputDims(spec, working.width, working.height);
	const resized = resizeRgbaWithCanvas(
		workingRgba,
		working.width,
		working.height,
		inputDims.width,
		inputDims.height,
	);
	const nchw = rgbaToNchwFloat32(resized, inputDims.width, inputDims.height, spec.normalization);

	const wantWebGpu = device === 'gpu' && (options.webGpuAvailable ?? false);
	const providers: ModelExecutionProvider[] = wantWebGpu ? ['webgpu', 'wasm'] : ['wasm'];

	let lastError: unknown = null;
	let webGpuFallbackReason: string | undefined;
	for (const provider of providers) {
		checkAborted(signal);
		let inputTensor: OrtTypes.Tensor | null = null;
		let outputs: Record<string, OrtTypes.Tensor> | null = null;

		try {
			onStatus?.(
				provider === 'webgpu'
					? `Running ${spec.label} on WebGPU...`
					: `Running ${spec.label} on WASM CPU...`,
			);
			const active = await getOrCreateSession(model, modelBytes, provider, wasmBasePath);
			checkAborted(signal);

			const inputName = active.session.inputNames[0];
			const outputName = active.session.outputNames[0];
			if (!inputName || !outputName) {
				throw new Error(`Model ${model} is missing input or output tensor names`);
			}

			inputTensor = new active.ort.Tensor('float32', nchw, [
				1,
				3,
				inputDims.height,
				inputDims.width,
			]);
			outputs = await active.session.run({ [inputName]: inputTensor });
			checkAborted(signal);

			const outTensor = outputs[outputName];
			if (!outTensor) {
				throw new Error(
					`Model ${model} did not return expected output tensor "${outputName}"`,
				);
			}

			const dims = outTensor.dims;
			const outH = Number(dims[dims.length - 2] ?? inputDims.height);
			const outW = Number(dims[dims.length - 1] ?? inputDims.width);
			const rawScores = extractNumericOutput(outTensor);
			const maskFloats = normalizeOutputMask(rawScores, spec.postProcess);
			const alphaMask = bilinearUpsampleMask(
				maskFloats,
				outW,
				outH,
				working.width,
				working.height,
			);
			const rgba = applyAlphaMaskToRgba(workingRgba, alphaMask);

			return {
				rgba,
				width: working.width,
				height: working.height,
				executionProvider: provider,
				inputWidth: inputDims.width,
				inputHeight: inputDims.height,
				elapsedMs: Date.now() - startedAt,
				...(webGpuFallbackReason ? { webGpuFallbackReason } : {}),
			};
		} catch (err) {
			if (signal?.aborted) throw err;
			await releaseOrtSessions();
			lastError = formatOrtError(err, spec.label, provider);
			if (provider === 'webgpu') {
				const detail = err instanceof Error ? err.message : String(err);
				webGpuFallbackReason = detail;
				console.warn(
					`[ort-inference] WebGPU failed for ${model}, falling back to CPU WASM:`,
					err,
				);
				recordDiagnostic(
					'warn',
					'ort-inference',
					'WebGPU failed; falling back to WASM CPU',
					{
						model,
						error: detail,
						hasShaderF16: cachedWebGpuProbe?.hasShaderF16 ?? null,
					},
				);
				onStatus?.('WebGPU failed — falling back to WASM CPU...');
			}
		} finally {
			inputTensor?.dispose();
			if (outputs) {
				for (const tensor of Object.values(outputs)) {
					tensor?.dispose();
				}
			}
		}
	}

	throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
