// WASM module loader with basePath awareness and lazy initialization.
// Each module is loaded once and cached. Graceful fallback on failure.

import type { BaseWasmModule } from '@/types/wasm';

type WasmModuleName = 'pre-refinement' | 'post-refinement';

const modules: Record<WasmModuleName, BaseWasmModule | null> = {
	'pre-refinement': null,
	'post-refinement': null,
};

const loadPromises: Partial<Record<WasmModuleName, Promise<BaseWasmModule | null>>> = {};

function getBasePath(): string {
	return process.env.NEXT_PUBLIC_BASE_PATH || '';
}

async function loadModule(name: WasmModuleName): Promise<BaseWasmModule | null> {
	const cached = modules[name];
	if (cached) return cached;
	const existingPromise = loadPromises[name];
	if (existingPromise) return existingPromise;

	const promise = (async () => {
		try {
			const basePath = getBasePath();
			const normalizedName = name.replace(/-/g, '_');
			const jsUrl = `${basePath}/wasm/${name}/${normalizedName}.js`;
			const wasmUrl = `${basePath}/wasm/${name}/${normalizedName}_bg.wasm`;

			const mod = (await import(
				/* webpackIgnore: true */ /* turbopackIgnore: true */ jsUrl
			)) as BaseWasmModule;

			await mod.default({ module_or_path: wasmUrl });

			modules[name] = mod;
			return mod;
		} catch (err) {
			delete loadPromises[name];
			console.warn(`[WASM] Failed to load ${name}:`, err);
			return null;
		}
	})();

	loadPromises[name] = promise;
	return promise;
}

export async function loadPreRefinement(): Promise<BaseWasmModule | null> {
	return loadModule('pre-refinement');
}

export async function loadPostRefinement(): Promise<BaseWasmModule | null> {
	return loadModule('post-refinement');
}
