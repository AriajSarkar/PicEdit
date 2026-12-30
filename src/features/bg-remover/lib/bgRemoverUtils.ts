// ═══════════════════════════════════════════════════════════════════
// Pure helpers for BG Remover v2 (zero React / DOM dependencies).
// Shared across hooks, components, and unit tests.
// ═══════════════════════════════════════════════════════════════════

import {
	MODEL_INFO,
	MODE_INFO,
	ORT_RUNTIME_INFO,
	type BackdropAnalysis,
	type BgModePrefs,
	type BgProcessingPrefs,
	type ClassicCutoutConfig,
	type DeviceType,
	type LockMaskValue,
	type ModelType,
	type PreviewBackdrop,
	type RefinementConfig,
	type RemovalMode,
	type ResolvedRemovalMode,
	type SoftAlphaBgMode,
	type SoftAlphaConfig,
	type WandConfig,
	type WebGpuStatus,
} from '../types';

export interface CacheMetaEntry {
	key: string;
	size: number;
}

const VALID_MODES = new Set<RemovalMode>([
	'auto',
	'soft-alpha',
	'instant',
	'isnet_quint8',
	'isnet_fp16',
	'isnet',
]);
const VALID_BACKDROPS = new Set<PreviewBackdrop>(['checker', 'black', 'white', 'red']);
const AI_PREFERENCE_ORDER: readonly ModelType[] = ['isnet', 'isnet_fp16', 'isnet_quint8'];

function clampFinite(value: unknown, min: number, max: number, fallback: number): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
	return Math.max(min, Math.min(max, value));
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
	return Math.round(clampFinite(value, min, max, fallback));
}

export function isRemovalMode(value: unknown): value is RemovalMode {
	return typeof value === 'string' && VALID_MODES.has(value as RemovalMode);
}

export function sanitizeClassicConfig(
	raw: Partial<ClassicCutoutConfig> | undefined,
	defaults: ClassicCutoutConfig,
): ClassicCutoutConfig {
	return {
		tolerance: clampFinite(raw?.tolerance, 0, 100, defaults.tolerance),
		softness: clampFinite(raw?.softness, 0, 60, defaults.softness),
		removeHoles: typeof raw?.removeHoles === 'boolean' ? raw.removeHoles : defaults.removeHoles,
		despillStrength: clampFinite(raw?.despillStrength, 0, 1, defaults.despillStrength),
	};
}

export function sanitizeSoftAlphaConfig(
	raw: Partial<SoftAlphaConfig> | undefined,
	defaults: SoftAlphaConfig,
): SoftAlphaConfig {
	const bgMode: SoftAlphaBgMode =
		raw?.bgMode === 0 || raw?.bgMode === 1 || raw?.bgMode === 2 ? raw.bgMode : defaults.bgMode;
	return {
		tolerance: clampFinite(raw?.tolerance, 0, 100, defaults.tolerance),
		softness: clampFinite(raw?.softness, 0, 60, defaults.softness),
		bgMode,
	};
}

export function sanitizeBgModePrefs(raw: Partial<BgModePrefs>, defaults: BgModePrefs): BgModePrefs {
	return {
		mode: isRemovalMode(raw.mode) ? raw.mode : defaults.mode,
		device: raw.device === 'cpu' || raw.device === 'gpu' ? raw.device : defaults.device,
	};
}

export function parseBackdropAnalysis(raw: ArrayLike<number> | null | undefined): BackdropAnalysis {
	if (!raw || raw.length < 6) {
		return { mode: 2, whiteFraction: 0, borderMad: 0, bgColor: [0, 0, 0] };
	}
	const rawMode = raw[0];
	const roundedMode =
		typeof rawMode === 'number' && Number.isFinite(rawMode) ? Math.round(rawMode) : 2;
	const mode = roundedMode === 0 || roundedMode === 1 ? roundedMode : 2;
	const borderMad = raw[2];
	return {
		mode,
		whiteFraction: clampFinite(raw[1], 0, 1, 0),
		borderMad:
			typeof borderMad === 'number' && Number.isFinite(borderMad)
				? Math.max(0, borderMad)
				: 0,
		bgColor: [
			clampInt(raw[3], 0, 255, 0),
			clampInt(raw[4], 0, 255, 0),
			clampInt(raw[5], 0, 255, 0),
		],
	};
}

export function pickPreferredAiModel(cachedModes: Partial<Record<ModelType, boolean>>): ModelType {
	for (const candidate of AI_PREFERENCE_ORDER) {
		if (cachedModes[candidate]) return candidate;
	}
	return 'isnet_quint8';
}

export function formatAutoDecision(resolvedMode: ResolvedRemovalMode): string {
	if (resolvedMode === 'soft-alpha') {
		return 'Auto → Soft Alpha (white/art backdrop · 0 MB)';
	}
	if (resolvedMode === 'instant') {
		return 'Auto → Instant (studio/chroma backdrop · 0 MB)';
	}
	const meta = MODEL_INFO[resolvedMode];
	return `Auto → ${meta.name} (photo backdrop · ${meta.size})`;
}

