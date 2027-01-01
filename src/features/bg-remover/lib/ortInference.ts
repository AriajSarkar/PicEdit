// ═══════════════════════════════════════════════════════════════════
// PicEdit — Direct MIT `onnxruntime-web` Inference Engine
//
// Zero React, zero AGPL deps, lazy dynamic imports only.
// Designed to run inside `inferenceWorker.ts` (`proxy = false`),
// honoring per-model execution providers, strict WebGPU fail-closed
// behavior for heavy FP16 graphs, mask validation, and clean disposal.
// ═══════════════════════════════════════════════════════════════════

import type * as OrtTypes from 'onnxruntime-web';
import {
	recordDiagnostic,
	type DiagnosticLevel,
	type DiagnosticMetaValue,
} from '@/lib/diagnostics';
import type { DeviceType, ModelType, RgbaBuffer } from '../types';
import {
	computeModelInputDims,
	getModelCacheKey,
	getModelSpec,
	isMobileModelTarget,
	type ModelExecutionProvider,
	type ModelRegistryEntry,
} from './modelRegistry';
import {
	applyAlphaMaskToRgba,
	bilinearUpsampleMask,
	computeWorkingDimensions,
	float16BitsToNumber,
	MAX_WORKING_SIDE_DESKTOP,
	MAX_WORKING_SIDE_MOBILE,
	normalizeOutputMask,
	rgbaToNchwFloat32,
	validateMaskStats,
} from './ortTensor';

export const ORT_VERSION = '1.31.1';
export const ORT_CDN_WASM_PATHS = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;

export type DiagnosticEmitter = (
	level: DiagnosticLevel,
	scope: string,
	msg: string,
	meta?: Record<string, DiagnosticMetaValue>,
) => void;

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
	/** Emitted immediately before creating/reusing an execution-provider session. */
	onProvider?: (provider: ModelExecutionProvider) => void;
	/** Optional sink for forwarding diagnostics from a Web Worker to the main thread. */
	onDiagnostic?: DiagnosticEmitter;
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

export interface WebGpuDeviceLike {
	features?: { has?: (feature: string) => boolean };
	lost?: Promise<{ reason?: string; message?: string }>;
	destroy?: () => void;
	addEventListener?: (
		type: string,
		listener: (event: { error?: { message?: string } }) => void,
	) => void;
}

export interface WebGpuAdapterLike {
	features?: { has?: (feature: string) => boolean };
	info?: { isFallbackAdapter?: boolean };
	isFallbackAdapter?: boolean;
	limits?: Record<string, unknown>;
	requestDevice?: (descriptor?: {
		requiredFeatures?: string[];
		requiredLimits?: Record<string, number>;
	}) => Promise<WebGpuDeviceLike>;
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

export class WebGpuRuntimeError extends Error {
	readonly code: string;
	readonly detail: string;

