// ═══════════════════════════════════════════════════════════════════
// PicEdit — Shared WebAssembly.Module Compilation Cache
//
// Compiles each crate binary once via compileStreaming (with arrayBuffer
// fallback) so worker pools clone a single compiled module instead of
// downloading and compiling N copies. Resets cache on failure.
// ═══════════════════════════════════════════════════════════════════

const moduleCache = new Map<string, Promise<WebAssembly.Module | null>>();
let cachedSimdSupport: boolean | null = null;

/**
 * Minimal valid WASM module containing a single v128 SIMD instruction
 * (`i32x4.splat`). Used to probe runtime SIMD128 support safely.
 */
const SIMD_PROBE_BYTES = new Uint8Array([
	0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7b, 0x03,
	0x02, 0x01, 0x00, 0x0a, 0x0a, 0x01, 0x08, 0x00, 0x41, 0x00, 0xfd, 0x0c, 0x00, 0x00, 0x00, 0x00,
	0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x0b,
]);

/** Probe whether the current runtime supports WASM SIMD128 instructions. */
export function detectWasmSimdSupport(): boolean {
	if (cachedSimdSupport !== null) return cachedSimdSupport;
	if (typeof WebAssembly === 'undefined' || typeof WebAssembly.validate !== 'function') {
		cachedSimdSupport = false;
		return false;
	}
	try {
		cachedSimdSupport = WebAssembly.validate(SIMD_PROBE_BYTES);
	} catch {
		cachedSimdSupport = false;
	}
	return cachedSimdSupport;
}

/**
 * Fetch and compile a `.wasm` binary once via `WebAssembly.compileStreaming`,
 * falling back to `arrayBuffer()` + `WebAssembly.compile()` when MIME headers
 * are missing. Failed loads are removed from cache so retries recover.
 */
export function loadCompiledWasmModule(wasmBgUrl: string): Promise<WebAssembly.Module | null> {
	const existing = moduleCache.get(wasmBgUrl);
	if (existing) return existing;

	if (typeof WebAssembly === 'undefined' || typeof fetch !== 'function') {
		return Promise.resolve(null);
	}

	const promise = (async (): Promise<WebAssembly.Module | null> => {
		try {
			const responsePromise = fetch(wasmBgUrl);
			if (typeof WebAssembly.compileStreaming === 'function') {
				try {
					const streamingRes = await responsePromise;
					if (!streamingRes.ok) {
						throw new Error(`HTTP ${streamingRes.status}`);
					}
					const contentType = streamingRes.headers.get('Content-Type') ?? '';
					if (contentType.includes('application/wasm')) {
						return await WebAssembly.compileStreaming(streamingRes);
					}
					const bytes = await streamingRes.arrayBuffer();
					return await WebAssembly.compile(bytes);
				} catch {
					// Streaming compile rejected (e.g. non-standard MIME) — retry via bytes
				}
			}

			const fallbackRes = await fetch(wasmBgUrl);
			if (!fallbackRes.ok) {
				throw new Error(`HTTP ${fallbackRes.status}`);
			}
			const bytes = await fallbackRes.arrayBuffer();
			return await WebAssembly.compile(bytes);
		} catch {
			moduleCache.delete(wasmBgUrl);
			return null;
		}
	})();

	moduleCache.set(wasmBgUrl, promise);
	return promise;
}

/** Clear all cached compiled WebAssembly modules. */
export function clearWasmModuleCache(): void {
	moduleCache.clear();
}
