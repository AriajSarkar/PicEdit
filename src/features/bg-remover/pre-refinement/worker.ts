// Web Worker for pre-refinement WASM processing.
// Runs CLAHE, noise reduction, and sharpening off the main thread.

import type { PreRefinementWasmModule } from '@/types/wasm';

let wasmModule: PreRefinementWasmModule | null = null;

self.onmessage = async (e: MessageEvent) => {
	const msg = e.data;

	if (msg.type === 'init') {
		try {
			const mod = (await import(
				/* webpackIgnore: true */ /* turbopackIgnore: true */ msg.wasmJsUrl
			)) as PreRefinementWasmModule;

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
			self.postMessage({ type: 'error', message: 'WASM not initialized' });
			return;
		}

		try {
			const { rgba, width, height, config } = msg;
			const input = new Uint8Array(rgba);

			const result = wasmModule.pre_process(
				input,
				width,
				height,
				config.claheClipLimit,
				config.claheGridSize,
				config.noiseKernelSize,
				config.sharpenStrength,
			);

			const buffer = result.buffer;
			self.postMessage({ type: 'result', rgba: buffer, width, height }, [buffer]);
		} catch (err) {
			self.postMessage({
				type: 'error',
				message: `Pre-processing failed: ${err}`,
			});
		}
	}
};
