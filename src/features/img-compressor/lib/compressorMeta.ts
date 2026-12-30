// Pure, WebWorker-safe metadata helpers for image compression.

import {
	VALID_CONTENT_CLASSES,
	type AlphaClass,
	type CompressorConfig,
	type ContentClass,
	type ImageClassificationSummary,
	type PngEffort,
} from '@/features/img-compressor/types';

const VALID_ALPHA_CLASSES = new Set<AlphaClass>(['opaque', 'binary', 'soft']);

const COMPRESSOR_CONFIG_KEYS: readonly (keyof CompressorConfig)[] = [
	'quality',
	'format',
	'enableWasmOptimize',
	'optimizeStrength',
	'maxColors',
	'verifySsim',
	'targetSize',
	'targetMinSize',
	'maxDimension',
	'alphaZero',
	'ditherStrength',
	'pngEffort',
	'metadataPolicy',
	'denoisePng',
];

/** Resolve the effective CompressorConfig for a single queue item. */
export function resolveItemCompressorConfig(
	globalConfig: CompressorConfig,
	override?: Partial<CompressorConfig>,
): CompressorConfig {
	if (!override) return globalConfig;
	const merged: CompressorConfig = { ...globalConfig };
	for (const key of COMPRESSOR_CONFIG_KEYS) {
		const val = override[key];
		if (val !== undefined) {
			Object.assign(merged, { [key]: val });
		}
	}
	if (override.targetSize === 0 && override.targetMinSize === undefined) {
		merged.targetMinSize = 0;
	} else if (merged.targetSize > 0 && merged.targetMinSize > merged.targetSize) {
		merged.targetMinSize = merged.targetSize;
	}
	return merged;
}

/** True when any defined override field differs from the global CompressorConfig. */
export function hasCompressorOverride(
	globalConfig: CompressorConfig,
	override?: Partial<CompressorConfig>,
): boolean {
	if (!override) return false;
	for (const key of COMPRESSOR_CONFIG_KEYS) {
		const val = override[key];
		if (val !== undefined && val !== globalConfig[key]) return true;
	}
	return false;
}

/** Merge a patch onto an existing per-file override, pruning keys equal to globalConfig. */
export function mergeCompressorOverride(
	prev: Partial<CompressorConfig> | undefined,
	patch: Partial<CompressorConfig>,
	globalConfig: CompressorConfig,
): Partial<CompressorConfig> | undefined {
	const candidate: Partial<CompressorConfig> = { ...prev, ...patch };
	if (patch.targetSize === 0 && patch.targetMinSize === undefined) {
		candidate.targetMinSize = 0;
	}
	const next: Partial<CompressorConfig> = {};
	let hasAny = false;
	for (const key of COMPRESSOR_CONFIG_KEYS) {
		const val = candidate[key];
		if (val !== undefined && val !== globalConfig[key]) {
			Object.assign(next, { [key]: val });
			hasAny = true;
		}
	}
	return hasAny ? next : undefined;
}

/** Return only the fields that changed between two CompressorConfig snapshots. */
export function diffCompressorConfig(
	base: CompressorConfig,
	next: CompressorConfig,
): Partial<CompressorConfig> {
	const patch: Partial<CompressorConfig> = {};
	for (const key of COMPRESSOR_CONFIG_KEYS) {
		if (base[key] !== next[key]) {
			Object.assign(patch, { [key]: next[key] });
		}
	}
	return patch;
}

/** Structural equality check for two resolved CompressorConfig objects. */
export function areCompressorConfigsEqual(a: CompressorConfig, b: CompressorConfig): boolean {
	return COMPRESSOR_CONFIG_KEYS.every((key) => a[key] === b[key]);
}

export const CONTENT_CLASS_LABELS: Record<ContentClass, string> = {
	PHOTO_CLEAN: 'Photo',
	PHOTO_NOISY: 'Noisy Photo',
	SCREENSHOT_TEXT: 'Screenshot',
	UI_GRAPHIC_ALPHA: 'UI Alpha',
	ICON_LOGO_FLAT: 'Icon / Logo',
	GRADIENT_ART: 'Gradient Art',
	DOCUMENT_SCAN: 'Document Scan',
};

