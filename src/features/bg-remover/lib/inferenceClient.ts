// ═══════════════════════════════════════════════════════════════════
// PicEdit — Main-Thread Client for `inferenceWorker.ts`
//
// Keeps UI frames and Cancel responsive during shader compilation /
// WASM inference, and cleanly terminates the worker on abort, crash,
// or WebGPU failure so ORT's latched backend state resets completely.
// ═══════════════════════════════════════════════════════════════════

import {
	recordDiagnostic,
	type DiagnosticLevel,
	type DiagnosticMetaValue,
} from '@/lib/diagnostics';
import type { DeviceType, ModelType, RgbaBuffer } from '../types';
import type { ModelExecutionProvider } from './modelRegistry';
import {
	detectWebGpuSupport,
	isCorruptModelError,
	WebGpuRuntimeError,
	type OrtInferenceOptions,
	type OrtInferenceResult,
} from './ortInference';

export { detectWebGpuSupport, isCorruptModelError, WebGpuRuntimeError };
export type { OrtInferenceOptions, OrtInferenceResult };

export type WorkerInferenceOptions = Omit<OrtInferenceOptions, 'onDiagnostic'>;

export interface InferenceWorkerRequest {
	type: 'run';
	requestId: number;
	rgba: ArrayBuffer;
	width: number;
	height: number;
	model: ModelType;
	modelBytes: ArrayBuffer;
	device: DeviceType;
	webGpuAvailable: boolean;
	maxWorkingSide?: number;
	wasmBasePath?: string;
}

export type InferenceWorkerMessage =
	| { type: 'status'; requestId: number; message: string }
	| { type: 'provider'; requestId: number; provider: ModelExecutionProvider }
	| {
			type: 'diagnostic';
			requestId: number;
			level: DiagnosticLevel;
			scope: string;
			msg: string;
			meta?: Record<string, DiagnosticMetaValue>;
	  }
	| {
			type: 'result';
			requestId: number;
			rgba: ArrayBuffer;
			width: number;
			height: number;
			executionProvider: ModelExecutionProvider;
			inputWidth: number;
			inputHeight: number;
			elapsedMs: number;
			webGpuFallbackReason?: string;
	  }
	| {
			type: 'error';
			requestId: number;
			name: string;
			message: string;
			code?: string;
			detail?: string;
			isWebGpuError: boolean;
	  };

interface PendingRequest {
	requestId: number;
	settleError: (err: Error) => void;
}

let worker: Worker | null = null;
let activeRequest: PendingRequest | null = null;
let nextRequestId = 0;

function createAbortError(): DOMException {
	return new DOMException('Inference aborted', 'AbortError');
}

function getOrCreateWorker(): Worker {
	if (worker) return worker;
	worker = new Worker(new URL('./inferenceWorker.ts', import.meta.url), { type: 'module' });
	return worker;
}

/**
 * Terminates the active inference worker, aborting any in-flight call and
 * clearing ORT's latched WebGPU backend state without requiring a page reload.
 */
export function terminateInferenceWorker(): void {
	const currentWorker = worker;
	const pending = activeRequest;
	worker = null;
	activeRequest = null;
	currentWorker?.terminate();
	pending?.settleError(createAbortError());
}

/**
 * Executes ONNX Runtime background removal in a dedicated Web Worker.
 * Copies `input.data` before transfer so caller buffers stay intact.
 * Transfers `options.modelBytes` for zero-copy memory safety — fetch fresh
 * bytes via `ensureModel()` before retrying after a failure.
 */
