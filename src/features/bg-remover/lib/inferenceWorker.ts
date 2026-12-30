// Dedicated Web Worker for ONNX Runtime background removal inference.
// Runs `runOrtBackgroundRemoval` off the main thread (`ort.env.wasm.proxy = false`).
// Terminating this worker cleanly resets ORT's latched WebGPU backend state.

import type { InferenceWorkerMessage, InferenceWorkerRequest } from './inferenceClient';
import {
	runOrtBackgroundRemoval,
	WebGpuRuntimeError,
	type OrtInferenceOptions,
} from './ortInference';

function toOwnedBuffer(bytes: Uint8Array): ArrayBuffer {
	if (
		bytes.byteOffset === 0 &&
		bytes.byteLength === bytes.buffer.byteLength &&
		bytes.buffer instanceof ArrayBuffer
	) {
		return bytes.buffer;
	}
	return bytes.slice().buffer;
}

function post(message: InferenceWorkerMessage): void {
	self.postMessage(message);
}

self.onmessage = async (event: MessageEvent<InferenceWorkerRequest>) => {
	const msg = event.data;
	if (msg.type !== 'run') return;

	const { requestId } = msg;
	try {
		const options: OrtInferenceOptions = {
			model: msg.model,
			modelBytes: msg.modelBytes,
			device: msg.device,
			webGpuAvailable: msg.webGpuAvailable,
			...(msg.maxWorkingSide !== undefined ? { maxWorkingSide: msg.maxWorkingSide } : {}),
			...(msg.wasmBasePath !== undefined ? { wasmBasePath: msg.wasmBasePath } : {}),
			onStatus: (message) => {
				post({ type: 'status', requestId, message });
			},
			onProvider: (provider) => {
				post({ type: 'provider', requestId, provider });
			},
			onDiagnostic: (level, scope, diagMsg, meta) => {
				post({
					type: 'diagnostic',
					requestId,
					level,
					scope,
					msg: diagMsg,
					...(meta ? { meta } : {}),
				});
			},
		};

		const result = await runOrtBackgroundRemoval(
			{ data: new Uint8Array(msg.rgba), width: msg.width, height: msg.height },
			options,
		);
		const rgbaBuffer = toOwnedBuffer(result.rgba);
		const response: InferenceWorkerMessage = {
			type: 'result',
			requestId,
			rgba: rgbaBuffer,
			width: result.width,
			height: result.height,
			executionProvider: result.executionProvider,
			inputWidth: result.inputWidth,
			inputHeight: result.inputHeight,
			elapsedMs: result.elapsedMs,
			...(result.webGpuFallbackReason
				? { webGpuFallbackReason: result.webGpuFallbackReason }
				: {}),
		};
		self.postMessage(response, [rgbaBuffer]);
	} catch (err) {
		if (err instanceof WebGpuRuntimeError) {
			post({
				type: 'error',
				requestId,
				name: err.name,
				message: err.message,
				code: err.code,
				detail: err.detail,
				isWebGpuError: true,
			});
			return;
		}
		const error = err instanceof Error ? err : new Error(String(err));
		post({
			type: 'error',
			requestId,
			name: error.name,
			message: error.message,
			isWebGpuError: false,
		});
	}
};
