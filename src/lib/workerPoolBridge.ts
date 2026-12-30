// ═══════════════════════════════════════════════════════════════════
// PicEdit — Generic Worker Pool Bridge
//
// Provides a reusable, message-ID based concurrency-safe worker pool with:
//   - Mobile/low-RAM clamped pool sizing
//   - Idle worker shutdown (60s desktop / 25s mobile)
//   - Shared compiled WebAssembly.Module distribution
//   - Zero-copy Transferable[] support
//   - Crash recovery (onerror + onmessageerror) with bounded respawn backoff
//   - Cooperative + hard worker-side cancellation
//   - Local diagnostics reporting (no filenames or image bytes)
// ═══════════════════════════════════════════════════════════════════

import { recordDiagnostic } from './diagnostics';
import { loadCompiledWasmModule } from './wasmModuleCache';
import {
	IDLE_SWEEP_INTERVAL_MS,
	INIT_TIMEOUT_MS,
	MAX_RESPAWNS_PER_MIN,
	RESPAWN_WINDOW_MS,
	computePoolSize,
	getIdleShutdownMs,
	type ExecuteOptions,
	type WorkerPoolConfig,
	type WorkerPoolStats,
} from './workerPoolTypes';

export {
	computePoolSize,
	getIdleShutdownMs,
	type ExecuteOptions,
	type WorkerPoolConfig,
	type WorkerPoolStats,
};

interface WorkerResponseMessage {
	type?: string;
	id?: number;
	stage?: string;
	percent?: number;
	result?: Record<string, unknown>;
	message?: string;
}

interface PendingOp<TResult> {
	resolve: (result: TResult) => void;
	reject: (err: Error) => void;
	onProgress?: ((stage: string, percent: number) => void) | undefined;
	messageType: string;
	slot: WorkerSlot;
	timer: ReturnType<typeof setTimeout> | null;
	abortCleanup: (() => void) | null;
}

interface WorkerSlot {
	worker: Worker;
	busy: number;
	lastCompletedAt: number;
}

function getBasePath(): string {
	return process.env.NEXT_PUBLIC_BASE_PATH || '';
}

// ── Generic Worker Pool Bridge ──────────────────────────────────────────────

export class WorkerPoolBridge<TResult> {
	private pool: WorkerSlot[] = [];
	private initPromise: Promise<boolean> | null = null;
	private nextId = 0;
	private readonly pending = new Map<number, PendingOp<TResult>>();
	private readonly config: WorkerPoolConfig<TResult>;
	private readonly scope: string;
	private readonly idleShutdownMs: number;
	private idleTimer: ReturnType<typeof setInterval> | null = null;
	private crashTimestamps: number[] = [];

	constructor(config: WorkerPoolConfig<TResult>) {
		this.config = config;
		this.scope = config.scope ?? `pool:${config.messageType}`;
		this.idleShutdownMs = config.idleShutdownMs ?? getIdleShutdownMs();
	}

	// ── Internal helpers ──────────────────────────────────────────────────

	private cleanupOp(id: number): PendingOp<TResult> | undefined {
		const op = this.pending.get(id);
		if (!op) return undefined;
		if (op.timer) clearTimeout(op.timer);
		op.abortCleanup?.();
		this.pending.delete(id);
		op.slot.busy = Math.max(0, op.slot.busy - 1);
		op.slot.lastCompletedAt = Date.now();
		return op;
	}

	private rejectAllPending(reason: string): void {
		for (const id of Array.from(this.pending.keys())) {
			const op = this.cleanupOp(id);
			op?.reject(new Error(reason));
		}
	}

	private rejectPendingForSlot(slot: WorkerSlot, reason: string): void {
		for (const [id, op] of Array.from(this.pending.entries())) {
			if (op.slot === slot) {
				const cleaned = this.cleanupOp(id);
				cleaned?.reject(new Error(reason));
			}
		}
	}