export function sanitizeRefinementConfig(
	raw: Partial<RefinementConfig> | undefined,
	defaults: RefinementConfig,
): RefinementConfig {
	return {
		guideRadius: clampInt(raw?.guideRadius, 0, 24, defaults.guideRadius),
		guideEps: clampFinite(raw?.guideEps, 1e-5, 0.5, defaults.guideEps),
		featherRadius: clampInt(raw?.featherRadius, 0, 5, defaults.featherRadius),
		chokePx: clampInt(raw?.chokePx, -5, 5, defaults.chokePx),
		decontamStrength: clampFinite(raw?.decontamStrength, 0, 1, defaults.decontamStrength),
		hardEdgeLogo:
			typeof raw?.hardEdgeLogo === 'boolean' ? raw.hardEdgeLogo : defaults.hardEdgeLogo,
		edgeThreshold: clampInt(raw?.edgeThreshold, 1, 255, defaults.edgeThreshold),
		useSharedMatting:
			typeof raw?.useSharedMatting === 'boolean'
				? raw.useSharedMatting
				: defaults.useSharedMatting,
		enablePreProcess:
			typeof raw?.enablePreProcess === 'boolean'
				? raw.enablePreProcess
				: defaults.enablePreProcess,
	};
}

export function sanitizeWandConfig(
	raw: Partial<WandConfig> | undefined,
	defaults: WandConfig,
): WandConfig {
	return {
		tolerance: clampFinite(raw?.tolerance, 0, 100, defaults.tolerance),
		softness: clampFinite(raw?.softness, 0, 60, defaults.softness),
		contiguous: typeof raw?.contiguous === 'boolean' ? raw.contiguous : defaults.contiguous,
	};
}

export function sanitizeBgProcessingPrefs(
	raw: Partial<BgProcessingPrefs>,
	defaults: BgProcessingPrefs,
): BgProcessingPrefs {
	return {
		classic: sanitizeClassicConfig(raw.classic, defaults.classic),
		softAlpha: sanitizeSoftAlphaConfig(raw.softAlpha, defaults.softAlpha),
		refinement: sanitizeRefinementConfig(raw.refinement, defaults.refinement),
		wand: sanitizeWandConfig(raw.wand, defaults.wand),
		previewBackdrop:
			typeof raw.previewBackdrop === 'string' &&
			VALID_BACKDROPS.has(raw.previewBackdrop as PreviewBackdrop)
				? (raw.previewBackdrop as PreviewBackdrop)
				: defaults.previewBackdrop,
	};
}

/**
 * Checks whether a removal mode's payload is cached in `model_meta` entries.
 * Local 0-MB modes require zero downloads and are always ready.
 * AI modes require both first and last sentinel chunks with positive byte size
 * so interrupted downloads are never misreported as cached.
 */
export function isModelCachedInMeta(
	entries: readonly CacheMetaEntry[],
	mode: RemovalMode,
): boolean {
	if (mode === 'auto' || mode === 'soft-alpha' || mode === 'instant') return true;
	const [firstHash, lastHash] = MODEL_INFO[mode].cacheSentinels;
	let hasFirst = false;
	let hasLast = false;
	for (const entry of entries) {
		if (entry.size <= 0) continue;
		if (!hasFirst && entry.key.includes(firstHash)) hasFirst = true;
		if (!hasLast && entry.key.includes(lastHash)) hasLast = true;
		if (hasFirst && hasLast) return true;
	}
	return false;
}

export function formatModeDownloadHint(
	mode: RemovalMode,
	device: DeviceType,
	cached: boolean,
): string {
	if (mode === 'auto') return '0 MB local (uses AI only for complex photos)';
	if (mode === 'soft-alpha' || mode === 'instant') return '0 MB · Instant local';
	if (cached) return 'Cached locally';
	return `${MODE_INFO[mode].size} + ${ORT_RUNTIME_INFO[device].size} runtime`;
}

/** Clamps live download percentage to [0, 99] while still transferring bytes. */
export function computeDownloadPercent(bytesLoaded: number, bytesTotal: number): number {
	if (!Number.isFinite(bytesLoaded) || !Number.isFinite(bytesTotal) || bytesTotal <= 0) {
		return 0;
	}
	return Math.max(0, Math.min(99, Math.round((bytesLoaded / bytesTotal) * 100)));
}

/** Formats remaining download time from bytes left and smoothed bytes/sec. */
export function formatDownloadEta(remainingBytes: number, speedBytesPerSec: number): string {
	if (
		!Number.isFinite(remainingBytes) ||
		!Number.isFinite(speedBytesPerSec) ||
		remainingBytes <= 0 ||
		speedBytesPerSec <= 0
	) {
		return '';
	}
	const seconds = Math.max(1, Math.ceil(remainingBytes / speedBytesPerSec));
	if (seconds < 60) return `~${seconds}s left`;
	const minutes = Math.floor(seconds / 60);
	const remSec = seconds % 60;
	return remSec === 0 ? `~${minutes}m left` : `~${minutes}m ${remSec}s left`;
}

