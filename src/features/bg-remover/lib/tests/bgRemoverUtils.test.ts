import { describe, expect, test } from 'bun:test';
import {
	DEFAULT_BG_MODE_PREFS,
	DEFAULT_BG_PROCESSING_PREFS,
	DEFAULT_CLASSIC_CONFIG,
	DEFAULT_REFINEMENT_CONFIG,
	DEFAULT_SOFT_ALPHA_CONFIG,
	MODE_HIERARCHY,
	MODE_INFO,
	MODEL_INFO,
} from '../../types';
import {
	applyLockBrushDelta,
	computeDownloadPercent,
	countLockedPixels,
	formatAutoDecision,
	formatDownloadEta,
	formatModeDownloadHint,
	getInferenceLoadMessage,
	isModelCachedInMeta,
	mapContainedPointToImage,
	mergeWandIntoLockMask,
	parseBackdropAnalysis,
	pickPreferredAiModel,
	sanitizeBgModePrefs,
	sanitizeBgProcessingPrefs,
	sanitizeClassicConfig,
	sanitizeRefinementConfig,
	sanitizeSoftAlphaConfig,
	shouldRefineClassicOutput,
	shouldRefineSoftAlphaOutput,
} from '../bgRemoverUtils';

describe('MODEL_INFO & MODE_INFO honest sizes', () => {
	test('reports exact @imgly 1.7.0 MiB sizes instead of ~20/~40/~80 MB', () => {
		expect(MODE_HIERARCHY).toEqual([
			'auto',
			'soft-alpha',
			'instant',
			'isnet_quint8',
			'isnet_fp16',
			'isnet',
		]);
		expect(MODE_INFO.auto.isAi).toBe(false);
		expect(MODE_INFO['soft-alpha'].size).toBe('0 MB');
		expect(MODE_INFO['soft-alpha'].isAi).toBe(false);
		expect(MODE_INFO.instant.size).toBe('0 MB');
		expect(MODE_INFO.instant.sizeBytes).toBe(0);
		expect(MODE_INFO.instant.isAi).toBe(false);

		expect(MODEL_INFO.isnet_quint8.size).toBe('42.3 MiB');
		expect(MODEL_INFO.isnet_quint8.sizeBytes).toBe(44_348_940);

		expect(MODEL_INFO.isnet_fp16.size).toBe('84.1 MiB');
		expect(MODEL_INFO.isnet_fp16.sizeBytes).toBe(88_152_708);

		expect(MODEL_INFO.isnet.size).toBe('168.0 MiB');
		expect(MODEL_INFO.isnet.sizeBytes).toBe(176_149_806);
	});

	test('formats mode download hints accurately', () => {
		expect(formatModeDownloadHint('auto', 'gpu', true)).toBe(
			'0 MB local (uses AI only for complex photos)',
		);
		expect(formatModeDownloadHint('soft-alpha', 'gpu', true)).toBe('0 MB · Instant local');
		expect(formatModeDownloadHint('instant', 'gpu', false)).toBe('0 MB · Instant local');
		expect(formatModeDownloadHint('isnet_quint8', 'gpu', true)).toBe('Cached locally');
		expect(formatModeDownloadHint('isnet_quint8', 'cpu', false)).toBe(
			'42.3 MiB + 11.3 MiB runtime',
		);
		expect(formatModeDownloadHint('isnet_quint8', 'gpu', false)).toBe(
			'42.3 MiB + 22.0 MiB runtime',
		);
	});

	test('computes clamped download percent and honest ETA strings', () => {
		expect(computeDownloadPercent(0, 0)).toBe(0);
		expect(computeDownloadPercent(50, 100)).toBe(50);
		expect(computeDownloadPercent(120, 100)).toBe(99);
		expect(computeDownloadPercent(-10, 100)).toBe(0);

		expect(formatDownloadEta(0, 1024)).toBe('');
		expect(formatDownloadEta(1024, 0)).toBe('');
		expect(formatDownloadEta(11 * 1024 * 1024, 1024 * 1024)).toBe('~11s left');
		expect(formatDownloadEta(125 * 1024 * 1024, 1024 * 1024)).toBe('~2m 5s left');
		expect(formatDownloadEta(120 * 1024 * 1024, 1024 * 1024)).toBe('~2m left');
	});

	test('reports honest GPU fallback messages based on WebGPU probe status', () => {
		expect(getInferenceLoadMessage('cpu', 'available')).toBe('Loading model into CPU...');
		expect(getInferenceLoadMessage('gpu', 'available')).toBe('Loading model into WebGPU...');
		expect(getInferenceLoadMessage('gpu', 'checking')).toBe(
			'Loading model (checking WebGPU)...',
		);
		expect(getInferenceLoadMessage('gpu', 'unavailable')).toBe(
			'WebGPU unavailable — running on WASM CPU fallback...',
		);
	});
});