	private pruneCrashTimestamps(now = Date.now()): void {
		this.crashTimestamps = this.crashTimestamps.filter((ts) => now - ts < RESPAWN_WINDOW_MS);
	}

	private ensureIdleSweep(): void {
		if (this.idleTimer !== null) return;
		this.idleTimer = setInterval(() => this.sweepIdleWorkers(), IDLE_SWEEP_INTERVAL_MS);
	}

	private stopIdleSweepIfEmpty(): void {
		if (this.pool.length === 0 && this.idleTimer !== null) {
			clearInterval(this.idleTimer);
			this.idleTimer = null;
		}
	}

	private sweepIdleWorkers(): void {
		const now = Date.now();
		const survivors: WorkerSlot[] = [];

		for (const slot of this.pool) {
			if (slot.busy === 0 && now - slot.lastCompletedAt >= this.idleShutdownMs) {
				slot.worker.terminate();
				recordDiagnostic('info', this.scope, 'Idle worker terminated');
			} else {
				survivors.push(slot);
			}
		}

		this.pool = survivors;
		if (this.pool.length === 0) {
			this.initPromise = null;
			this.stopIdleSweepIfEmpty();
		}
	}

	private handleSlotCrash(slot: WorkerSlot, reason: string): void {
		slot.worker.terminate();
		const idx = this.pool.indexOf(slot);
		if (idx >= 0) this.pool.splice(idx, 1);
		this.rejectPendingForSlot(slot, reason);

		const now = Date.now();
		this.pruneCrashTimestamps(now);
		this.crashTimestamps.push(now);

		recordDiagnostic('error', this.scope, reason, {
			respawnsLastMin: this.crashTimestamps.length,
			remainingWorkers: this.pool.length,
		});

		if (this.pool.length === 0) {
			this.initPromise = null;
			this.stopIdleSweepIfEmpty();
		}

		// Bounded auto-respawn: at most 3 respawns per rolling minute.
		if (this.crashTimestamps.length <= MAX_RESPAWNS_PER_MIN) {
			void this.initWorker()
				.then((replacement) => {
					this.pool.push(replacement);
					this.ensureIdleSweep();
					recordDiagnostic('info', this.scope, 'Worker respawned after crash', {
						activeWorkers: this.pool.length,
					});
				})
				.catch(() => {
					recordDiagnostic('warn', this.scope, 'Worker respawn failed');
				});
		} else {
			recordDiagnostic('warn', this.scope, 'Worker respawn limit reached');
		}
	}

	private createHandler() {
		return (e: MessageEvent<WorkerResponseMessage>) => {
			const data = e.data;
			if (!data) return;

			if (data.type === 'ready' || data.type === 'init-error') return;

			if (data.type === 'progress' && data.id !== undefined) {
				const op = this.pending.get(data.id);
				if (op && data.stage !== undefined && data.percent !== undefined) {
					op.onProgress?.(data.stage, data.percent);
				}
				return;
			}

			if (data.type === 'result' && data.id !== undefined) {
				const op = this.cleanupOp(data.id);
				if (op) {
					try {
						const result = this.config.transformResult(
							data.result ?? {},
							op.messageType,
						);
						op.resolve(result);
					} catch (err) {
						op.reject(err instanceof Error ? err : new Error(String(err)));
					}
				}
				return;
			}

			if (data.type === 'error' && data.id !== undefined) {
				const op = this.cleanupOp(data.id);
				op?.reject(new Error(data.message || 'Worker operation failed'));
			}
		};
	}

	// ── Init ──────────────────────────────────────────────────────────────

