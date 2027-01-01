// ═══════════════════════════════════════════════════════════════════
// Pure helpers for BG Remover v3 (zero React / DOM dependencies).
// Shared across hooks, components, and unit tests.
// ═══════════════════════════════════════════════════════════════════

import {
	MODE_INFO,
	MODEL_INFO,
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
import { getModelCacheKey, getModelSpec } from './modelRegistry';

export interface CacheMetaEntry {
	key: string;
	size: number;
}

const VALID_MODES = new Set<RemovalMode>([
	'auto',
	'soft-alpha',
	'instant',
	'u2netp',
	'modnet',
	'birefnet_lite',
	'studio',
]);
const VALID_BACKDROPS = new Set<PreviewBackdrop>(['checker', 'black', 'white', 'red']);
const LEGACY_MODE_MAP: Readonly<Record<string, RemovalMode>> = {
	isnet_quint8: 'u2netp',
	isnet_fp16: 'modnet',
	isnet: 'birefnet_lite',
};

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

/** Maps removed legacy `isnet*` IDs from persisted storage to their permissive replacements. */
export function migrateLegacyMode(value: unknown): RemovalMode | null {
	if (isRemovalMode(value)) return value;
	if (typeof value === 'string') {
		return LEGACY_MODE_MAP[value] ?? null;
	}
	return null;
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
		protectInteriorWhites:
			typeof raw?.protectInteriorWhites === 'boolean'
				? raw.protectInteriorWhites
				: defaults.protectInteriorWhites,
	};
}

export function sanitizeBgModePrefs(raw: Partial<BgModePrefs>, defaults: BgModePrefs): BgModePrefs {
	const migrated = migrateLegacyMode(raw.mode);
	return {
		mode: migrated ?? defaults.mode,
		device: raw.device === 'cpu' || raw.device === 'gpu' ? raw.device : defaults.device,
	};
}

/**
 * Parses `analyze_backdrop` Float32Array `[mode, whiteFraction, borderMad, bgR, bgG, bgB]`.
 * WASM returns `bg_rgb` normalized in `[0.0, 1.0]`, so we scale by `255` before rounding.
 */
export function parseBackdropAnalysis(raw: ArrayLike<number> | null | undefined): BackdropAnalysis {
	if (!raw || raw.length < 6) {
		return { mode: 2, whiteFraction: 0, borderMad: 0, bgColor: [0, 0, 0] };
	}
	const rawMode = raw[0];
	const roundedMode =
		typeof rawMode === 'number' && Number.isFinite(rawMode) ? Math.round(rawMode) : 2;
	const mode = roundedMode === 0 || roundedMode === 1 ? roundedMode : 2;
	const borderMad = raw[2];
	const toByte = (v: unknown) =>
		typeof v === 'number' && Number.isFinite(v) ? clampInt(v * 255, 0, 255, 0) : 0;
	return {
		mode,
		whiteFraction: clampFinite(raw[1], 0, 1, 0),
		borderMad:
			typeof borderMad === 'number' && Number.isFinite(borderMad)
				? Math.max(0, borderMad)
				: 0,
		bgColor: [toByte(raw[3]), toByte(raw[4]), toByte(raw[5])],
	};
}

/**
 * Auto Router v2 for AI fallback when a photo has a busy backdrop.
 * - Prefers cached `birefnet_lite` when WebGPU is available (best quality, already local).
 * - Uses cached `modnet` for portraits or cached `u2netp` otherwise.
 * - On cold cache: picks `modnet` for portrait hints, else `u2netp` (4.4 MiB fast download).
 */
export function pickAutoAiModel(
	webGpuAvailable: boolean,
	cachedModes: Partial<Record<ModelType, boolean>>,
	portraitHint = false,
): Exclude<ModelType, 'ben2'> {
	if (webGpuAvailable && cachedModes.birefnet_lite) return 'birefnet_lite';
	if (portraitHint && cachedModes.modnet) return 'modnet';
	if (cachedModes.modnet) return 'modnet';
	if (cachedModes.u2netp) return 'u2netp';
	return portraitHint ? 'modnet' : 'u2netp';
}

export function formatAutoDecision(resolvedMode: ResolvedRemovalMode): string {
	if (resolvedMode === 'soft-alpha') {
		return 'Auto → Soft Alpha (white/art backdrop · 0 MB)';
	}
	if (resolvedMode === 'instant') {
		return 'Auto → Instant (studio/chroma backdrop · 0 MB)';
	}
	if (resolvedMode === 'studio') {
		const meta = MODE_INFO.studio;
		return `Auto → ${meta.name} (photo backdrop · ${meta.size})`;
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
		guideEps: clampFinite(raw?.guideEps, 1e-6, 0.5, defaults.guideEps),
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
 * Checks whether a removal mode's pinned ONNX payload is cached in `model_meta` entries.
 * Local 0-MB modes require zero downloads and are always ready.
 * AI modes require an exact cache key match with the verified LFS byte length.
 */
export function isModelCachedInMeta(
	entries: readonly CacheMetaEntry[],
	mode: RemovalMode | ModelType,
): boolean {
	if (mode === 'auto' || mode === 'soft-alpha' || mode === 'instant') return true;
	if (mode === 'studio') {
		return (
			isModelCachedInMeta(entries, 'birefnet_lite') && isModelCachedInMeta(entries, 'ben2')
		);
	}
	const expectedKey = getModelCacheKey(mode);
	const expectedSize = getModelSpec(mode).sizeBytes;
	return entries.some((entry) => entry.key === expectedKey && entry.size === expectedSize);
}

export function formatModeDownloadHint(
	mode: RemovalMode,
	device: DeviceType,
	cached: boolean,
): string {
	if (mode === 'auto') return '0 MB local (uses AI only for complex photos)';
	if (mode === 'soft-alpha' || mode === 'instant') return '0 MB · Instant local';
	if (mode === 'studio') {
		const meta = MODE_INFO.studio;
		if (cached) return `Cached locally · ${meta.license}`;
		return `${meta.size} (${meta.license}) + ${ORT_RUNTIME_INFO[device].size} runtime`;
	}
	const meta = MODEL_INFO[mode];
	if (cached) return `Cached locally · ${meta.license}`;
	return `${meta.size} (${meta.license}) + ${ORT_RUNTIME_INFO[device].size} runtime`;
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
	if (device === 'cpu') return 'Loading model into CPU WASM...';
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