describe('config sanitizers', () => {
	test('keeps enablePreProcess off and Germer decontam at 85% by default', () => {
		expect(DEFAULT_REFINEMENT_CONFIG.enablePreProcess).toBe(false);
		expect(DEFAULT_REFINEMENT_CONFIG.decontamStrength).toBe(0.85);
		expect(DEFAULT_REFINEMENT_CONFIG.hardEdgeLogo).toBe(false);
		expect(DEFAULT_REFINEMENT_CONFIG.useSharedMatting).toBe(false);
	});

	test('clamps invalid and out-of-range classic and refinement values', () => {
		expect(
			sanitizeClassicConfig(
				{ tolerance: 250, softness: -10, removeHoles: false, despillStrength: Number.NaN },
				DEFAULT_CLASSIC_CONFIG,
			),
		).toEqual({
			tolerance: 100,
			softness: 0,
			removeHoles: false,
			despillStrength: 0.85,
		});

		expect(
			sanitizeRefinementConfig(
				{
					featherRadius: 99,
					chokePx: -12,
					decontamStrength: 3,
					guideRadius: -1,
					hardEdgeLogo: true,
				},
				DEFAULT_REFINEMENT_CONFIG,
			),
		).toMatchObject({
			featherRadius: 5,
			chokePx: -5,
			decontamStrength: 1,
			guideRadius: 0,
			hardEdgeLogo: true,
			enablePreProcess: false,
		});

		expect(
			sanitizeBgProcessingPrefs(
				{ previewBackdrop: 'invalid' as 'checker' },
				DEFAULT_BG_PROCESSING_PREFS,
			).previewBackdrop,
		).toBe('checker');
	});

	test('sanitizes softAlpha config and persisted mode/device prefs strictly', () => {
		expect(DEFAULT_SOFT_ALPHA_CONFIG).toEqual({ tolerance: 4, softness: 8, bgMode: 0 });
		expect(
			sanitizeSoftAlphaConfig(
				{ tolerance: 250, softness: Number.NaN, bgMode: 9 as 0 },
				DEFAULT_SOFT_ALPHA_CONFIG,
			),
		).toEqual({ tolerance: 100, softness: 8, bgMode: 0 });
		expect(
			sanitizeSoftAlphaConfig(
				{ tolerance: -3, softness: 99, bgMode: 2 },
				DEFAULT_SOFT_ALPHA_CONFIG,
			),
		).toEqual({ tolerance: 0, softness: 60, bgMode: 2 });
		expect(
			sanitizeBgProcessingPrefs(
				{ softAlpha: { tolerance: 12, softness: 16, bgMode: 1 } },
				DEFAULT_BG_PROCESSING_PREFS,
			).softAlpha,
		).toEqual({ tolerance: 12, softness: 16, bgMode: 1 });

		expect(DEFAULT_BG_MODE_PREFS).toEqual({ mode: 'auto', device: 'gpu' });
		expect(
			sanitizeBgModePrefs({ mode: 'soft-alpha', device: 'cpu' }, DEFAULT_BG_MODE_PREFS),
		).toEqual({ mode: 'soft-alpha', device: 'cpu' });
		expect(
			sanitizeBgModePrefs(
				{ mode: 'bogus' as 'auto', device: 'tpu' as 'gpu' },
				DEFAULT_BG_MODE_PREFS,
			),
		).toEqual({ mode: 'auto', device: 'gpu' });
	});
});

describe('auto backdrop analysis & routing helpers', () => {
	test('parses valid and malformed Float32Array backdrop results safely', () => {
		expect(parseBackdropAnalysis(new Float32Array([0, 0.75, 1.5, 254.6, 255, 250.2]))).toEqual({
			mode: 0,
			whiteFraction: 0.75,
			borderMad: 1.5,
			bgColor: [255, 255, 250],
		});
		expect(parseBackdropAnalysis(new Float32Array([1, 1.4, -2, -5, 300, Number.NaN]))).toEqual({
			mode: 1,
			whiteFraction: 1,
			borderMad: 0,
			bgColor: [0, 255, 0],
		});
		expect(parseBackdropAnalysis(new Float32Array([9, 0.25, 5, 10, 20, 30]))).toEqual({
			mode: 2,
			whiteFraction: 0.25,
			borderMad: 5,
			bgColor: [10, 20, 30],
		});
		expect(parseBackdropAnalysis(new Float32Array([0, 1]))).toEqual({
			mode: 2,
			whiteFraction: 0,
			borderMad: 0,
			bgColor: [0, 0, 0],
		});
	});

	test('prefers highest cached AI model and falls back to isnet_quint8', () => {
		expect(pickPreferredAiModel({})).toBe('isnet_quint8');
		expect(pickPreferredAiModel({ isnet_fp16: true, isnet_quint8: true })).toBe('isnet_fp16');
		expect(pickPreferredAiModel({ isnet: true, isnet_fp16: true })).toBe('isnet');
		expect(formatAutoDecision('soft-alpha')).toBe(
			'Auto → Soft Alpha (white/art backdrop · 0 MB)',
		);
		expect(formatAutoDecision('instant')).toBe(
			'Auto → Instant (studio/chroma backdrop · 0 MB)',
		);
		expect(formatAutoDecision('isnet_quint8')).toBe(
			'Auto → Fast AI (photo backdrop · 42.3 MiB)',
		);
	});
});