	private async initWorker(): Promise<WorkerSlot> {
		const basePath = getBasePath();
		const origin = typeof window !== 'undefined' ? window.location.origin : '';
		const wasmJsUrl = `${origin}${basePath}${this.config.wasmJsPath}`;
		const wasmBgUrl = `${origin}${basePath}${this.config.wasmBgPath}`;
		const wasmModule = await loadCompiledWasmModule(wasmBgUrl);

		return new Promise<WorkerSlot>((resolve, reject) => {
			try {
				const w = this.config.workerFactory();
				const slot: WorkerSlot = {
					worker: w,
					busy: 0,
					lastCompletedAt: Date.now(),
				};

				let settled = false;
				const cleanupInitListeners = () => {
					w.removeEventListener('message', onInit);
					clearTimeout(initTimeout);
				};

				const failInit = (reason: string) => {
					if (settled) return;
					settled = true;
					cleanupInitListeners();
					w.terminate();
					this.rejectPendingForSlot(slot, reason);
					reject(new Error(reason));
				};

				const onInit = (e: MessageEvent<WorkerResponseMessage>) => {
					if (e.data?.type !== 'ready' || settled) return;
					settled = true;
					cleanupInitListeners();
					w.onmessage = this.createHandler();
					w.onerror = () => this.handleSlotCrash(slot, 'Worker crashed');
					w.onmessageerror = () =>
						this.handleSlotCrash(slot, 'Worker message serialization error');
					resolve(slot);
				};

				const initTimeout = setTimeout(
					() => failInit('Worker init timed out'),
					INIT_TIMEOUT_MS,
				);

				w.onerror = () => failInit('Worker init failed');
				w.onmessageerror = () => failInit('Worker init message error');
				w.addEventListener('message', onInit);

				const baseInitMsg = {
					type: 'init',
					wasmJsUrl,
					wasmBgUrl,
					...this.config.extraInitPayload,
				};

				if (wasmModule) {
					try {
						w.postMessage({ ...baseInitMsg, wasmModule });
						return;
					} catch {
						// Structured cloning WebAssembly.Module unsupported — fall back to URL fetch
					}
				}
				w.postMessage(baseInitMsg);
			} catch (err) {
				reject(err instanceof Error ? err : new Error(String(err)));
			}
		});
	}

	/**
	 * Initialize the worker pool lazily.
	 * Safe to call multiple times — returns cached promise while pool is active.
	 */
	async init(): Promise<boolean> {
		if (this.initPromise) return this.initPromise;

		this.initPromise = (async () => {
			try {
				const size = computePoolSize(this.config.maxPoolSize ?? 4);
				const results = await Promise.allSettled(
					Array.from({ length: size }, () => this.initWorker()),
				);
				const fulfilled = results
					.filter(
						(r): r is PromiseFulfilledResult<WorkerSlot> => r.status === 'fulfilled',
					)
					.map((r) => r.value);
				const rejected = results.filter((r) => r.status === 'rejected');
				if (rejected.length > 0) {
					recordDiagnostic('warn', this.scope, 'Partial worker init failure', {
						failed: rejected.length,
						requested: size,
					});
				}
				if (fulfilled.length === 0) {
					recordDiagnostic('warn', this.scope, 'All workers failed to init');
					this.initPromise = null;
					return false;
				}
				this.pool = fulfilled;
				this.ensureIdleSweep();
				recordDiagnostic('info', this.scope, 'Worker pool ready', {
					activeWorkers: this.pool.length,
					targetSize: size,
				});
				return true;
			} catch {
				recordDiagnostic('error', this.scope, 'Worker pool init threw');
				this.initPromise = null;
				return false;
			}
		})();

		return this.initPromise;
	}

	// ── Pick least-busy worker ────────────────────────────────────────────

	private pickWorker(): WorkerSlot | null {
		const first = this.pool[0];
		if (!first) return null;
		let best = first;
		for (let i = 1; i < this.pool.length; i++) {
			const slot = this.pool[i];
			if (slot && slot.busy < best.busy) best = slot;
		}
		return best;
	}

	// ── Execute ───────────────────────────────────────────────────────────

