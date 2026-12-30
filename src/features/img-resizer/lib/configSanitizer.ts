/**
 * Pure Resizer v2 config sanitization and crop-invalidation rules.
 *
 * Kept React-free so unit tests verify v1 -> v2 backwards compatibility directly.
 */

import type { CropMode, ResizerConfig, ResizeFilter, ResizeFit, ResizeMethod } from '../types';
import { PLATFORM_PACKS, RESIZE_PRESETS, CAROUSEL_PRESET_IDS } from './resizePresets';

export const RESIZER_CONFIG_STORAGE_KEY = 'picedit:resizer-config:v1';

const VALID_METHODS = new Set<ResizeMethod>([
	'dimensions',
	'percentage',
	'preset',
	'pack',
	'carousel',
]);

const VALID_FITS = new Set<ResizeFit>([
	'contain',
	'cover',
	'stretch',
	'contain-blur',
	'contain-gradient',
	'contain-mirror',
	'contain-solid',
]);

const VALID_OUTPUT_FORMATS = new Set<ResizerConfig['outputFormat']>([
	'preserve',
	'jpeg',
	'png',
	'webp',
]);

const VALID_FILTERS = new Set<ResizeFilter>([0, 1, 2, 3]);
const VALID_CROP_MODES = new Set<CropMode>(['auto', 'center', 'pin']);
const VALID_PRESET_IDS = new Set(RESIZE_PRESETS.map((p) => p.id));
const VALID_PACK_IDS = new Set([...PLATFORM_PACKS.map((p) => p.id), 'custom']);
const VALID_CAROUSEL_IDS = new Set(CAROUSEL_PRESET_IDS);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
	return Math.max(min, Math.min(max, Math.round(value)));
}

function clampFloat(value: unknown, min: number, max: number, fallback: number): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
	return Math.max(min, Math.min(max, value));
}

/**
 * Sanitize persisted or partial ResizerConfig (supports legacy v1 records cleanly).
 */
export function sanitizeResizerConfig(
	raw: Partial<ResizerConfig>,
	defaults: ResizerConfig,
): ResizerConfig {
	const targetMaxKB = clampInt(raw.targetMaxKB, 0, 51200, defaults.targetMaxKB);
	const rawMinKB = clampInt(raw.targetMinKB, 0, 51200, defaults.targetMinKB);
	const targetMinKB = targetMaxKB > 0 ? Math.min(rawMinKB, targetMaxKB) : 0;

	const packPresetIds = Array.isArray(raw.packPresetIds)
		? raw.packPresetIds.filter(
				(id): id is string => typeof id === 'string' && VALID_PRESET_IDS.has(id),
			)
		: defaults.packPresetIds;

	return {
		method:
			typeof raw.method === 'string' && VALID_METHODS.has(raw.method as ResizeMethod)
				? (raw.method as ResizeMethod)
				: defaults.method,
		width: clampInt(raw.width, 1, 16384, defaults.width),
		height: clampInt(raw.height, 1, 16384, defaults.height),
		lockAspectRatio:
			typeof raw.lockAspectRatio === 'boolean'
				? raw.lockAspectRatio
				: defaults.lockAspectRatio,
		percentage: clampInt(raw.percentage, 1, 500, defaults.percentage),
		presetId:
			typeof raw.presetId === 'string' &&
			(raw.presetId === '' || VALID_PRESET_IDS.has(raw.presetId))
				? raw.presetId
				: defaults.presetId,
		fit:
			typeof raw.fit === 'string' && VALID_FITS.has(raw.fit as ResizeFit)
				? (raw.fit as ResizeFit)
				: defaults.fit,
		outputFormat:
			typeof raw.outputFormat === 'string' &&
			VALID_OUTPUT_FORMATS.has(raw.outputFormat as ResizerConfig['outputFormat'])
				? (raw.outputFormat as ResizerConfig['outputFormat'])
				: defaults.outputFormat,
		quality: clampFloat(raw.quality, 0.1, 1, defaults.quality),
		filter:
			typeof raw.filter === 'number' && VALID_FILTERS.has(raw.filter as ResizeFilter)
				? (raw.filter as ResizeFilter)
				: defaults.filter,
		autoSharpen: typeof raw.autoSharpen === 'boolean' ? raw.autoSharpen : defaults.autoSharpen,
		cropMode:
			typeof raw.cropMode === 'string' && VALID_CROP_MODES.has(raw.cropMode as CropMode)
				? (raw.cropMode as CropMode)
				: defaults.cropMode,
		fillColor:
			typeof raw.fillColor === 'string' && HEX_COLOR_RE.test(raw.fillColor)
				? raw.fillColor
				: defaults.fillColor,
		targetMaxKB,
		targetMinKB,
		filenameTemplate:
			typeof raw.filenameTemplate === 'string' && raw.filenameTemplate.trim().length > 0
				? raw.filenameTemplate.slice(0, 120)
				: defaults.filenameTemplate,
		packId:
			typeof raw.packId === 'string' && VALID_PACK_IDS.has(raw.packId)
				? raw.packId
				: defaults.packId,
		packPresetIds: packPresetIds.length > 0 ? packPresetIds : defaults.packPresetIds,
		carouselPresetId:
			typeof raw.carouselPresetId === 'string' && VALID_CAROUSEL_IDS.has(raw.carouselPresetId)
				? raw.carouselPresetId
				: defaults.carouselPresetId,
		carouselSlides: clampInt(raw.carouselSlides, 2, 10, defaults.carouselSlides),
	};
}

/**
 * Return true if an item carries at least one per-file config override key.
 */
export function hasItemOverride(override?: Partial<ResizerConfig>): boolean {
	if (!override) return false;
	return Object.keys(override).length > 0;
}

/**
 * Resolve effective per-file config by merging an optional partial override
 * on top of the global config. Returns `globalConfig` directly when unoverridden.
 */
export function resolveItemResizerConfig(
	globalConfig: ResizerConfig,
	override?: Partial<ResizerConfig>,
): ResizerConfig {
	if (!override || Object.keys(override).length === 0) return globalConfig;
	return sanitizeResizerConfig({ ...globalConfig, ...override }, globalConfig);
}

/**
 * Return true only when geometry-defining settings changed.
 * Non-geometry tweaks (quality, outputFormat, filter, autoSharpen, filenameTemplate,
 * targetMaxKB, targetMinKB, fillColor, cropMode) NEVER wipe manual per-image crops!
 */
export function shouldClearManualCrops(prev: ResizerConfig, next: ResizerConfig): boolean {
	return (
		prev.method !== next.method ||
		prev.width !== next.width ||
		prev.height !== next.height ||
		prev.lockAspectRatio !== next.lockAspectRatio ||
		prev.percentage !== next.percentage ||
		prev.presetId !== next.presetId ||
		prev.fit !== next.fit ||
		prev.carouselPresetId !== next.carouselPresetId ||
		prev.carouselSlides !== next.carouselSlides
	);
}
