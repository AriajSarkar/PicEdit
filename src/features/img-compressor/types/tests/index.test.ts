import { describe, expect, it } from 'bun:test';
import {
	DEFAULT_COMPRESSOR_CONFIG,
	sanitizeCompressorConfig,
	type CompressorConfig,
} from '../index';
import {
	areCompressorConfigsEqual,
	diffCompressorConfig,
	hasCompressorOverride,
	mergeCompressorOverride,
	parseClassificationJson,
	resolveItemCompressorConfig,
} from '../../lib/compressorMeta';

describe('sanitizeCompressorConfig v2', () => {
	it('hydrates legacy v1 localStorage payloads with safe v2 defaults', () => {
		const legacyV1: Partial<CompressorConfig> = {
			quality: 0.72,
			format: 'png',
			enableWasmOptimize: true,
			optimizeStrength: 0.6,
			maxColors: 128,
			verifySsim: true,
			targetSize: 0,
			maxDimension: 1920,
		};

		const result = sanitizeCompressorConfig(legacyV1, DEFAULT_COMPRESSOR_CONFIG);
		expect(result.quality).toBe(0.72);
		expect(result.format).toBe('png');
		expect(result.maxColors).toBe(128);
		expect(result.verifySsim).toBe(true);
		expect(result.maxDimension).toBe(1920);
		expect(result.alphaZero).toBe(true);
		expect(result.ditherStrength).toBe(0.7);
		expect(result.pngEffort).toBe(1);
		expect(result.metadataPolicy).toBe('strip-all');
		expect(result.targetMinSize).toBe(0);
		expect(result.denoisePng).toBe(false);
	});

	it('clamps out-of-range and invalid fields safely', () => {
		const bad = {
			quality: Number.NaN,
			format: 'bmp',
			maxColors: 1,
			targetSize: 50 * 1024,
			targetMinSize: 200 * 1024,
			ditherStrength: 2.5,
			pngEffort: 9,
			metadataPolicy: 'keep-gps',
			denoisePng: 'yes',
			alphaZero: 123,
		} as unknown as Partial<CompressorConfig>;

		const result = sanitizeCompressorConfig(bad, DEFAULT_COMPRESSOR_CONFIG);
		expect(result.quality).toBe(DEFAULT_COMPRESSOR_CONFIG.quality);
		expect(result.format).toBe(DEFAULT_COMPRESSOR_CONFIG.format);
		expect(result.maxColors).toBe(DEFAULT_COMPRESSOR_CONFIG.maxColors);
		expect(result.targetSize).toBe(50 * 1024);
		expect(result.targetMinSize).toBe(50 * 1024);
		expect(result.ditherStrength).toBe(1);
		expect(result.pngEffort).toBe(2);
		expect(result.metadataPolicy).toBe('strip-all');
		expect(result.denoisePng).toBe(false);
		expect(result.alphaZero).toBe(true);
	});
});

describe('parseClassificationJson', () => {
	it('parses valid 7-class classifier output', () => {
		const parsed = parseClassificationJson(
			JSON.stringify({
				content_class: 'SCREENSHOT_TEXT',
				alpha_class: 'opaque',
				is_grayscale: false,
				noise_sigma: 0.42,
				recommended_max_colors: 256,
				recommended_denoise: false,
			}),
		);
		expect(parsed).toEqual({
			contentClass: 'SCREENSHOT_TEXT',
			alphaClass: 'opaque',
			isGrayscale: false,
			noiseSigma: 0.42,
			recommendedMaxColors: 256,
			recommendedDenoise: false,
		});
	});

	it('rejects malformed or unknown class payloads', () => {
		expect(parseClassificationJson('')).toBe(undefined);
		expect(parseClassificationJson('{bad')).toBe(undefined);
		expect(parseClassificationJson('{"content_class":"UNKNOWN"}')).toBe(undefined);
	});
});

describe('per-file compressor override helpers', () => {
	it('returns globalConfig directly when no override is set', () => {
		expect(resolveItemCompressorConfig(DEFAULT_COMPRESSOR_CONFIG)).toBe(
			DEFAULT_COMPRESSOR_CONFIG,
		);
		expect(hasCompressorOverride(DEFAULT_COMPRESSOR_CONFIG, undefined)).toBe(false);
	});

	it('layers defined override fields and clamps targetMinSize safely', () => {
		const globalWithTarget: CompressorConfig = {
			...DEFAULT_COMPRESSOR_CONFIG,
			targetSize: 500 * 1024,
			targetMinSize: 200 * 1024,
		};

		const tighter = resolveItemCompressorConfig(globalWithTarget, {
			format: 'webp',
			targetSize: 100 * 1024,
			quality: undefined,
		} as unknown as Partial<CompressorConfig>);
		expect(tighter.format).toBe('webp');
		expect(tighter.quality).toBe(DEFAULT_COMPRESSOR_CONFIG.quality);
		expect(tighter.targetSize).toBe(100 * 1024);
		expect(tighter.targetMinSize).toBe(100 * 1024);

		const cleared = resolveItemCompressorConfig(globalWithTarget, { targetSize: 0 });
		expect(cleared.targetSize).toBe(0);
		expect(cleared.targetMinSize).toBe(0);
	});

	it('merges overrides, prunes fields matching globalConfig, and diffs configs', () => {
		const merged = mergeCompressorOverride(
			undefined,
			{ format: 'png', quality: DEFAULT_COMPRESSOR_CONFIG.quality, maxColors: 128 },
			DEFAULT_COMPRESSOR_CONFIG,
		);
		expect(merged).toEqual({ format: 'png', maxColors: 128 });
		expect(hasCompressorOverride(DEFAULT_COMPRESSOR_CONFIG, merged)).toBe(true);

		const reverted = mergeCompressorOverride(
			merged,
			{ format: DEFAULT_COMPRESSOR_CONFIG.format, maxColors: 0 },
			DEFAULT_COMPRESSOR_CONFIG,
		);
		expect(reverted).toBe(undefined);
		expect(hasCompressorOverride(DEFAULT_COMPRESSOR_CONFIG, reverted)).toBe(false);

		const effective = resolveItemCompressorConfig(DEFAULT_COMPRESSOR_CONFIG, merged);
		expect(areCompressorConfigsEqual(effective, DEFAULT_COMPRESSOR_CONFIG)).toBe(false);
		expect(diffCompressorConfig(DEFAULT_COMPRESSOR_CONFIG, effective)).toEqual({
			format: 'png',
			maxColors: 128,
		});
	});
});
