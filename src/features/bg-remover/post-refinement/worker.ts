// Web Worker for post-refinement WASM processing.
// Runs guided filter, edge refinement, and alpha matting off the main thread.

import type { PostRefinementWasmModule } from '@/types/wasm';

let wasmModule: PostRefinementWasmModule | null = null;

self.onmessage = async (e: MessageEvent) => {
	const msg = e.data;

	if (msg.type === 'init') {
		try {
			const mod = (await import(
				/* webpackIgnore: true */ /* turbopackIgnore: true */ msg.wasmJsUrl
			)) as PostRefinementWasmModule;

			await mod.default({ module_or_path: msg.wasmBgUrl });
			wasmModule = mod;
			self.postMessage({ type: 'ready' });
		} catch (err) {
			self.postMessage({
				type: 'error',
				message: `Failed to init WASM: ${err}`,
			});
		}
		return;
	}

	if (msg.type === 'process') {
		if (!wasmModule) {
			self.postMessage({
				type: 'error',
				requestId: msg.requestId,
				message: 'WASM not initialized',
			});
			return;
		}

		try {
			const { maskRgba, originalRgba, width, height, config, requestId } = msg;
			const maskInput = new Uint8Array(maskRgba);
			const originalInput = new Uint8Array(originalRgba);

			const result = wasmModule.post_process(
				maskInput,
				originalInput,
				width,
				height,
				config.guideRadius,
				config.guideEps,
				config.edgeThreshold,
				config.featherRadius,
			);

			const buffer = result.buffer;
			self.postMessage({ type: 'result', requestId, rgba: buffer, width, height }, [buffer]);
		} catch (err) {
			self.postMessage({
				type: 'error',
				requestId: msg.requestId,
				message: `Post-processing failed: ${err}`,
			});
		}
	}
};
