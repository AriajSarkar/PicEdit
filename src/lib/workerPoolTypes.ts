// ═══════════════════════════════════════════════════════════════════
// PicEdit — Worker Pool Types & Sizing Helpers
// ═══════════════════════════════════════════════════════════════════

export interface WorkerPoolConfig<TResult> {
	/** Factory function to create a new Worker instance */
	workerFactory: () => Worker;
	/** WASM JS loader URL (relative to origin + basePath) */
	wasmJsPath: string;
	/** WASM binary URL (relative to origin + basePath) */
	wasmBgPath: string;
	/** Default message type string sent to the worker (e.g. 'compress', 'resize') */
	messageType: string;
	/** Transform raw worker result data into the typed result */
	transformResult: (data: Record<string, unknown>, messageType: string) => TResult;
	/** Optional per-request timeout in milliseconds (0 = no timeout) */
	requestTimeoutMs?: number | undefined;
	/** Optional extra payload fields to include in the init message */
	extraInitPayload?: Record<string, unknown> | undefined;
	/** Optional upper cap for worker pool size (defaults to 4) */
	maxPoolSize?: number | undefined;
	/** Optional idle shutdown window in ms (defaults to 60s desktop / 25s mobile) */
	idleShutdownMs?: number | undefined;
	/** Optional diagnostics scope label */
	scope?: string | undefined;
}

export interface ExecuteOptions {
	messageType?: string | undefined;
	signal?: AbortSignal | undefined;
}

export interface WorkerPoolStats {
	scope: string;
	activeWorkers: number;
	busyOps: number;
	targetSize: number;
	respawnsLastMinute: number;
	idleShutdownMs: number;
}

export const DESKTOP_IDLE_SHUTDOWN_MS = 60_000;
export const MOBILE_IDLE_SHUTDOWN_MS = 25_000;
export const IDLE_SWEEP_INTERVAL_MS = 10_000;
export const MAX_RESPAWNS_PER_MIN = 3;
export const RESPAWN_WINDOW_MS = 60_000;
export const INIT_TIMEOUT_MS = 10_000;

function isMobileNavigator(): boolean {
	if (typeof navigator === 'undefined') return false;
	return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

/**
 * Compute a safe worker pool size clamped for mobile and low-memory devices.
 */
export function computePoolSize(maxCap = 4): number {
	if (typeof navigator === 'undefined') return 1;
	const cores = navigator.hardwareConcurrency ?? 2;
	const memGb = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
	const isMobile = isMobileNavigator();
	if (memGb !== undefined && memGb <= 2) return 1;
	if (isMobile) return Math.min(Math.max(cores - 1, 1), 2);
	if (memGb !== undefined && memGb <= 4) return Math.min(cores, 2);
	return Math.min(Math.max(cores - 1, 1), maxCap);
}

/** Return idle shutdown threshold in ms (25s mobile / 60s desktop). */
export function getIdleShutdownMs(): number {
	return isMobileNavigator() ? MOBILE_IDLE_SHUTDOWN_MS : DESKTOP_IDLE_SHUTDOWN_MS;
}
