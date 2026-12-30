// Compressor-specific types and persisted config sanitization

export type ContentClass =
	| 'PHOTO_CLEAN'
	| 'PHOTO_NOISY'
	| 'SCREENSHOT_TEXT'
	| 'UI_GRAPHIC_ALPHA'
	| 'ICON_LOGO_FLAT'
	| 'GRADIENT_ART'
	| 'DOCUMENT_SCAN';

export type AlphaClass = 'opaque' | 'binary' | 'soft';

export type MetadataPolicy = 'strip-all' | 'keep-color-profile';

/** Native PNG compression effort: 0 = fast, 1 = balanced, 2 = max trial-deflate. */
export type PngEffort = 0 | 1 | 2;

export interface TargetBudgetInfo {
	withinBudget: boolean;
	exceededMax: boolean;
	belowMin: boolean;
	targetBytes: number;
	minBytes?: number | undefined;
	quality?: number | undefined;
}

export interface ImageClassificationSummary {
	contentClass: ContentClass;
	alphaClass?: AlphaClass | undefined;
	isGrayscale?: boolean | undefined;
	noiseSigma?: number | undefined;
	recommendedMaxColors?: number | undefined;
	recommendedDenoise?: boolean | undefined;
}

export interface CompressorConfig {
	/** Compression quality 0.0-1.0 (1.0 = best quality, larger file) */
	quality: number;
	/** Target output format */
	format: 'jpeg' | 'png' | 'webp';
	/** Enable WASM-based perceptual optimization */
	enableWasmOptimize: boolean;
	/** Strength of pre-compression optimization 0.0-1.0 */
	optimizeStrength: number;
	/** Max colors for PNG quantization (0 = disabled, 2-256) */
	maxColors: number;
	/** Enable 5-scale MS-SSIM quality verification */
	verifySsim: boolean;
	/** Target max file size in bytes (0 = disabled, use quality slider instead) */
	targetSize: number;
	/** Optional target min file size in bytes (0 = no lower bound) */
	targetMinSize: number;
	/** Max width/height for resize (0 = no resize) */
	maxDimension: number;
	/** Clear hidden RGB of fully transparent pixels for smaller PNGs */
	alphaZero: boolean;
	/** Serpentine Floyd-Steinberg dither strength (0.0-1.0) when maxColors > 0 */
	ditherStrength: number;
	/** Native PNG trial-deflate effort (0 = fast, 1 = balanced, 2 = max) */
	pngEffort: PngEffort;
	/** Metadata stripping policy (EXIF orientation is always applied before stripping) */
	metadataPolicy: MetadataPolicy;
	/** Opt-in denoise for PNG output (default false to keep text/UI crisp) */
	denoisePng: boolean;
}

export const COMPRESSOR_STORAGE_KEY = 'picedit:compressor-config:v1';

export const VALID_CONTENT_CLASSES: ReadonlySet<ContentClass> = new Set<ContentClass>([
	'PHOTO_CLEAN',
	'PHOTO_NOISY',
	'SCREENSHOT_TEXT',
	'UI_GRAPHIC_ALPHA',
	'ICON_LOGO_FLAT',
	'GRADIENT_ART',
	'DOCUMENT_SCAN',
]);

const VALID_COMPRESSOR_FORMATS = new Set<CompressorConfig['format']>(['jpeg', 'png', 'webp']);
const VALID_METADATA_POLICIES = new Set<MetadataPolicy>(['strip-all', 'keep-color-profile']);
const MAX_TARGET_BYTES = 100 * 1024 * 1024;

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
	return Math.max(min, Math.min(max, value));
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
	return Math.max(min, Math.min(max, Math.round(value)));
}

function sanitizePngEffort(value: unknown, fallback: PngEffort): PngEffort {
	if (value === 0 || value === 1 || value === 2) return value;
	if (typeof value === 'number' && Number.isFinite(value)) {
		const rounded = Math.round(value);
		if (rounded <= 0) return 0;
		if (rounded === 1) return 1;
		return 2;
	}
	return fallback;
}

export function sanitizeCompressorConfig(
	raw: Partial<CompressorConfig>,
	defaults: CompressorConfig,
): CompressorConfig {
	const rawMaxColors =
		typeof raw.maxColors === 'number' && Number.isFinite(raw.maxColors)
			? Math.round(raw.maxColors)
			: defaults.maxColors;
	const maxColors =
		rawMaxColors === 0 || (rawMaxColors >= 2 && rawMaxColors <= 256)
			? rawMaxColors
			: defaults.maxColors;

	const targetSize = clampInt(raw.targetSize, 0, MAX_TARGET_BYTES, defaults.targetSize);
	const rawTargetMin = clampInt(raw.targetMinSize, 0, MAX_TARGET_BYTES, defaults.targetMinSize);
	const targetMinSize = targetSize > 0 ? Math.min(rawTargetMin, targetSize) : rawTargetMin;

	return {
		quality: clampNumber(raw.quality, 0.01, 1, defaults.quality),
		format:
			typeof raw.format === 'string' &&
			VALID_COMPRESSOR_FORMATS.has(raw.format as CompressorConfig['format'])
				? (raw.format as CompressorConfig['format'])
				: defaults.format,
		enableWasmOptimize:
			typeof raw.enableWasmOptimize === 'boolean'
				? raw.enableWasmOptimize
				: defaults.enableWasmOptimize,
		optimizeStrength: clampNumber(raw.optimizeStrength, 0, 1, defaults.optimizeStrength),
		maxColors,
		verifySsim: typeof raw.verifySsim === 'boolean' ? raw.verifySsim : defaults.verifySsim,
		targetSize,
		targetMinSize,
		maxDimension: clampInt(raw.maxDimension, 0, 16384, defaults.maxDimension),
		alphaZero: typeof raw.alphaZero === 'boolean' ? raw.alphaZero : defaults.alphaZero,
		ditherStrength: clampNumber(raw.ditherStrength, 0, 1, defaults.ditherStrength),
		pngEffort: sanitizePngEffort(raw.pngEffort, defaults.pngEffort),
		metadataPolicy:
			typeof raw.metadataPolicy === 'string' &&
			VALID_METADATA_POLICIES.has(raw.metadataPolicy as MetadataPolicy)
				? (raw.metadataPolicy as MetadataPolicy)
				: defaults.metadataPolicy,
		denoisePng: typeof raw.denoisePng === 'boolean' ? raw.denoisePng : defaults.denoisePng,
	};
}

export const DEFAULT_COMPRESSOR_CONFIG: CompressorConfig = {
	quality: 0.8,
	format: 'jpeg',
	enableWasmOptimize: true,
	optimizeStrength: 0.5,
	maxColors: 0,
	verifySsim: false,
	targetSize: 0,
	targetMinSize: 0,
	maxDimension: 0,
	alphaZero: true,
	ditherStrength: 0.7,
	pngEffort: 1,
	metadataPolicy: 'strip-all',
	denoisePng: false,
};

export interface CompressWorkerMessage {
	type: 'init' | 'optimize' | 'quantize' | 'ssim' | 'png-filters';
	wasmJsUrl?: string;
	wasmBgUrl?: string;
	rgba?: ArrayBuffer;
	width?: number;
	height?: number;
	strength?: number;
	maxColors?: number;
	imgA?: ArrayBuffer;
	imgB?: ArrayBuffer;
}

export interface CompressWorkerResult {
	type: 'ready' | 'optimized' | 'quantized' | 'ssim-result' | 'png-filters-result' | 'error';
	rgba?: ArrayBuffer;
	width?: number;
	height?: number;
	ssim?: number;
	filters?: Uint8Array;
	message?: string;
}
