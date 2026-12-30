import {
	type ClassicBgParams,
	type MagicWandParams,
	type PostProcessingConfig,
	type PostProcessMessage,
	type PostProcessResult,
	type PostProcessV2Config,
	type SoftAlphaBgParams,
	DEFAULT_POST_PROCESSING_CONFIG,
	DEFAULT_POST_PROCESS_V2_CONFIG,
} from './types';
import { parseBackdropAnalysis } from '@/features/bg-remover/lib/bgRemoverUtils';
import type { BackdropAnalysis } from '@/features/bg-remover/types';
import { workerTimeout } from '@/lib/imageUtils';

export type {
	ClassicBgParams,
	MagicWandParams,
	PostProcessingConfig,
	PostProcessV2Config,
	SoftAlphaBgParams,
} from './types';
export { DEFAULT_POST_PROCESSING_CONFIG, DEFAULT_POST_PROCESS_V2_CONFIG } from './types';

export interface RgbaImageData {
	data: Uint8Array;
	width: number;
	height: number;
}

let worker: Worker | null = null;
let initPromise: Promise<boolean> | null = null;
let nextRequestId = 0;

function getBasePath(): string {
	return process.env.NEXT_PUBLIC_BASE_PATH || '';
}

function copyToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
	return bytes.slice().buffer;
}

/**
 * Initialize the post-processing Web Worker and WASM module.
 */
export async function initPostProcessing(): Promise<boolean> {
	if (worker) return true;
	if (initPromise) return initPromise;

	initPromise = new Promise<boolean>((resolve) => {
		try {
			worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });

			const basePath = getBasePath();
			const origin = typeof window !== 'undefined' ? window.location.origin : '';
			const wasmJsUrl = `${origin}${basePath}/wasm/post-refinement/post_refinement.js`;
			const wasmBgUrl = `${origin}${basePath}/wasm/post-refinement/post_refinement_bg.wasm`;

			worker.onmessage = (e: MessageEvent<PostProcessResult>) => {
				if (e.data.type === 'ready') {
					worker!.onmessage = null;
					resolve(true);
				} else {
					console.warn(
						'[post-refinement] Init failed:',
						e.data.type === 'error' ? e.data.message : e.data.type,
					);
					worker?.terminate();
					worker = null;
					initPromise = null;
					resolve(false);
				}
			};

			worker.onerror = () => {
				worker?.terminate();
				worker = null;
				initPromise = null;
				resolve(false);
			};

			const initMsg: PostProcessMessage = { type: 'init', wasmJsUrl, wasmBgUrl };
			worker.postMessage(initMsg);
		} catch {
			initPromise = null;
			resolve(false);
		}
	});

	return initPromise;
}

async function sendWorkerCall<T>(
	buildMessage: (requestId: number) => {
		message: PostProcessMessage;
		transfer: ArrayBuffer[];
	},
	dims: { width: number; height: number },
	fallback: T,
	label: string,
	extract: (data: PostProcessResult) => T | undefined,
): Promise<T> {
	const ready = await initPostProcessing();
	if (!ready || !worker) {
		console.warn(`[post-refinement] WASM unavailable, skipping ${label}`);
		return fallback;
	}

	const requestId = ++nextRequestId;
	const activeWorker = worker;

	return new Promise((resolve) => {
		let settled = false;
		const settle = (value: T) => {
			if (settled) return;
			settled = true;
			clearTimeout(timeoutId);
			activeWorker.removeEventListener('message', onMessage);
			resolve(value);
		};

		const timeoutId = setTimeout(() => {
			console.warn(`[post-refinement] ${label} timed out`);
			settle(fallback);
		}, workerTimeout(dims));

		const onMessage = (e: MessageEvent<PostProcessResult>) => {
			if (e.data.type === 'ready') return;
			if (e.data.requestId !== undefined && e.data.requestId !== requestId) return;

			if (e.data.type === 'error') {
				console.warn(`[post-refinement] ${label} failed:`, e.data.message);
				settle(fallback);
				return;
			}
			const parsed = extract(e.data);
			if (parsed !== undefined) settle(parsed);
		};

		activeWorker.addEventListener('message', onMessage);
		const { message, transfer } = buildMessage(requestId);
		activeWorker.postMessage(message, transfer);
	});
}

async function sendWorkerRequest(
	buildMessage: (requestId: number) => {
		message: PostProcessMessage;
		transfer: ArrayBuffer[];
	},
	dims: { width: number; height: number },
	fallback: RgbaImageData,
	label: string,
): Promise<RgbaImageData> {
	return sendWorkerCall(buildMessage, dims, fallback, label, (data) =>
		data.type === 'result'
			? { data: new Uint8Array(data.rgba), width: data.width, height: data.height }
			: undefined,
	);
}

/** Legacy v1 post-processing export preserved for compatibility. */
export async function postProcess(
	maskData: RgbaImageData,
	originalData: RgbaImageData,
	config?: Partial<PostProcessingConfig>,
): Promise<RgbaImageData> {
	const fullConfig = { ...DEFAULT_POST_PROCESSING_CONFIG, ...config };
	if (!fullConfig.enabled) return maskData;
	if (maskData.width !== originalData.width || maskData.height !== originalData.height) {
		console.warn('[post-refinement] Dimension mismatch, skipping');
		return maskData;
	}

	return sendWorkerRequest(
		(requestId) => {
			const maskRgba = copyToArrayBuffer(maskData.data);
			const originalRgba = copyToArrayBuffer(originalData.data);
			return {
				message: {
					type: 'process',
					requestId,
					maskRgba,
					originalRgba,
					width: maskData.width,
					height: maskData.height,
					config: fullConfig,
				},
				transfer: [maskRgba, originalRgba],
			};
		},
		maskData,
		maskData,
		'post_process',
	);
}

