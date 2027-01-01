// ═══════════════════════════════════════════════════════════════════
// PicEdit — IndexedDB Model Store & Verified Streaming Downloader
//
// Reuses `modelCacheDb` (`models` + `model_meta` stores) and
// `robustDownload` (`ReadableStream.getReader()` + retries + abort).
// Verifies exact LFS byte length and optional SHA-256 before caching.
// ═══════════════════════════════════════════════════════════════════

import { recordDiagnostic } from '@/lib/diagnostics';
import type { ModelType } from '../types';
import { isModelCachedInMeta } from './bgRemoverUtils';
import { clearModelCache, modelCache } from './modelCacheDb';
import { robustDownload } from './modelDownloader';
import { getModelCacheKey, getModelSpec } from './modelRegistry';

export interface ModelDownloadProgress {
	model: ModelType;
	bytesLoaded: number;
	bytesTotal: number;
	/** Smoothed transfer rate in bytes/sec. */
	speed: number;
	/** Elapsed time in ms since download started. */
	elapsed: number;
}

export interface EnsureModelOptions {
	signal?: AbortSignal;
	onProgress?: (progress: ModelDownloadProgress) => void;
	/** Verify pinned SHA-256 digest when Web Crypto is available (default: true). */
	verifySha256?: boolean;
	/** Injectable fetch implementation for unit tests. */
	fetchImpl?: typeof fetch;
}

const PROGRESS_THROTTLE_MS = 200;
const MODEL_CACHE_DB_NAME = 'bg-remover-cache';
const MODEL_CACHE_DB_VERSION = 2;
const MODEL_STORE_NAME = 'models';
const META_STORE_NAME = 'model_meta';

export async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
	if (typeof globalThis.crypto?.subtle?.digest !== 'function') {
		throw new Error('Web Crypto SHA-256 is unavailable in this environment');
	}
	const digest = await globalThis.crypto.subtle.digest('SHA-256', buffer);
	const bytes = new Uint8Array(digest);
	let hex = '';
	for (let i = 0; i < bytes.length; i++) {
		hex += (bytes[i] ?? 0).toString(16).padStart(2, '0');
	}
	return hex;
}

export async function isModelCached(model: ModelType): Promise<boolean> {
	const entries = await modelCache.listMeta();
	return isModelCachedInMeta(entries, model);
}

export async function getCachedModelMap(): Promise<Record<ModelType, boolean>> {
	const entries = await modelCache.listMeta();
	return {
		u2netp: isModelCachedInMeta(entries, 'u2netp'),
		modnet: isModelCachedInMeta(entries, 'modnet'),
		birefnet_lite: isModelCachedInMeta(entries, 'birefnet_lite'),
		ben2: isModelCachedInMeta(entries, 'ben2'),
	};
}

export async function getCachedTotalBytes(): Promise<number> {
	return modelCache.getSize();
}

export async function clearAllModels(): Promise<void> {
	await clearModelCache();
}

/**
 * Deletes a single model's weight blob and metadata record from IndexedDB so callers
 * can self-heal corrupt cached payloads once on parse failure.
 */
export async function deleteModelCacheEntry(model: ModelType): Promise<void> {
	if (typeof indexedDB === 'undefined') return;
	const cacheKey = getModelCacheKey(model);
	await modelCache.init();

	return new Promise((resolve) => {
		try {
			const openReq = indexedDB.open(MODEL_CACHE_DB_NAME, MODEL_CACHE_DB_VERSION);
			openReq.onupgradeneeded = (event) => {
				(event.target as IDBOpenDBRequest).transaction?.abort();
			};
			openReq.onerror = () => resolve();
			openReq.onblocked = () => resolve();
			openReq.onsuccess = () => {
				const db = openReq.result;
				try {
					if (
						!db.objectStoreNames.contains(MODEL_STORE_NAME) ||
						!db.objectStoreNames.contains(META_STORE_NAME)
					) {
						db.close();
						resolve();
						return;
					}
					const tx = db.transaction([MODEL_STORE_NAME, META_STORE_NAME], 'readwrite');
					tx.objectStore(MODEL_STORE_NAME).delete(cacheKey);
					tx.objectStore(META_STORE_NAME).delete(cacheKey);
					const finish = () => {
						db.close();
						resolve();
					};
					tx.oncomplete = finish;
					tx.onerror = finish;
					tx.onabort = finish;
				} catch {
					db.close();
					resolve();
				}
			};
		} catch {
			resolve();
		}
	});
}