/** Returns an honest model load status string matching actual WebGPU availability. */
export function getInferenceLoadMessage(device: DeviceType, webGpuStatus: WebGpuStatus): string {
	if (device === 'cpu') return 'Loading model into CPU...';
	if (webGpuStatus === 'unavailable') {
		return 'WebGPU unavailable — running on WASM CPU fallback...';
	}
	if (webGpuStatus === 'checking') return 'Loading model (checking WebGPU)...';
	return 'Loading model into WebGPU...';
}

/**
 * Stamps a circular lock value onto `lockMask` (length `width * height`).
 * Returns the sparse changed indices and their previous values so undo stays O(brush_area).
 */
export function applyLockBrushDelta(
	lockMask: Uint8Array,
	width: number,
	height: number,
	cx: number,
	cy: number,
	radius: number,
	value: LockMaskValue,
): { indices: number[]; prevValues: number[] } {
	const indices: number[] = [];
	const prevValues: number[] = [];
	if (width <= 0 || height <= 0 || lockMask.length !== width * height || radius <= 0) {
		return { indices, prevValues };
	}

	const r = Math.max(1, Math.round(radius));
	const rSq = r * r;
	const minX = Math.max(0, Math.floor(cx - r));
	const maxX = Math.min(width - 1, Math.ceil(cx + r));
	const minY = Math.max(0, Math.floor(cy - r));
	const maxY = Math.min(height - 1, Math.ceil(cy + r));

	for (let y = minY; y <= maxY; y++) {
		const dy = y - cy;
		const row = y * width;
		for (let x = minX; x <= maxX; x++) {
			const dx = x - cx;
			if (dx * dx + dy * dy > rSq) continue;
			const idx = row + x;
			const prev = lockMask[idx] ?? 0;
			if (prev !== value) {
				indices.push(idx);
				prevValues.push(prev);
				lockMask[idx] = value;
			}
		}
	}

	return { indices, prevValues };
}

/**
 * Writes `lock_bg (1)` into `lockMask` wherever `wandRgba` alpha falls below `alphaThreshold`.
 * Leaves explicit `lock_fg (2)` pixels untouched when `preserveKeep` is true.
 */
export function mergeWandIntoLockMask(
	lockMask: Uint8Array,
	wandRgba: Uint8Array,
	alphaThreshold = 128,
	preserveKeep = true,
): { indices: number[]; prevValues: number[] } {
	const indices: number[] = [];
	const prevValues: number[] = [];
	const npx = lockMask.length;
	if (wandRgba.length !== npx * 4) return { indices, prevValues };

	for (let i = 0; i < npx; i++) {
		const alpha = wandRgba[i * 4 + 3] ?? 255;
		if (alpha >= alphaThreshold) continue;
		const prev = lockMask[i] ?? 0;
		if (preserveKeep && prev === 2) continue;
		if (prev !== 1) {
			indices.push(i);
			prevValues.push(prev);
			lockMask[i] = 1;
		}
	}

	return { indices, prevValues };
}

/**
 * Maps a canvas-local pointer position to clamped native image coordinates
 * under `object-contain` fitting. Returns `null` when the pointer is in the letterbox margin.
 */
export function mapContainedPointToImage(
	localX: number,
	localY: number,
	boxW: number,
	boxH: number,
	imgW: number,
	imgH: number,
): { x: number; y: number } | null {
	if (boxW <= 0 || boxH <= 0 || imgW <= 0 || imgH <= 0) return null;
	const scale = Math.min(boxW / imgW, boxH / imgH);
	const dw = imgW * scale;
	const dh = imgH * scale;
	const dx = (boxW - dw) / 2;
	const dy = (boxH - dh) / 2;

	if (localX < dx || localX > dx + dw || localY < dy || localY > dy + dh) {
		return null;
	}

	return {
		x: Math.max(0, Math.min(imgW - 1, Math.floor(((localX - dx) / dw) * imgW))),
		y: Math.max(0, Math.min(imgH - 1, Math.floor(((localY - dy) / dh) * imgH))),
	};
}

/** Counts pixels pinned to keep (2) or erase (1). */
export function countLockedPixels(lockMask: Uint8Array | null): number {
	if (!lockMask) return 0;
	let count = 0;
	for (let i = 0; i < lockMask.length; i++) {
		if (lockMask[i] !== 0) count++;
	}
	return count;
}

/** Returns true when `post_process_v2` adds work on top of `classic_remove_bg`. */
export function shouldRefineClassicOutput(
	refinement: RefinementConfig,
	hasLocks: boolean,
): boolean {
	return (
		hasLocks ||
		refinement.featherRadius > 0 ||
		refinement.chokePx !== 0 ||
		refinement.hardEdgeLogo ||
		refinement.useSharedMatting
	);
}

/** Returns true when `post_process_v2` adds work on top of `soft_alpha_remove_bg`. */
export function shouldRefineSoftAlphaOutput(
	refinement: RefinementConfig,
	hasLocks: boolean,
): boolean {
	return (
		hasLocks ||
		refinement.chokePx !== 0 ||
		refinement.hardEdgeLogo ||
		refinement.useSharedMatting
	);
}
