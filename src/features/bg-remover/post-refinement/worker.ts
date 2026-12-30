// Web Worker for post-refinement WASM processing.
// Runs RGB color guided filter, Germer decontamination, classic cutout, and magic wand off the main thread.

import type { PostProcessMessage, PostProcessResult, PostRefinementWasmV3Module } from './types';

let wasmModule: PostRefinementWasmV3Module | null = null;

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

function sendResult(requestId: number, bytes: Uint8Array, width: number, height: number): void {
	const buffer = toOwnedBuffer(bytes);
	const message: PostProcessResult = { type: 'result', requestId, rgba: buffer, width, height };
	self.postMessage(message, [buffer]);
}

function sendError(message: string, requestId?: number): void {
	const payload: PostProcessResult =
		requestId === undefined
			? { type: 'error', message }
			: { type: 'error', requestId, message };
	self.postMessage(payload);
}

self.onmessage = async (e: MessageEvent<PostProcessMessage>) => {
	const msg = e.data;

	if (msg.type === 'init') {
		try {
			const mod = (await import(
				/* webpackIgnore: true */ /* turbopackIgnore: true */ msg.wasmJsUrl
			)) as PostRefinementWasmV3Module;

			await mod.default({ module_or_path: msg.wasmBgUrl });
			wasmModule = mod;
			const ready: PostProcessResult = { type: 'ready' };
			self.postMessage(ready);
		} catch (err) {
			sendError(`Failed to init WASM: ${String(err)}`);
		}
		return;
	}

	if (!wasmModule) {
		sendError('WASM not initialized', msg.requestId);
		return;
	}

	try {
		switch (msg.type) {
			case 'process': {
				const result = wasmModule.post_process(
					new Uint8Array(msg.maskRgba),
					new Uint8Array(msg.originalRgba),
					msg.width,
					msg.height,
					msg.config.guideRadius,
					msg.config.guideEps,
					msg.config.edgeThreshold,
					msg.config.featherRadius,
				);
				sendResult(msg.requestId, result, msg.width, msg.height);
				break;
			}
			case 'process_v2': {
				const result = wasmModule.post_process_v3(
					new Uint8Array(msg.maskRgba),
					new Uint8Array(msg.originalRgba),
					new Uint8Array(msg.lockMask),
					msg.width,
					msg.height,
					msg.config.guideRadius,
					msg.config.guideEps,
					msg.config.featherRadius,
					msg.config.chokePx,
					msg.config.decontamStrength,
					msg.config.hardEdgeLogo,
					msg.config.edgeThreshold,
					msg.config.useSharedMatting,
					msg.config.preserveRgb ?? false,
				);
				sendResult(msg.requestId, result, msg.width, msg.height);
				break;
			}
			case 'decontaminate': {
				const result = wasmModule.decontaminate_foreground(
					new Uint8Array(msg.rgba),
					msg.width,
					msg.height,
					msg.strength,
				);
				sendResult(msg.requestId, result, msg.width, msg.height);
				break;
			}
			case 'classic': {
				const result = wasmModule.classic_remove_bg(
					new Uint8Array(msg.rgba),
					msg.width,
					msg.height,
					msg.params.tolerance,
					msg.params.softness,
					msg.params.removeHoles,
					msg.params.despillStrength,
				);
				sendResult(msg.requestId, result, msg.width, msg.height);
				break;
			}
			case 'wand': {
				const result = wasmModule.magic_wand_cutout(
					new Uint8Array(msg.rgba),
					msg.width,
					msg.height,
					msg.params.seedX,
					msg.params.seedY,
					msg.params.tolerance,
					msg.params.softness,
					msg.params.contiguous,
				);
				sendResult(msg.requestId, result, msg.width, msg.height);
				break;
			}
			case 'soft_alpha': {
				const result = wasmModule.soft_alpha_remove_bg_v2(
					new Uint8Array(msg.rgba),
					msg.width,
					msg.height,
					msg.params.tolerance,
					msg.params.softness,
					msg.params.bgMode,
					msg.params.protectInteriorWhites ?? true,
					msg.params.despillStrength ?? 0.5,
				);
				sendResult(msg.requestId, result, msg.width, msg.height);
				break;
			}
			case 'analyze_backdrop': {
				const stats = wasmModule.analyze_backdrop(
					new Uint8Array(msg.rgba),
					msg.width,
					msg.height,
				);
				const buffer = stats.slice().buffer;
				const message: PostProcessResult = {
					type: 'analysis',
					requestId: msg.requestId,
					stats: buffer,
				};
				self.postMessage(message, [buffer]);
				break;
			}
		}
	} catch (err) {
		sendError(`Post-processing failed: ${String(err)}`, msg.requestId);
	}
};
