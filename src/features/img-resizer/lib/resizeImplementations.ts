/**
 * Lazy WASM module loader for the main-thread resizer fallback.
 * Workers instantiate the compiled WebAssembly.Module directly in `resizeWorker.ts`.
 */

import type { ResizerWasmModule } from '@/types/wasm';

let wasmModule: ResizerWasmModule | null = null;
let wasmLoadAttempted = false;
let wasmLoadPromise: Promise<ResizerWasmModule | null> | null = null;

/** Load and cache the resizer WASM module on the main thread (serialized). */
export async function tryLoadWasmModule(): Promise<ResizerWasmModule | null> {
	if (wasmLoadAttempted) return wasmModule;
	if (wasmLoadPromise) return wasmLoadPromise;

	wasmLoadPromise = (async () => {
		try {
			const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';
			const origin = typeof window !== 'undefined' ? window.location.origin : '';
			const mod = (await import(
				/* webpackIgnore: true */ /* turbopackIgnore: true */ `${origin}${basePath}/wasm/resizer/resizer.js`
			)) as ResizerWasmModule;
			await mod.default({
				module_or_path: `${origin}${basePath}/wasm/resizer/resizer_bg.wasm`,
			});
			wasmModule = mod;
			wasmLoadAttempted = true;
			return mod;
		} catch {
			wasmLoadAttempted = true;
			wasmLoadPromise = null;
			return null;
		}
	})();

	return wasmLoadPromise;
}