export function runInferenceInWorker(
	input: RgbaBuffer,
	options: WorkerInferenceOptions,
): Promise<OrtInferenceResult> {
	const { signal, onStatus, onProvider } = options;
	if (signal?.aborted) {
		return Promise.reject(createAbortError());
	}
	if (options.modelBytes.byteLength === 0) {
		return Promise.reject(new Error('Model payload buffer is empty or detached'));
	}

	// Only one inference runs at a time; terminate any stale in-flight call cleanly.
	if (activeRequest) {
		terminateInferenceWorker();
	}

	let currentWorker: Worker;
	try {
		currentWorker = getOrCreateWorker();
	} catch (err) {
		return Promise.reject(err instanceof Error ? err : new Error(String(err)));
	}

	const requestId = ++nextRequestId;
	const rgbaBuffer = input.data.slice().buffer;
	const modelBytes = options.modelBytes;

	return new Promise<OrtInferenceResult>((resolve, reject) => {
		let settled = false;

		const cleanup = () => {
			if (activeRequest?.requestId === requestId) {
				activeRequest = null;
			}
			currentWorker.removeEventListener('message', onMessage);
			currentWorker.removeEventListener('error', onError);
			currentWorker.removeEventListener('messageerror', onMessageError);
			signal?.removeEventListener('abort', onAbort);
		};

		const settleResolve = (value: OrtInferenceResult) => {
			if (settled) return;
			settled = true;
			cleanup();
			resolve(value);
		};

		const settleReject = (err: Error, resetWorker = false) => {
			if (settled) return;
			settled = true;
			cleanup();
			if (resetWorker && worker === currentWorker) {
				worker = null;
				currentWorker.terminate();
			}
			reject(err);
		};

		const onAbort = () => {
			settleReject(createAbortError(), true);
		};

		const onError = (event: ErrorEvent) => {
			const message = event.message || 'Inference worker crashed unexpectedly';
			recordDiagnostic('error', 'inference-worker', message);
			settleReject(new Error(message), true);
		};

		const onMessageError = () => {
			const message = 'Failed to deserialize message from inference worker';
			recordDiagnostic('error', 'inference-worker', message);
			settleReject(new Error(message), true);
		};

		const onMessage = (event: MessageEvent<InferenceWorkerMessage>) => {
			const msg = event.data;
			if (!msg || msg.requestId !== requestId) return;

			switch (msg.type) {
				case 'status':
					onStatus?.(msg.message);
					break;
				case 'provider':
					onProvider?.(msg.provider);
					break;
				case 'diagnostic':
					recordDiagnostic(msg.level, msg.scope, msg.msg, msg.meta);
					break;
				case 'result':
					settleResolve({
						rgba: new Uint8Array(msg.rgba),
						width: msg.width,
						height: msg.height,
						executionProvider: msg.executionProvider,
						inputWidth: msg.inputWidth,
						inputHeight: msg.inputHeight,
						elapsedMs: msg.elapsedMs,
						...(msg.webGpuFallbackReason
							? { webGpuFallbackReason: msg.webGpuFallbackReason }
							: {}),
					});
					break;
				case 'error': {
					if (msg.isWebGpuError) {
						const err = new WebGpuRuntimeError(
							msg.code ?? 'webgpu-runtime',
							msg.message,
							msg.detail ?? msg.message,
						);
						// Reset worker so ORT's latched WebGPU state cannot poison retries.
						settleReject(err, true);
						break;
					}
					const err = new Error(msg.message);
					err.name = msg.name || 'Error';
					settleReject(err, false);
					break;
				}
			}
		};

		activeRequest = {
			requestId,
			settleError: (err) => settleReject(err, false),
		};

		signal?.addEventListener('abort', onAbort, { once: true });
		currentWorker.addEventListener('message', onMessage);
		currentWorker.addEventListener('error', onError);
		currentWorker.addEventListener('messageerror', onMessageError);

		const request: InferenceWorkerRequest = {
			type: 'run',
			requestId,
			rgba: rgbaBuffer,
			width: input.width,
			height: input.height,
			model: options.model,
			modelBytes,
			device: options.device,
			webGpuAvailable: options.webGpuAvailable ?? false,
			...(options.maxWorkingSide !== undefined
				? { maxWorkingSide: options.maxWorkingSide }
				: {}),
			...(options.wasmBasePath !== undefined ? { wasmBasePath: options.wasmBasePath } : {}),
		};
		try {
			currentWorker.postMessage(request, [rgbaBuffer, modelBytes]);
		} catch (err) {
			settleReject(err instanceof Error ? err : new Error(String(err)), true);
		}
	});
}