export const PNG_EFFORT_LABELS: Record<PngEffort, string> = {
	0: 'Fast',
	1: 'Balanced',
	2: 'Max',
};

export const COMPRESSOR_FORMAT_LABELS: Record<CompressorConfig['format'], string> = {
	jpeg: 'JPEG',
	png: 'PNG',
	webp: 'WebP',
};

export function formatCompressorSummary(config: CompressorConfig): string {
	const parts = [COMPRESSOR_FORMAT_LABELS[config.format]];
	if (config.format === 'png') {
		parts.push(config.maxColors > 0 ? `${config.maxColors} colors` : 'Lossless');
		parts.push(PNG_EFFORT_LABELS[config.pngEffort]);
	} else if (config.targetSize > 0) {
		const targetLabel =
			config.targetSize >= 1024 * 1024
				? `${(config.targetSize / (1024 * 1024)).toFixed(config.targetSize % (1024 * 1024) === 0 ? 0 : 1)} MB`
				: `${Math.round(config.targetSize / 1024)} KB`;
		parts.push(`≤${targetLabel}`);
	} else {
		parts.push(`${Math.round(config.quality * 100)}%`);
	}
	if (config.maxDimension > 0) {
		parts.push(`${config.maxDimension}px`);
	}
	return parts.join(' · ');
}

export function estimateCompressedSize(originalSize: number, config: CompressorConfig): number {
	const FORMAT_RATIO: Record<string, number> = { jpeg: 0.3, webp: 0.25, png: 0.85 };
	const baseRatio = FORMAT_RATIO[config.format] ?? 0.5;

	if (config.format === 'png') {
		const quantRatio = config.maxColors > 0 ? Math.max(0.28, config.maxColors / 256) : 0.85;
		const denoiseFactor = config.denoisePng ? 1 - config.optimizeStrength * 0.08 : 1;
		return Math.max(Math.round(originalSize * baseRatio * quantRatio * denoiseFactor), 1024);
	}

	const qualityFactor = 0.15 + config.quality * 0.85;
	let estimated = originalSize * baseRatio * qualityFactor;
	if (config.enableWasmOptimize) estimated *= 1 - config.optimizeStrength * 0.15;
	if (config.maxDimension > 0) {
		const assumedDim = Math.sqrt(originalSize / 3);
		if (assumedDim > config.maxDimension) {
			const scale = config.maxDimension / assumedDim;
			estimated *= scale * scale;
		}
	}
	if (config.targetSize > 0) estimated = Math.min(estimated, config.targetSize);
	return Math.max(Math.round(estimated), 1024);
}

/** Parse JSON returned by `wasm/compressor`'s `classify_image()`. */
export function parseClassificationJson(raw: string): ImageClassificationSummary | undefined {
	if (!raw) return undefined;
	try {
		const parsed: unknown = JSON.parse(raw);
		if (typeof parsed !== 'object' || parsed === null) return undefined;
		const rec = parsed as Record<string, unknown>;
		const cls = rec.content_class;
		if (typeof cls !== 'string' || !VALID_CONTENT_CLASSES.has(cls as ContentClass)) {
			return undefined;
		}
		const alphaClass =
			typeof rec.alpha_class === 'string' &&
			VALID_ALPHA_CLASSES.has(rec.alpha_class as AlphaClass)
				? (rec.alpha_class as AlphaClass)
				: undefined;
		return {
			contentClass: cls as ContentClass,
			alphaClass,
			isGrayscale: typeof rec.is_grayscale === 'boolean' ? rec.is_grayscale : undefined,
			noiseSigma:
				typeof rec.noise_sigma === 'number' && Number.isFinite(rec.noise_sigma)
					? rec.noise_sigma
					: undefined,
			recommendedMaxColors:
				typeof rec.recommended_max_colors === 'number' &&
				Number.isFinite(rec.recommended_max_colors)
					? rec.recommended_max_colors
					: undefined,
			recommendedDenoise:
				typeof rec.recommended_denoise === 'boolean' ? rec.recommended_denoise : undefined,
		};
	} catch {
		return undefined;
	}
}
