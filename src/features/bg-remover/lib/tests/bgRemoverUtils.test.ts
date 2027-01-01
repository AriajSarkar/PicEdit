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
	migrateLegacyMode,
	parseBackdropAnalysis,
	pickAutoAiModel,
	sanitizeBgModePrefs,
	sanitizeBgProcessingPrefs,
	sanitizeClassicConfig,
	sanitizeRefinementConfig,
	sanitizeSoftAlphaConfig,
	shouldRefineClassicOutput,
	shouldRefineSoftAlphaOutput,
} from '../bgRemoverUtils';
import { getModelCacheKey, MODEL_REGISTRY } from '../modelRegistry';

describe('MODEL_INFO & MODE_INFO honest sizes and licenses', () => {
	test('reports verified Hugging Face MiB sizes and permissive licenses', () => {
		expect(MODE_HIERARCHY).toEqual([
			'auto',
			'soft-alpha',
			'instant',
			'u2netp',
			'modnet',
			'birefnet_lite',
			'studio',
		]);
		expect(MODE_INFO.auto.isAi).toBe(false);
		expect(MODE_INFO['soft-alpha'].size).toBe('0 MB');
		expect(MODE_INFO['soft-alpha'].isAi).toBe(false);
		expect(MODE_INFO.instant.size).toBe('0 MB');
		expect(MODE_INFO.instant.sizeBytes).toBe(0);
		expect(MODE_INFO.instant.isAi).toBe(false);

		expect(MODEL_INFO.u2netp.size).toBe('4.4 MiB');
		expect(MODEL_INFO.u2netp.sizeBytes).toBe(4_574_861);
		expect(MODEL_INFO.u2netp.license).toBe('Apache-2.0');

		expect(MODEL_INFO.modnet.size).toBe('6.3 MiB');
		expect(MODEL_INFO.modnet.sizeBytes).toBe(6_632_188);
		expect(MODEL_INFO.modnet.license).toBe('Apache-2.0');

		expect(MODEL_INFO.birefnet_lite.size).toBe('96.6 MiB');
		expect(MODEL_INFO.birefnet_lite.sizeBytes).toBe(101_269_233);
		expect(MODEL_INFO.birefnet_lite.license).toBe('MIT');
		expect(MODEL_INFO.birefnet_lite.webGpuRecommended).toBe(true);
	});

	test('formats mode download hints accurately', () => {
		expect(formatModeDownloadHint('auto', 'gpu', true)).toBe(
			'0 MB local (uses AI only for complex photos)',
		);
		expect(formatModeDownloadHint('soft-alpha', 'gpu', true)).toBe('0 MB · Instant local');
		expect(formatModeDownloadHint('instant', 'gpu', false)).toBe('0 MB · Instant local');
		expect(formatModeDownloadHint('u2netp', 'gpu', true)).toBe('Cached locally · Apache-2.0');
		expect(formatModeDownloadHint('u2netp', 'cpu', false)).toBe(
			'4.4 MiB (Apache-2.0) + 14.2 MiB runtime',
		);
		expect(formatModeDownloadHint('birefnet_lite', 'gpu', false)).toBe(
			'96.6 MiB (MIT) + 27.4 MiB runtime',
		);
		expect(formatModeDownloadHint('studio', 'gpu', false)).toBe(
			'321 MiB (MIT) + 27.4 MiB runtime',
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
		expect(getInferenceLoadMessage('cpu', 'available')).toBe('Loading model into CPU WASM...');
		expect(getInferenceLoadMessage('gpu', 'available')).toBe('Loading model into WebGPU...');
		expect(getInferenceLoadMessage('gpu', 'checking')).toBe(
			'Loading model (checking WebGPU)...',
		);
		expect(getInferenceLoadMessage('gpu', 'unavailable')).toBe(
			'WebGPU unavailable — running on WASM CPU fallback...',
		);
	});
});

describe('config defaults, sanitizers, and legacy migration', () => {
	test('uses sharp guided-filter and zero-feather defaults', () => {
		expect(DEFAULT_REFINEMENT_CONFIG.guideRadius).toBe(0);
		expect(DEFAULT_REFINEMENT_CONFIG.guideEps).toBe(0.0005);
		expect(DEFAULT_REFINEMENT_CONFIG.featherRadius).toBe(0);
		expect(DEFAULT_REFINEMENT_CONFIG.decontamStrength).toBe(0.9);
		expect(DEFAULT_REFINEMENT_CONFIG.enablePreProcess).toBe(false);
		expect(DEFAULT_REFINEMENT_CONFIG.hardEdgeLogo).toBe(false);
		expect(DEFAULT_REFINEMENT_CONFIG.useSharedMatting).toBe(false);
	});

	test('clamps invalid and out-of-range classic and refinement values with 1e-6 eps floor', () => {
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
					guideEps: 1e-9,
					hardEdgeLogo: true,
				},
				DEFAULT_REFINEMENT_CONFIG,
			),
		).toMatchObject({
			featherRadius: 5,
			chokePx: -5,
			decontamStrength: 1,
			guideRadius: 0,
			guideEps: 1e-6,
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

	test('sanitizes softAlpha config including protectInteriorWhites default', () => {
		expect(DEFAULT_SOFT_ALPHA_CONFIG).toEqual({
			tolerance: 4,
			softness: 8,
			bgMode: 0,
			protectInteriorWhites: true,
		});
		expect(
			sanitizeSoftAlphaConfig(
				{ tolerance: 250, softness: Number.NaN, bgMode: 9 as 0 },
				DEFAULT_SOFT_ALPHA_CONFIG,
			),
		).toEqual({ tolerance: 100, softness: 8, bgMode: 0, protectInteriorWhites: true });
		expect(
			sanitizeSoftAlphaConfig(
				{ tolerance: -3, softness: 99, bgMode: 2, protectInteriorWhites: false },
				DEFAULT_SOFT_ALPHA_CONFIG,
			),
		).toEqual({ tolerance: 0, softness: 60, bgMode: 2, protectInteriorWhites: false });
		expect(
			sanitizeBgProcessingPrefs(
				{
					softAlpha: {
						tolerance: 12,
						softness: 16,
						bgMode: 1,
						protectInteriorWhites: false,
					},
				},
				DEFAULT_BG_PROCESSING_PREFS,
			).softAlpha,
		).toEqual({ tolerance: 12, softness: 16, bgMode: 1, protectInteriorWhites: false });
	});

	test('migrates legacy isnet* persisted modes cleanly to new permissive models', () => {
		expect(DEFAULT_BG_MODE_PREFS).toEqual({ mode: 'auto', device: 'gpu' });
		expect(migrateLegacyMode('isnet_quint8')).toBe('u2netp');
		expect(migrateLegacyMode('isnet_fp16')).toBe('modnet');
		expect(migrateLegacyMode('isnet')).toBe('birefnet_lite');
		expect(migrateLegacyMode('bogus')).toBeNull();

		expect(
			sanitizeBgModePrefs(
				{ mode: 'isnet_quint8' as 'auto', device: 'cpu' },
				DEFAULT_BG_MODE_PREFS,
			),
		).toEqual({ mode: 'u2netp', device: 'cpu' });
		expect(
			sanitizeBgModePrefs(
				{ mode: 'isnet_fp16' as 'auto', device: 'gpu' },
				DEFAULT_BG_MODE_PREFS,
			),
		).toEqual({ mode: 'modnet', device: 'gpu' });
		expect(
			sanitizeBgModePrefs({ mode: 'isnet' as 'auto', device: 'gpu' }, DEFAULT_BG_MODE_PREFS),
		).toEqual({ mode: 'birefnet_lite', device: 'gpu' });
		expect(
			sanitizeBgModePrefs(
				{ mode: 'bogus' as 'auto', device: 'tpu' as 'gpu' },
				DEFAULT_BG_MODE_PREFS,
			),
		).toEqual({ mode: 'auto', device: 'gpu' });
	});
});

describe('auto backdrop analysis & routing helpers', () => {
	test('scales WASM [0, 1] bg_rgb floats by 255 into [0, 255] bytes', () => {
		expect(parseBackdropAnalysis(new Float32Array([0, 0.75, 1.5, 1, 1, 0.98]))).toEqual({
			mode: 0,
			whiteFraction: 0.75,
			borderMad: 1.5,
			bgColor: [255, 255, 250],
		});
		expect(
			parseBackdropAnalysis(new Float32Array([1, 1.4, -2, -0.1, 1.2, Number.NaN])),
		).toEqual({
			mode: 1,
			whiteFraction: 1,
			borderMad: 0,
			bgColor: [0, 255, 0],
		});
		expect(parseBackdropAnalysis(new Float32Array([9, 0.25, 5, 0, 0.5, 1]))).toEqual({
			mode: 2,
			whiteFraction: 0.25,
			borderMad: 5,
			bgColor: [0, 128, 255],
		});
		expect(parseBackdropAnalysis(new Float32Array([0, 1]))).toEqual({
			mode: 2,
			whiteFraction: 0,
			borderMad: 0,
			bgColor: [0, 0, 0],
		});
	});

	test('routes AI models via pickAutoAiModel v2 based on WebGPU, cache, and portrait hint', () => {
		expect(pickAutoAiModel(false, {})).toBe('u2netp');
		expect(pickAutoAiModel(true, {})).toBe('u2netp');
		expect(pickAutoAiModel(false, {}, true)).toBe('modnet');
		expect(pickAutoAiModel(true, { birefnet_lite: true, u2netp: true })).toBe('birefnet_lite');
		expect(pickAutoAiModel(true, { birefnet_lite: true, modnet: true }, true)).toBe(
			'birefnet_lite',
		);
		expect(pickAutoAiModel(false, { modnet: true, u2netp: true }, true)).toBe('modnet');
		expect(pickAutoAiModel(false, { u2netp: true }, true)).toBe('u2netp');
		expect(pickAutoAiModel(false, { birefnet_lite: true })).toBe('u2netp');
		expect(pickAutoAiModel(false, { birefnet_lite: true }, true)).toBe('modnet');

		expect(formatAutoDecision('soft-alpha')).toBe(
			'Auto → Soft Alpha (white/art backdrop · 0 MB)',
		);
		expect(formatAutoDecision('instant')).toBe(
			'Auto → Instant (studio/chroma backdrop · 0 MB)',
		);
		expect(formatAutoDecision('u2netp')).toBe('Auto → Fast AI (photo backdrop · 4.4 MiB)');
		expect(formatAutoDecision('modnet')).toBe('Auto → Portrait AI (photo backdrop · 6.3 MiB)');
		expect(formatAutoDecision('birefnet_lite')).toBe(
			'Auto → Ultra AI (photo backdrop · 96.6 MiB)',
		);
		expect(formatAutoDecision('studio')).toBe('Auto → Studio Mix (photo backdrop · 321 MiB)');
	});
});

describe('cache detection', () => {
	test('requires exact cache key and exact verified byte length for AI models', () => {
		const key = getModelCacheKey('u2netp');
		const size = MODEL_REGISTRY.u2netp.sizeBytes;
		expect(isModelCachedInMeta([], 'auto')).toBe(true);
		expect(isModelCachedInMeta([], 'soft-alpha')).toBe(true);
		expect(isModelCachedInMeta([], 'instant')).toBe(true);
		expect(isModelCachedInMeta([], 'u2netp')).toBe(false);
		expect(isModelCachedInMeta([{ key, size: size - 1 }], 'u2netp')).toBe(false);
		expect(isModelCachedInMeta([{ key: 'hf:other', size }], 'u2netp')).toBe(false);
		expect(isModelCachedInMeta([{ key, size }], 'u2netp')).toBe(true);
		const bKey = getModelCacheKey('birefnet_lite');
		const bSize = MODEL_REGISTRY.birefnet_lite.sizeBytes;
		const benKey = getModelCacheKey('ben2');
		const benSize = MODEL_REGISTRY.ben2.sizeBytes;
		expect(isModelCachedInMeta([{ key: bKey, size: bSize }], 'studio')).toBe(false);
		expect(
			isModelCachedInMeta(
				[
					{ key: bKey, size: bSize },
					{ key: benKey, size: benSize },
				],
				'studio',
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
		expect(shouldRefineClassicOutput(DEFAULT_REFINEMENT_CONFIG, false)).toBe(false);
		expect(shouldRefineClassicOutput(DEFAULT_REFINEMENT_CONFIG, true)).toBe(true);
		expect(
			shouldRefineClassicOutput({ ...DEFAULT_REFINEMENT_CONFIG, featherRadius: 1 }, false),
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