	/**
	 * Execute an operation in a worker slot.
	 * Returns null if no workers are available (caller should fall back).
	 */
	async execute(
		payload: Record<string, unknown>,
		onProgress?: (stage: string, percent: number) => void,
		requestTimeoutMs?: number,
		transfer?: Transferable[],
		options?: ExecuteOptions,
	): Promise<TResult | null> {
		if (options?.signal?.aborted) {
			throw new DOMException('Cancelled', 'AbortError');
		}

		await (this.initPromise ?? this.init());

		if (options?.signal?.aborted) {
			throw new DOMException('Cancelled', 'AbortError');
		}

		const slot = this.pickWorker();
		if (!slot) return null;

		const messageType = options?.messageType ?? this.config.messageType;

		return new Promise<TResult>((resolve, reject) => {
			const id = ++this.nextId;
			slot.busy++;

			let timer: ReturnType<typeof setTimeout> | null = null;
			const timeoutMs = requestTimeoutMs ?? this.config.requestTimeoutMs;
			if (timeoutMs && timeoutMs > 0) {
				timer = setTimeout(() => {
					const op = this.cleanupOp(id);
					op?.reject(new Error(`Request timed out after ${timeoutMs}ms`));
				}, timeoutMs);
			}

			let abortCleanup: (() => void) | null = null;
			if (options?.signal) {
				const onAbort = () => this.cancel(id, false);
				options.signal.addEventListener('abort', onAbort, { once: true });
				abortCleanup = () => options.signal?.removeEventListener('abort', onAbort);
			}

			this.pending.set(id, {
				resolve,
				reject,
				onProgress,
				messageType,
				slot,
				timer,
				abortCleanup,
			});

			const msg = { type: messageType, id, ...payload };
			try {
				if (transfer && transfer.length > 0) {
					slot.worker.postMessage(msg, transfer);
				} else {
					slot.worker.postMessage(msg);
				}
			} catch (err) {
				const op = this.cleanupOp(id);
				op?.reject(err instanceof Error ? err : new Error(String(err)));
			}
		});
	}

	/**
	 * Cancel an in-flight operation. Cooperative cancel sends `{ type: 'cancel', id }`;
	 * `hard = true` terminates that worker slot and rejects its pending ops.
	 */
	cancel(id: number, hard = false): void {
		const op = this.pending.get(id);
		if (!op) return;

		const { slot } = op;
		if (hard) {
			slot.worker.terminate();
			const idx = this.pool.indexOf(slot);
			if (idx >= 0) this.pool.splice(idx, 1);
			this.rejectPendingForSlot(slot, 'Cancelled');
			if (this.pool.length === 0) {
				this.initPromise = null;
				this.stopIdleSweepIfEmpty();
			}
			return;
		}

		try {
			slot.worker.postMessage({ type: 'cancel', id });
		} catch {
			// Worker may already be terminating
		}
		const cleaned = this.cleanupOp(id);
		cleaned?.reject(new DOMException('Cancelled', 'AbortError'));
	}

	/** Return a lightweight diagnostics snapshot for the Diagnostics Drawer. */
	getStats(): WorkerPoolStats {
		this.pruneCrashTimestamps();
		return {
			scope: this.scope,
			activeWorkers: this.pool.length,
			busyOps: this.pending.size,
			targetSize: computePoolSize(this.config.maxPoolSize ?? 4),
			respawnsLastMinute: this.crashTimestamps.length,
			idleShutdownMs: this.idleShutdownMs,
		};
	}

	// ── Terminate ─────────────────────────────────────────────────────────

	/** Terminate all workers, clear timers, and reject pending operations. */
	terminate(): void {
		if (this.idleTimer !== null) {
			clearInterval(this.idleTimer);
			this.idleTimer = null;
		}
		for (const slot of this.pool) {
			slot.worker.terminate();
		}
		this.pool = [];
		this.initPromise = null;
		this.rejectAllPending('Workers terminated');
	}
}
