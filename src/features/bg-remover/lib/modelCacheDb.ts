// ═══════════════════════════════════════════════════════════════════
// PicEdit — IndexedDB Model Cache with Metadata Store & LRU Quota
//
// Keeps lightweight `{ key, size, createdAt, lastAccessedAt }` records
// in a separate `model_meta` object store so `getSize()` and LRU
// eviction never load multi-hundred-MB ONNX ArrayBuffers into RAM.
// ═══════════════════════════════════════════════════════════════════

import { recordDiagnostic } from '@/lib/diagnostics';

const DB_NAME = 'bg-remover-cache';
const DB_VERSION = 2;
const MODEL_STORE = 'models';
const META_STORE = 'model_meta';
const SOFT_CACHE_CAP_BYTES = 500 * 1024 * 1024; // 500 MB soft cap

interface CachedModel {
	key: string;
	data: ArrayBuffer;
	timestamp: number;
	size: number;
}

export interface ModelMeta {
	key: string;
	size: number;
	createdAt: number;
	lastAccessedAt: number;
}

function isQuotaError(err: unknown): boolean {
	if (!err) return false;
	if (err instanceof DOMException) {
		return err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED';
	}
	if (typeof err === 'object' && 'name' in err) {
		const name = String((err as { name?: unknown }).name);
		return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED';
	}
	return false;
}

class ModelCache {
	private db: IDBDatabase | null = null;
	private initPromise: Promise<void> | null = null;

	async init(): Promise<void> {
		if (this.db) return;
		if (this.initPromise) return this.initPromise;

		this.initPromise = new Promise<void>((resolve, reject) => {
			if (typeof indexedDB === 'undefined') {
				reject(new Error('IndexedDB unavailable'));
				return;
			}
			try {
				const request = indexedDB.open(DB_NAME, DB_VERSION);

				request.onerror = () => {
					reject(request.error ?? new Error('IndexedDB open failed'));
				};

				request.onsuccess = () => {
					this.db = request.result;
					this.db.onversionchange = () => {
						this.db?.close();
						this.db = null;
						this.initPromise = null;
					};
					resolve();
				};

				request.onupgradeneeded = (event) => {
					const db = (event.target as IDBOpenDBRequest).result;
					const tx = (event.target as IDBOpenDBRequest).transaction;

					if (!db.objectStoreNames.contains(MODEL_STORE)) {
						db.createObjectStore(MODEL_STORE, { keyPath: 'key' });
					}
					if (!db.objectStoreNames.contains(META_STORE)) {
						db.createObjectStore(META_STORE, { keyPath: 'key' });
					}

					// Backfill metadata for entries written under schema v1.
					if (tx && db.objectStoreNames.contains(MODEL_STORE)) {
						const modelStore = tx.objectStore(MODEL_STORE);
						const metaStore = tx.objectStore(META_STORE);
						const cursorReq = modelStore.openCursor();
						cursorReq.onsuccess = () => {
							const cursor = cursorReq.result;
							if (!cursor) return;
							const val = cursor.value as Partial<CachedModel>;
							if (typeof val.key === 'string') {
								const size = val.size ?? val.data?.byteLength ?? 0;
								const ts = val.timestamp ?? Date.now();
								metaStore.put({
									key: val.key,
									size,
									createdAt: ts,
									lastAccessedAt: ts,
								} satisfies ModelMeta);
							}
							cursor.continue();
						};
					}
				};
			} catch (err) {
				reject(err instanceof Error ? err : new Error(String(err)));
			}
		}).catch(() => {
			// Reset initPromise so transient open errors can recover later.
			this.db = null;
			this.initPromise = null;
			recordDiagnostic('warn', 'model-cache', 'Running without IndexedDB cache');
		});

		return this.initPromise;
	}

	private async readAllMeta(): Promise<ModelMeta[]> {
		await this.init();
		if (!this.db) return [];

		return new Promise((resolve) => {
			try {
				const tx = this.db!.transaction(META_STORE, 'readonly');
				const req = tx.objectStore(META_STORE).getAll();
				req.onsuccess = () => resolve((req.result as ModelMeta[]) ?? []);
				req.onerror = () => resolve([]);
			} catch {
				resolve([]);
			}
		});
	}

	private touchAccessTime(key: string): void {
		if (!this.db) return;
		try {
			const tx = this.db.transaction(META_STORE, 'readwrite');
			const store = tx.objectStore(META_STORE);
			const req = store.get(key);
			req.onsuccess = () => {
				const meta = req.result as ModelMeta | undefined;
				if (!meta) return;
				store.put({ ...meta, lastAccessedAt: Date.now() } satisfies ModelMeta);
			};
		} catch {
			// Non-fatal metadata update
		}
	}

	private async deleteKeys(keys: readonly string[]): Promise<void> {
		if (!this.db || keys.length === 0) return;

		return new Promise((resolve) => {
			try {
				const tx = this.db!.transaction([MODEL_STORE, META_STORE], 'readwrite');
				const modelStore = tx.objectStore(MODEL_STORE);
				const metaStore = tx.objectStore(META_STORE);
				for (const key of keys) {
					modelStore.delete(key);
					metaStore.delete(key);
				}
				tx.oncomplete = () => resolve();
				tx.onerror = () => resolve();
				tx.onabort = () => resolve();
			} catch {
				resolve();
			}
		});
	}

