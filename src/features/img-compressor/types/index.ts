// Compressor-specific worker message types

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
	/** Enable SSIM quality verification */
	verifySsim: boolean;
	/** Target file size in bytes (0 = disabled, use quality slider instead) */
	targetSize: number;
	/** Max width/height for resize (0 = no resize) */
	maxDimension: number;
}

export const COMPRESSOR_STORAGE_KEY = 'picedit:compressor-config:v1';

const VALID_COMPRESSOR_FORMATS = new Set<CompressorConfig['format']>(['jpeg', 'png', 'webp']);

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
	return Math.max(min, Math.min(max, value));
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
	return Math.max(min, Math.min(max, Math.round(value)));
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
		targetSize: clampInt(raw.targetSize, 0, 100 * 1024 * 1024, defaults.targetSize),
		maxDimension: clampInt(raw.maxDimension, 0, 16384, defaults.maxDimension),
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
	maxDimension: 0,
};

export interface CompressWorkerMessage {
	type: 'init' | 'optimize' | 'quantize' | 'ssim' | 'png-filters';
	wasmJsUrl?: string;
	wasmBgUrl?: string;
	// optimize
	rgba?: ArrayBuffer;
	width?: number;
	height?: number;
	strength?: number;
	// quantize
	maxColors?: number;
	// ssim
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