/**
 * Ensures `model` weights are present in IndexedDB and integrity-verified.
 * Streams downloads from the pinned Hugging Face revision with live progress
 * and `AbortSignal` cancellation.
 */
export async function ensureModel(
	model: ModelType,
	options: EnsureModelOptions = {},
): Promise<ArrayBuffer> {
	const spec = getModelSpec(model);
	const cacheKey = getModelCacheKey(model);
	const { signal, onProgress, verifySha256 = true, fetchImpl } = options;

	if (signal?.aborted) {
		throw new DOMException('Model download aborted', 'AbortError');
	}

	const cached = await modelCache.get(cacheKey);
	if (cached && cached.byteLength === spec.sizeBytes) {
		onProgress?.({
			model,
			bytesLoaded: spec.sizeBytes,
			bytesTotal: spec.sizeBytes,
			speed: 0,
			elapsed: 0,
		});
		return cached;
	}
	if (cached && cached.byteLength !== spec.sizeBytes) {
		recordDiagnostic('warn', 'model-store', 'Cached model size mismatch; re-downloading', {
			model,
			cachedBytes: cached.byteLength,
			expectedBytes: spec.sizeBytes,
		});
	}

	const activeFetch = fetchImpl ?? globalThis.fetch?.bind(globalThis);
	if (!activeFetch) {
		throw new Error('Fetch API is unavailable');
	}

	const startedAt = Date.now();
	let bytesLoaded = 0;
	let smoothedSpeed = 0;
	let lastEmitAt = 0;
	let lastSampleAt = startedAt;
	let lastSampleBytes = 0;

	const emitProgress = (force = false) => {
		if (!onProgress) return;
		const now = Date.now();
		if (!force && now - lastEmitAt < PROGRESS_THROTTLE_MS) return;
		const dtMs = now - lastSampleAt;
		if (dtMs >= 100) {
			const inst = Math.max(0, bytesLoaded - lastSampleBytes) / (dtMs / 1000);
			smoothedSpeed = smoothedSpeed === 0 ? inst : smoothedSpeed * 0.65 + inst * 0.35;
			lastSampleAt = now;
			lastSampleBytes = bytesLoaded;
		}
		lastEmitAt = now;
		onProgress({
			model,
			bytesLoaded: Math.max(0, Math.min(spec.sizeBytes, bytesLoaded)),
			bytesTotal: spec.sizeBytes,
			speed: smoothedSpeed,
			elapsed: Math.max(0, now - startedAt),
		});
	};

	const init: RequestInit = signal ? { signal } : {};
	const buffer = await robustDownload(
		activeFetch,
		spec.url,
		init,
		(delta) => {
			bytesLoaded = Math.max(0, bytesLoaded + delta);
			emitProgress(false);
		},
		spec.sizeBytes,
	);

	if (buffer.byteLength !== spec.sizeBytes) {
		throw new Error(
			`Integrity check failed for ${model}: expected ${spec.sizeBytes} bytes, got ${buffer.byteLength}`,
		);
	}

	if (verifySha256 && spec.sha256 && typeof globalThis.crypto?.subtle?.digest === 'function') {
		const digest = await sha256Hex(buffer);
		if (digest !== spec.sha256.toLowerCase()) {
			throw new Error(
				`SHA-256 mismatch for ${model}: downloaded payload failed verification`,
			);
		}
	}

	emitProgress(true);
	const stored = await modelCache.set(cacheKey, buffer);
	if (!stored) {
		recordDiagnostic('warn', 'model-store', 'Model downloaded but could not be persisted', {
			model,
		});
	}
	return buffer;
}

/** Prefetches a model into IndexedDB without throwing on abort or network errors. */
export async function preloadModel(
	model: ModelType,
	options: EnsureModelOptions = {},
): Promise<boolean> {
	try {
		await ensureModel(model, options);
		return true;
	} catch {
		return false;
	}
}