describe('cache detection', () => {
	test('requires both sentinel chunks with non-zero size for AI models', () => {
		const [first, last] = MODEL_INFO.isnet_quint8.cacheSentinels;
		expect(isModelCachedInMeta([], 'auto')).toBe(true);
		expect(isModelCachedInMeta([], 'soft-alpha')).toBe(true);
		expect(isModelCachedInMeta([], 'instant')).toBe(true);
		expect(isModelCachedInMeta([], 'isnet_quint8')).toBe(false);
		expect(
			isModelCachedInMeta([{ key: `https://cdn/${first}`, size: 4096 }], 'isnet_quint8'),
		).toBe(false);
		expect(
			isModelCachedInMeta(
				[
					{ key: `https://cdn/${first}`, size: 4096 },
					{ key: `https://cdn/${last}`, size: 0 },
				],
				'isnet_quint8',
			),
		).toBe(false);
		expect(
			isModelCachedInMeta(
				[
					{ key: `https://cdn/${first}`, size: 4096 },
					{ key: `https://cdn/${last}`, size: 2048 },
				],
				'isnet_quint8',
			),
		).toBe(true);
	});
});

describe('lock mask & coordinate helpers', () => {
	test('stamps brush delta with border clipping and preserves undo values', () => {
		const mask = new Uint8Array(5 * 5);
		const delta = applyLockBrushDelta(mask, 5, 5, 0, 0, 1, 2);
		expect(delta.indices).toEqual([0, 1, 5]);
		expect(delta.prevValues).toEqual([0, 0, 0]);
		expect(countLockedPixels(mask)).toBe(3);

		// Re-stamping identical value emits an empty delta.
		const noop = applyLockBrushDelta(mask, 5, 5, 0, 0, 1, 2);
		expect(noop.indices).toEqual([]);
	});

	test('merges magic wand erase without overriding explicit keep locks', () => {
		const lockMask = new Uint8Array([2, 0, 0, 1]);
		const wandRgba = new Uint8Array([
			0,
			0,
			0,
			0, // protected by lock_fg=2
			0,
			0,
			0,
			10, // erased -> lock_bg=1
			0,
			0,
			0,
			255, // stays auto=0
			0,
			0,
			0,
			0, // already lock_bg=1
		]);
		const delta = mergeWandIntoLockMask(lockMask, wandRgba, 128, true);
		expect(Array.from(lockMask)).toEqual([2, 1, 0, 1]);
		expect(delta.indices).toEqual([1]);
		expect(delta.prevValues).toEqual([0]);
	});

	test('maps contained pointer coords accurately and ignores letterbox margins', () => {
		expect(mapContainedPointToImage(10, 50, 200, 100, 100, 100)).toBeNull();
		expect(mapContainedPointToImage(50, 0, 200, 100, 100, 100)).toEqual({ x: 0, y: 0 });
		expect(mapContainedPointToImage(100, 50, 200, 100, 100, 100)).toEqual({ x: 50, y: 50 });
	});

	test('detects when classic and soft-alpha outputs need post_process_v2', () => {
		expect(
			shouldRefineClassicOutput({ ...DEFAULT_REFINEMENT_CONFIG, featherRadius: 0 }, false),
		).toBe(false);
		expect(
			shouldRefineClassicOutput({ ...DEFAULT_REFINEMENT_CONFIG, featherRadius: 0 }, true),
		).toBe(true);
		expect(
			shouldRefineClassicOutput({ ...DEFAULT_REFINEMENT_CONFIG, chokePx: -1 }, false),
		).toBe(true);

		expect(shouldRefineSoftAlphaOutput(DEFAULT_REFINEMENT_CONFIG, false)).toBe(false);
		expect(shouldRefineSoftAlphaOutput(DEFAULT_REFINEMENT_CONFIG, true)).toBe(true);
		expect(
			shouldRefineSoftAlphaOutput(
				{ ...DEFAULT_REFINEMENT_CONFIG, hardEdgeLogo: true },
				false,
			),
		).toBe(true);
	});
});