	constructor(code: string, message: string, detail = message) {
		super(message);
		this.name = 'WebGpuRuntimeError';
		this.code = code;
		this.detail = detail;
	}
}

type OrtModule = typeof OrtTypes;

interface ActiveSession {
	key: string;
	provider: ModelExecutionProvider;
	ort: OrtModule;
	session: OrtTypes.InferenceSession;
}

interface Canvas2DLike {
	imageSmoothingEnabled: boolean;
	imageSmoothingQuality: ImageSmoothingQuality;
	putImageData(data: ImageData, dx: number, dy: number): void;
	drawImage(image: unknown, dx: number, dy: number, dw: number, dh: number): void;
	getImageData(sx: number, sy: number, sw: number, sh: number): ImageData;
}

interface CanvasLike {
	width: number;
	height: number;
	getContext(contextId: '2d'): Canvas2DLike | null;
}

const CORRUPT_MODEL_RE =
	/protobuf|parsing model|failed to load model|invalid model|model is invalid|wire type|unexpected end|invalid graph|bad magic|unsupported opset|deserializ/i;
const DEVICE_LOST_RE = /device[\s_-]*(is[\s_-]*)?lost|lost[\s_-]*device|gpu.*lost/i;
const OOM_RE = /out[\s_-]*of[\s_-]*memory|gpuoutofmemory|\boom\b|allocation failed|buffer size/i;
const VALIDATION_RE =
	/invalid computepipeline|gpuvalidationerror|validation error|invalid bindgroup|invalid commandbuffer|createcomputepipeline|\bshader\b|\bwgsl\b|storagebuffer|maxstoragebuffers/i;
const NUMERIC_WASM_CODE_RE = /^\d{5,}$/;
const RAW_NAN_RATIO_LIMIT = 0.005;

const WEBGPU_REQUIRED_LIMIT_KEYS = [
	'maxStorageBuffersPerShaderStage',
	'maxBindGroups',
	'maxBufferSize',
	'maxStorageBufferBindingSize',
	'maxComputeWorkgroupStorageSize',
	'maxComputeWorkgroupsPerDimension',
	'maxComputeInvocationsPerWorkgroup',
	'maxComputeWorkgroupSizeX',
	'maxComputeWorkgroupSizeY',
	'maxComputeWorkgroupSizeZ',
] as const;

let activeSession: ActiveSession | null = null;
let cachedWebGpuProbe: WebGpuProbeResult | null = null;
let cachedWebGpuDevice: WebGpuDeviceLike | null = null;
let cachedWebGpuAdapterRef: WebGpuAdapterLike | null = null;
let lastUncapturedWebGpuError: string | null = null;
let deviceGeneration = 0;
const observedDevices = new WeakSet<object>();

/**
 * Resolves `ort.env.wasm.wasmPaths` for both root `/` (Vercel/dev) and
 * subpath `/PicEdit/` (GitHub Pages) deployments. Defaults to version-pinned jsDelivr CDN
 * so ORT `.wasm` binaries never enter git or `public/wasm/`.
 */
export function resolveOrtWasmPaths(
	customBase?: string,
	basePath = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
		?.env?.NEXT_PUBLIC_BASE_PATH || '',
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

/**
 * Computes execution provider order for a model spec.
 * - WebGPU-recommended models (`birefnet_lite`) run `['webgpu']` only (never silently fall back to CPU WASM).
 * - Lightweight models (`u2netp`, `modnet`) run `['wasm']` directly when GPU is off/unavailable
 *   to avoid loading the 27.4 MiB Asyncify WebGPU runtime, and allow `['webgpu', 'wasm']` otherwise.
 */
export function resolveExecutionProviders(
	spec: Pick<ModelRegistryEntry, 'executionProviders' | 'webGpuRecommended'>,
	device: DeviceType,
	webGpuAvailable: boolean,
): ModelExecutionProvider[] {
	const canUseWebGpu =
		device === 'gpu' && webGpuAvailable && spec.executionProviders.includes('webgpu');
	if (spec.webGpuRecommended) {
		return canUseWebGpu ? ['webgpu'] : [];
	}
	return canUseWebGpu ? ['webgpu', 'wasm'] : ['wasm'];
}

export function isCorruptModelError(err: unknown): boolean {
	if (err instanceof WebGpuRuntimeError) return false;
	const raw = err instanceof Error ? err.message : String(err);
	return CORRUPT_MODEL_RE.test(raw);
}

export function formatOrtError(
	err: unknown,
	modelLabel: string,
	provider: ModelExecutionProvider,
): Error {
	if (err instanceof WebGpuRuntimeError) return err;
	const raw = (err instanceof Error ? err.message : String(err)).trim();
	const epLabel = provider === 'webgpu' ? 'WebGPU' : 'CPU WASM';

	if (isCorruptModelError(err)) {
		return new Error(`${modelLabel} appears corrupted or unreadable (${raw})`);
	}

	if (NUMERIC_WASM_CODE_RE.test(raw)) {
		return new Error(
			`${modelLabel} hit a WASM runtime error on ${epLabel} (code: ${raw}). Try Portrait AI (6.3 MiB) or Fast AI (4.4 MiB), or enable WebGPU in Chrome/Edge.`,
		);
	}

	if (provider === 'webgpu') {
		if (DEVICE_LOST_RE.test(raw)) {
			return new WebGpuRuntimeError(
				'device-lost',
				`${modelLabel} lost the WebGPU device (${raw}). Retry or switch to Portrait AI / Fast AI.`,
				raw,
			);
		}
		if (OOM_RE.test(raw)) {
			return new WebGpuRuntimeError(
				'oom',
				`${modelLabel} ran out of WebGPU memory (${raw}). Try Portrait AI (6.3 MiB) or Fast AI (4.4 MiB).`,
				raw,
			);
		}
		if (VALIDATION_RE.test(raw)) {
			return new WebGpuRuntimeError(
				'validation',
				`${modelLabel} hit a WebGPU shader/pipeline validation error (${raw}).`,
				raw,
			);
		}
		return new WebGpuRuntimeError('webgpu-runtime', `${modelLabel} WebGPU error: ${raw}`, raw);
	}

	return err instanceof Error ? err : new Error(raw);
}

function getDefaultWorkingSide(): number {
	return isMobileModelTarget() ? MAX_WORKING_SIDE_MOBILE : MAX_WORKING_SIDE_DESKTOP;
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
	const gpu = (navigator as { gpu?: WebGpuApiLike }).gpu;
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

	const makeCanvas = (w: number, h: number): CanvasLike => {
		if (typeof OffscreenCanvas !== 'undefined') {
			return new OffscreenCanvas(w, h) as unknown as CanvasLike;
		}
		const doc = (globalThis as { document?: { createElement(tag: string): CanvasLike } })
			.document;
		if (doc) {
			const c = doc.createElement('canvas');
			c.width = w;
			c.height = h;
			return c;
		}
		throw new Error('No Canvas API available to resize image for inference');
	};

	const srcCanvas = makeCanvas(srcW, srcH);
	const dstCanvas = makeCanvas(dstW, dstH);
	try {
		const srcCtx = srcCanvas.getContext('2d');
		const dstCtx = dstCanvas.getContext('2d');
		if (!srcCtx || !dstCtx) {
			throw new Error('2D Canvas context unavailable');
		}
		const imgData = new ImageData(new Uint8ClampedArray(rgba), srcW, srcH);
		srcCtx.putImageData(imgData, 0, 0);
		dstCtx.imageSmoothingEnabled = true;
		dstCtx.imageSmoothingQuality = 'high';
		dstCtx.drawImage(srcCanvas, 0, 0, dstW, dstH);
		return dstCtx.getImageData(0, 0, dstW, dstH).data;
	} finally {
		srcCanvas.width = 0;
		srcCanvas.height = 0;
		dstCanvas.width = 0;
		dstCanvas.height = 0;
	}
}

function configureOrtEnv(
	ort: OrtModule,
	provider: ModelExecutionProvider,
	wasmBasePath?: string,
): void {
	ort.env.wasm.wasmPaths = resolveOrtWasmPaths(wasmBasePath);
	// Always keep false; callers run this engine inside `inferenceWorker.ts`.
	ort.env.wasm.proxy = false;
	ort.env.logLevel = 'error';
	const isolated = typeof self !== 'undefined' && self.crossOriginIsolated;
	const hw = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 1;
	// Keep WebGPU single-threaded in the worker to avoid spawning nested Asyncify pthread workers.
	ort.env.wasm.numThreads = provider === 'wasm' && isolated ? Math.min(Math.max(1, hw), 4) : 1;
}

async function loadOrtBackend(provider: ModelExecutionProvider): Promise<OrtModule> {
	const mod =
		provider === 'webgpu'
			? await import('onnxruntime-web/webgpu')
			: await import('onnxruntime-web/wasm');
	return mod as unknown as OrtModule;
}

export async function releaseOrtSessions(resetProbe = false): Promise<void> {
	const deviceToDestroy = resetProbe ? cachedWebGpuDevice : null;
	if (resetProbe) {
		cachedWebGpuProbe = null;
		cachedWebGpuDevice = null;
		cachedWebGpuAdapterRef = null;
		lastUncapturedWebGpuError = null;
		deviceGeneration++;
	}
	if (activeSession) {
		const toRelease = activeSession.session;
		activeSession = null;
		try {
			await toRelease.release();
		} catch {
			// Session may already be released after device loss.
		}
	}
	if (deviceToDestroy?.destroy) {
		try {
			deviceToDestroy.destroy();
		} catch {
			// Ignore already-destroyed or mock devices.
		}
	}
}

function buildRequiredWebGpuLimits(
	limits: Record<string, unknown> | undefined,
): Record<string, number> {
	const required: Record<string, number> = {};
	if (!limits) return required;
	for (const key of WEBGPU_REQUIRED_LIMIT_KEYS) {
		const value = limits[key];
		if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
			required[key] = value;
		}
	}
	return required;
}

function attachDeviceListeners(
	device: WebGpuDeviceLike,
	emitDiagnostic: DiagnosticEmitter,
	model: ModelType,
): void {
	if (observedDevices.has(device)) return;
	observedDevices.add(device);
	device.addEventListener?.('uncapturederror', (event) => {
		const msg = event?.error?.message?.trim();
		if (msg) lastUncapturedWebGpuError = msg;
	});
	const lost = device.lost;
	if (!lost || typeof lost.then !== 'function') return;
	void lost.then((info) => {
		if (info?.reason === 'destroyed') return;
		emitDiagnostic('warn', 'ort-inference', 'WebGPU device lost; resetting cached probe', {
			model,
			reason: info?.reason ?? 'unknown',
			detail: info?.message ?? '',
		});
		void releaseOrtSessions(true);
	});
}

async function getOrCreateWebGpuDevice(
	probe: WebGpuProbeResult,
	requireShaderF16: boolean,
	emitDiagnostic: DiagnosticEmitter,
	model: ModelType,
): Promise<WebGpuDeviceLike | null> {
	const adapter = probe.adapter;
	if (!adapter || typeof adapter.requestDevice !== 'function') {
		return null;
	}
	if (requireShaderF16 && !probe.hasShaderF16) {
		throw new WebGpuRuntimeError(
			'no-shader-f16',
			'Ultra AI requires WebGPU shader-f16 support, which no GPU adapter in this browser exposes. Try Portrait AI (6.3 MiB) or Fast AI (4.4 MiB).',
		);
	}
	if (cachedWebGpuDevice && cachedWebGpuAdapterRef === adapter) {
		return cachedWebGpuDevice;
	}

	const requiredLimits = buildRequiredWebGpuLimits(adapter.limits);
	const baseFeatures = probe.hasShaderF16 ? ['shader-f16'] : [];
	// Skip `subgroups` on mobile GPUs (Android Xclipse/Adreno/Mali drivers hit shader faults).
	const withSubgroups =
		!isMobileModelTarget() && adapter.features?.has?.('subgroups')
			? [...baseFeatures, 'subgroups']
			: baseFeatures;

	const attempts: Array<{
		requiredFeatures?: string[];
		requiredLimits?: Record<string, number>;
	}> = [
		{ requiredFeatures: withSubgroups, requiredLimits },
		{ requiredFeatures: baseFeatures, requiredLimits },
		{ requiredFeatures: baseFeatures },
	];

	let lastErr: unknown = null;
	for (const descriptor of attempts) {
		try {
			const device = await adapter.requestDevice(descriptor);
			if (requireShaderF16 && !device.features?.has?.('shader-f16')) {
				throw new WebGpuRuntimeError(
					'no-shader-f16',
					'Selected WebGPU device did not grant shader-f16. Try Portrait AI (6.3 MiB) or Fast AI (4.4 MiB).',
				);
			}
			cachedWebGpuDevice = device;
			cachedWebGpuAdapterRef = adapter;
			lastUncapturedWebGpuError = null;
			attachDeviceListeners(device, emitDiagnostic, model);
			return device;
		} catch (err) {
			if (err instanceof WebGpuRuntimeError) throw err;
			lastErr = err;
		}
	}

	emitDiagnostic('warn', 'ort-inference', 'Failed to request custom WebGPU device', {
		model,
		error: lastErr instanceof Error ? lastErr.message : String(lastErr),
	});
	return null;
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
	const desc = Object.getOwnPropertyDescriptor(ort.env.webgpu, 'adapter');
	if (desc && desc.writable === false) return;
	(ort.env.webgpu as unknown as { adapter: WebGpuAdapterLike }).adapter = adapter;
}

async function getOrCreateSession(
	model: ModelType,
	modelBytes: ArrayBuffer,
	provider: ModelExecutionProvider,
	emitDiagnostic: DiagnosticEmitter,
	wasmBasePath?: string,
): Promise<ActiveSession> {
	const key = `${getModelCacheKey(model)}:${provider}:g${deviceGeneration}`;
	if (activeSession && activeSession.key === key) {
		return activeSession;
	}

	const spec = getModelSpec(model);
	const switchingHeavyWebGpu =
		Boolean(activeSession) &&
		activeSession?.provider === 'webgpu' &&
		provider === 'webgpu' &&
		spec.webGpuRecommended;
	await releaseOrtSessions(switchingHeavyWebGpu);
	const ort = await loadOrtBackend(provider);
	configureOrtEnv(ort, provider, wasmBasePath);
	let executionProviders: OrtTypes.InferenceSession.SessionOptions['executionProviders'] = [
		provider,
	];
	if (provider === 'webgpu') {
		const probe = await probeWebGpuAdapter();
		applyPreferredWebGpuAdapter(ort, probe.adapter);
		// ORT 1.31.1's native C++ WebGPU EP ignores `env.webgpu.adapter`, so pass the
		// device created from our shader-f16-preferred adapter directly via EP options.
		const customDevice = await getOrCreateWebGpuDevice(
			probe,
			spec.webGpuRecommended,
			emitDiagnostic,
			model,
		);
		lastUncapturedWebGpuError = null;
		executionProviders = [
			{
				name: 'webgpu',
				// Release intermediate GPU buffers at end of each run on mobile and heavy BEN2 graphs
				// so Conv2dMM arenas never exceed VRAM (safe for Queue.Submit; `'disabled'` destroys live buffers in ORT 1.31.1).
				storageBufferCacheMode:
					isMobileModelTarget() || model === 'ben2' ? 'lazyRelease' : 'simple',
				...(customDevice
					? {
							device: customDevice as unknown as NonNullable<
								OrtTypes.InferenceSession.WebGpuExecutionProviderOption['device']
							>,
						}
					: {}),
			},
		];
	}

	const bytes = new Uint8Array(modelBytes);
	const session = await ort.InferenceSession.create(bytes, {
		executionProviders,
		graphOptimizationLevel: 'all',
		logSeverityLevel: 3,
	});
	if (provider === 'webgpu') {
		const maybeDevice = (ort.env.webgpu as unknown as { device?: WebGpuDeviceLike }).device;
		if (maybeDevice && typeof maybeDevice === 'object') {
			attachDeviceListeners(maybeDevice, emitDiagnostic, model);
		}
	}

	activeSession = { key, provider, ort, session };
	return activeSession;
}

function extractNumericOutput(tensor: OrtTypes.Tensor): ArrayLike<number> {
	const data = tensor.data;
	if (tensor.type === 'float16') {
		if (data instanceof Uint16Array) {
			const converted = new Float32Array(data.length);
			for (let i = 0; i < data.length; i++) {
				converted[i] = float16BitsToNumber(data[i] ?? 0);
			}
			return converted;
		}
		if (
			ArrayBuffer.isView(data) &&
			(data as { constructor?: { name?: string } }).constructor?.name === 'Float16Array'
		) {
			return data as unknown as ArrayLike<number>;
		}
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

function assertValidRawAndMask(
	rawScores: ArrayLike<number>,
	maskFloats: Float32Array,
	spec: ModelRegistryEntry,
	provider: ModelExecutionProvider,
): void {
	const len = rawScores.length;
	let nanCount = 0;
	for (let i = 0; i < len; i++) {
		if (Number.isNaN(rawScores[i] ?? Number.NaN)) nanCount++;
	}
	const makeError = (message: string) =>
		provider === 'webgpu'
			? new WebGpuRuntimeError('invalid-output', message, message)
			: new Error(message);

	if (len === 0 || nanCount > Math.floor(len * RAW_NAN_RATIO_LIMIT)) {
		throw makeError(
			`${spec.label} produced invalid NaN output (${nanCount}/${len} pixels) on ${provider === 'webgpu' ? 'WebGPU' : 'CPU WASM'}.`,
		);
	}

	const check = validateMaskStats(maskFloats, spec.postProcess);
	if (!check.valid) {
		throw makeError(`${spec.label}: ${check.reason ?? 'Model produced a degenerate mask.'}`);
	}
}

export async function runOrtBackgroundRemoval(
	input: RgbaBuffer,
	options: OrtInferenceOptions,
): Promise<OrtInferenceResult> {
	const startedAt = Date.now();
	const { model, modelBytes, device, signal, onStatus, onProvider, wasmBasePath } = options;
	const emitDiagnostic: DiagnosticEmitter = options.onDiagnostic ?? recordDiagnostic;
	const spec = getModelSpec(model);

	checkAborted(signal);

	const providers = resolveExecutionProviders(spec, device, options.webGpuAvailable ?? false);
	if (providers.length === 0) {
		throw new WebGpuRuntimeError(
			'webgpu-unavailable',
			`${spec.label} requires WebGPU acceleration and will not run on CPU WASM. Switch to Portrait AI (6.3 MiB) or Fast AI (4.4 MiB), or use a WebGPU-enabled browser.`,
		);
	}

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

	let lastError: Error | null = null;
	let webGpuFallbackReason: string | undefined;
	for (const provider of providers) {
		checkAborted(signal);
		let inputTensor: OrtTypes.Tensor | null = null;
		let outputs: Record<string, OrtTypes.Tensor> | null = null;

		try {
			onProvider?.(provider);
			onStatus?.(
				provider === 'webgpu'
					? `Running ${spec.label} on WebGPU...`
					: `Running ${spec.label} on WASM CPU...`,
			);
			const active = await getOrCreateSession(
				model,
				modelBytes,
				provider,
				emitDiagnostic,
				wasmBasePath,
			);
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
			const maskFloats = normalizeOutputMask(
				rawScores,
				spec.postProcess,
				spec.alphaLevels,
				spec.alphaLogit,
			);
			assertValidRawAndMask(rawScores, maskFloats, spec, provider);

			const alphaMask = bilinearUpsampleMask(
				maskFloats,
				outW,
				outH,
				working.width,
				working.height,
			);
			const rgba = applyAlphaMaskToRgba(workingRgba, alphaMask);
			if (
				provider === 'webgpu' &&
				spec.webGpuRecommended &&
				(isMobileModelTarget() || model === 'ben2')
			) {
				// Release heavy WebGPU allocations immediately on mobile / BEN2 so tabs avoid OOM eviction.
				await releaseOrtSessions();
			}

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
			const rootErr =
				provider === 'webgpu' &&
				lastUncapturedWebGpuError &&
				OOM_RE.test(lastUncapturedWebGpuError) &&
				!(err instanceof WebGpuRuntimeError)
					? new Error(
							`${lastUncapturedWebGpuError} (${err instanceof Error ? err.message : String(err)})`,
						)
					: err;
			const formatted = formatOrtError(rootErr, spec.label, provider);
			await releaseOrtSessions(provider === 'webgpu');
			lastError = formatted;
			if (isCorruptModelError(formatted)) {
				throw formatted;
			}
			const canFallback = provider === 'webgpu' && providers.length > 1;
			if (canFallback) {
				webGpuFallbackReason = formatted.message;
				console.warn(
					`[ort-inference] WebGPU failed for ${model}, falling back to CPU WASM:`,
					err,
				);
				emitDiagnostic('warn', 'ort-inference', 'WebGPU failed; falling back to WASM CPU', {
					model,
					error: formatted.message,
					hasShaderF16: cachedWebGpuProbe?.hasShaderF16 ?? null,
				});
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

	throw lastError ?? new Error(`${spec.label} inference failed`);
}