	private async evictLruForBytes(bytesNeeded: number, excludeKey?: string): Promise<boolean> {
		const entries = (await this.readAllMeta())
			.filter((entry) => entry.key !== excludeKey)
			.sort((a, b) => a.lastAccessedAt - b.lastAccessedAt);

		let currentTotal = entries.reduce((sum, entry) => sum + entry.size, 0);
		let allowedCap = SOFT_CACHE_CAP_BYTES;

		if (
			typeof window !== 'undefined' &&
			window.isSecureContext &&
			typeof navigator !== 'undefined' &&
			navigator.storage?.estimate
		) {
			try {
				const est = await navigator.storage.estimate();
				if (typeof est.quota === 'number' && typeof est.usage === 'number') {
					const available = Math.max(0, est.quota - est.usage);
					// Reserve 10% headroom for app shell & IDB metadata.
					const quotaCap = currentTotal + available * 0.9;
					allowedCap = Math.min(allowedCap, quotaCap);
				}
			} catch {
				// Fall back to soft cap only
			}
		}

		const toDelete: string[] = [];
		for (const entry of entries) {
			if (currentTotal + bytesNeeded <= allowedCap) break;
			toDelete.push(entry.key);
			currentTotal -= entry.size;
		}

		if (toDelete.length > 0) {
			await this.deleteKeys(toDelete);
			recordDiagnostic('info', 'model-cache', 'Evicted LRU model entries', {
				evictedCount: toDelete.length,
			});
			return true;
		}
		return false;
	}

	private writeEntry(
		key: string,
		data: ArrayBuffer,
	): Promise<{ ok: boolean; quotaExceeded: boolean }> {
		return new Promise((resolve) => {
			if (!this.db) {
				resolve({ ok: false, quotaExceeded: false });
				return;
			}
			try {
				const now = Date.now();
				const tx = this.db.transaction([MODEL_STORE, META_STORE], 'readwrite');
				const modelStore = tx.objectStore(MODEL_STORE);
				const metaStore = tx.objectStore(META_STORE);

				const entry: CachedModel = {
					key,
					data,
					timestamp: now,
					size: data.byteLength,
				};
				const meta: ModelMeta = {
					key,
					size: data.byteLength,
					createdAt: now,
					lastAccessedAt: now,
				};

				modelStore.put(entry);
				metaStore.put(meta);

				tx.oncomplete = () => resolve({ ok: true, quotaExceeded: false });
				tx.onerror = () => resolve({ ok: false, quotaExceeded: isQuotaError(tx.error) });
				tx.onabort = () => resolve({ ok: false, quotaExceeded: isQuotaError(tx.error) });
			} catch (err) {
				resolve({ ok: false, quotaExceeded: isQuotaError(err) });
			}
		});
	}

	async get(key: string): Promise<ArrayBuffer | null> {
		await this.init();
		if (!this.db) return null;

		return new Promise((resolve) => {
			try {
				const tx = this.db!.transaction(MODEL_STORE, 'readonly');
				const request = tx.objectStore(MODEL_STORE).get(key);

				request.onsuccess = () => {
					const result = request.result as CachedModel | undefined;
					if (result?.data && result.data.byteLength > 0) {
						this.touchAccessTime(key);
						resolve(result.data);
					} else {
						resolve(null);
					}
				};
				request.onerror = () => resolve(null);
				tx.onerror = () => resolve(null);
			} catch {
				resolve(null);
			}
		});
	}

	async set(key: string, data: ArrayBuffer): Promise<boolean> {
		await this.init();
		if (!this.db || !data || data.byteLength === 0) return false;

		await this.evictLruForBytes(data.byteLength, key);
		const firstAttempt = await this.writeEntry(key, data);
		if (firstAttempt.ok) return true;

		if (firstAttempt.quotaExceeded) {
			recordDiagnostic('warn', 'model-cache', 'Quota exceeded; retrying after LRU eviction', {
				bytes: data.byteLength,
			});
			const entries = (await this.readAllMeta())
				.filter((entry) => entry.key !== key)
				.sort((a, b) => a.lastAccessedAt - b.lastAccessedAt);
			if (entries.length > 0) {
				await this.deleteKeys(entries.map((entry) => entry.key));
				const retry = await this.writeEntry(key, data);
				if (retry.ok) return true;
			}
			recordDiagnostic('warn', 'model-cache', 'Running uncached (browser storage full)');
		}

		return false;
	}

	async has(key: string): Promise<boolean> {
		const entries = await this.readAllMeta();
		return entries.some((entry) => entry.key === key && entry.size > 0);
	}

	/** List lightweight metadata records without loading ONNX blobs into RAM. */
	async listMeta(): Promise<ModelMeta[]> {
		return this.readAllMeta();
	}

	async clear(): Promise<void> {
		await this.init();
		if (!this.db) return;

		return new Promise((resolve) => {
			try {
				const tx = this.db!.transaction([MODEL_STORE, META_STORE], 'readwrite');
				tx.objectStore(MODEL_STORE).clear();
				tx.objectStore(META_STORE).clear();
				tx.oncomplete = () => resolve();
				tx.onerror = () => resolve();
				tx.onabort = () => resolve();
			} catch {
				resolve();
			}
		});
	}

	/** Sum cached model sizes using `model_meta` only (zero blob reads). */
	async getSize(): Promise<number> {
		const entries = await this.readAllMeta();
		return entries.reduce((sum, entry) => sum + entry.size, 0);
	}
}

export const modelCache = new ModelCache();

export async function clearModelCache(): Promise<void> {
	recordDiagnostic('info', 'model-cache', 'Clearing model cache');
	await modelCache.clear();
}