/**
 * Non-destructive physics refinement pipeline (`post_process_v3`).
 * `lockMask` uses tri-state values matching WASM: `0 = auto`, `1 = lock_bg`, `2 = lock_fg`.
 * Set `config.preserveRgb = true` for `classic` / `soft-alpha` masks so unmixed/despilled RGB is preserved.
 */
export async function postProcessV2(
	maskData: RgbaImageData,
	originalData: RgbaImageData,
	lockMask: Uint8Array | null,
	config?: Partial<PostProcessV2Config>,
): Promise<RgbaImageData> {
	const fullConfig = { ...DEFAULT_POST_PROCESS_V2_CONFIG, ...config };
	if (!fullConfig.enabled) return maskData;
	if (maskData.width !== originalData.width || maskData.height !== originalData.height) {
		console.warn('[post-refinement] Dimension mismatch, skipping post_process_v2');
		return maskData;
	}

	return sendWorkerRequest(
		(requestId) => {
			const maskRgba = copyToArrayBuffer(maskData.data);
			const originalRgba = copyToArrayBuffer(originalData.data);
			const lockBuf = lockMask ? copyToArrayBuffer(lockMask) : new ArrayBuffer(0);
			return {
				message: {
					type: 'process_v2',
					requestId,
					maskRgba,
					originalRgba,
					lockMask: lockBuf,
					width: maskData.width,
					height: maskData.height,
					config: fullConfig,
				},
				transfer: [maskRgba, originalRgba, lockBuf],
			};
		},
		maskData,
		maskData,
		'post_process_v2',
	);
}

/** Runs Germer et al. (2020) foreground color decontamination preserving alpha unchanged. */
export async function decontaminateForeground(
	rgba: RgbaImageData,
	strength: number,
): Promise<RgbaImageData> {
	return sendWorkerRequest(
		(requestId) => {
			const buf = copyToArrayBuffer(rgba.data);
			return {
				message: {
					type: 'decontaminate',
					requestId,
					rgba: buf,
					width: rgba.width,
					height: rgba.height,
					strength,
				},
				transfer: [buf],
			};
		},
		rgba,
		rgba,
		'decontaminate_foreground',
	);
}

/** Tier-0 Instant Classic (0 MB download) background removal in Rust/WASM. */
export async function classicRemoveBg(
	rgba: RgbaImageData,
	params: ClassicBgParams,
): Promise<RgbaImageData> {
	return sendWorkerRequest(
		(requestId) => {
			const buf = copyToArrayBuffer(rgba.data);
			return {
				message: {
					type: 'classic',
					requestId,
					rgba: buf,
					width: rgba.width,
					height: rgba.height,
					params,
				},
				transfer: [buf],
			};
		},
		rgba,
		rgba,
		'classic_remove_bg',
	);
}

/** Interactive LAB delta-E magic-wand cutout seeded at `(seedX, seedY)`. */
export async function magicWandCutout(
	rgba: RgbaImageData,
	params: MagicWandParams,
): Promise<RgbaImageData> {
	return sendWorkerRequest(
		(requestId) => {
			const buf = copyToArrayBuffer(rgba.data);
			return {
				message: {
					type: 'wand',
					requestId,
					rgba: buf,
					width: rgba.width,
					height: rgba.height,
					params,
				},
				transfer: [buf],
			};
		},
		rgba,
		rgba,
		'magic_wand_cutout',
	);
}

/** Linear-RGB GEGL Color-to-Alpha v2 background removal (0 MB download) in Rust/WASM. */
export async function softAlphaRemoveBg(
	rgba: RgbaImageData,
	params: SoftAlphaBgParams,
): Promise<RgbaImageData> {
	return sendWorkerRequest(
		(requestId) => {
			const buf = copyToArrayBuffer(rgba.data);
			return {
				message: {
					type: 'soft_alpha',
					requestId,
					rgba: buf,
					width: rgba.width,
					height: rgba.height,
					params,
				},
				transfer: [buf],
			};
		},
		rgba,
		rgba,
		'soft_alpha_remove_bg',
	);
}

const FALLBACK_BACKDROP_ANALYSIS: BackdropAnalysis = {
	mode: 2,
	whiteFraction: 0,
	borderMad: 0,
	bgColor: [0, 0, 0],
};

/** Fast 0-MB backdrop analysis (~3 ms) choosing Soft Alpha (0), Instant Classic (1), or AI (2). */
export async function analyzeBackdrop(rgba: RgbaImageData): Promise<BackdropAnalysis> {
	return sendWorkerCall(
		(requestId) => {
			const buf = copyToArrayBuffer(rgba.data);
			return {
				message: {
					type: 'analyze_backdrop',
					requestId,
					rgba: buf,
					width: rgba.width,
					height: rgba.height,
				},
				transfer: [buf],
			};
		},
		rgba,
		FALLBACK_BACKDROP_ANALYSIS,
		'analyze_backdrop',
		(data) =>
			data.type === 'analysis'
				? parseBackdropAnalysis(new Float32Array(data.stats))
				: undefined,
	);
}

/** Terminate the post-processing worker. */
export function terminatePostProcessing(): void {
	worker?.terminate();
	worker = null;
	initPromise = null;
}
