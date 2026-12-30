import { describe, expect, it } from 'bun:test';
import { DEFAULT_RESIZER_CONFIG, PLATFORM_PACKS, RESIZE_PRESETS } from '../../types';
import {
	calculateOutputDimensions,
	computeCarouselSlices,
	computeCarouselStripRect,
	computeContainRect,
	computeCropRectFromFocus,
	findPreset,
	hasItemOverride,
	resolveItemResizerConfig,
	resolvePackPresets,
	sanitizeResizerConfig,
	shouldClearManualCrops,
} from '../resizeUtils';
import {
	resizeBoxRect,
	resizeCropRect,
	resizePreviewScale,
	MIN_VISUAL_BOX,
} from '../../components/visual-resizer/utils/geometry';

describe('RESIZE_PRESETS & PLATFORM_PACKS', () => {
	it('contains unique preset IDs with positive dimensions', () => {
		const ids = new Set<string>();
		for (const p of RESIZE_PRESETS) {
			expect(ids.has(p.id)).toBe(false);
			ids.add(p.id);
			expect(p.width > 0 && p.height > 0).toBe(true);
		}
	});

	it('includes 2026 social and ID/visa presets with compliance limits', () => {
		expect(findPreset('ig-feed-34')?.height).toBe(1440);
		expect(findPreset('ig-feed-45')?.height).toBe(1350);
		expect(findPreset('yt-thumb')?.targetMaxKB).toBe(2048);
		expect(findPreset('id-us-passport')?.targetMaxKB).toBe(240);
		expect(findPreset('id-us-passport')?.forceJpeg).toBe(true);
		expect(findPreset('id-cn-visa')?.targetMinKB).toBe(40);
		expect(findPreset('id-cn-visa')?.targetMaxKB).toBe(120);
		expect(findPreset('id-in-pan-nsdl')?.targetMinKB).toBe(20);
		expect(findPreset('id-in-ssc-sig')?.targetMaxKB).toBe(20);
	});

	it('resolves all 5 built-in multi-platform packs to valid presets', () => {
		expect(PLATFORM_PACKS.length).toBe(5);
		for (const pack of PLATFORM_PACKS) {
			const resolved = resolvePackPresets(pack.id, []);
			expect(resolved.length).toBe(pack.presetIds.length);
		}
	});
});

describe('crop & focal point geometry', () => {
	it('computes full-height 4:5 source crop on 4000x3000 photo (fixes 1:1 bug)', () => {
		const crop = computeCropRectFromFocus(4000, 3000, 1080, 1350);
		expect(crop).toEqual({ x: 800, y: 0, w: 2400, h: 3000 });
	});

	it('shifts crop toward focal pin while clamping inside source bounds', () => {
		const left = computeCropRectFromFocus(4000, 3000, 1080, 1350, { x: 0.05, y: 0.5 });
		expect(left.x).toBe(0);
		expect(left.w).toBe(2400);
		const right = computeCropRectFromFocus(4000, 3000, 1080, 1350, { x: 0.99, y: 0.5 });
		expect(right.x).toBe(1600);
		expect(right.x + right.w).toBe(4000);
	});

	it('calculates exact output dimensions for cover and smart-fill modes', () => {
		const cfg = {
			...DEFAULT_RESIZER_CONFIG,
			method: 'preset' as const,
			presetId: 'ig-feed-45',
			fit: 'cover' as const,
		};
		expect(calculateOutputDimensions(4000, 3000, cfg)).toEqual({ width: 1080, height: 1350 });
		expect(calculateOutputDimensions(4000, 3000, { ...cfg, fit: 'contain-blur' })).toEqual({
			width: 1080,
			height: 1350,
		});
	});

	it('centers contain foreground inside smart-fill frame', () => {
		const rect = computeContainRect(1600, 900, 1080, 1920);
		expect(rect.w).toBe(1080);
		expect(rect.x).toBe(0);
		expect(rect.y > 0).toBe(true);
	});
});

describe('carousel slice math', () => {
	it('partitions panorama into adjacent zero-gap slices covering exact strip width', () => {
		const strip = computeCarouselStripRect(6000, 2000, 1080, 1440, 5);
		const slices = computeCarouselSlices(strip, 5);
		expect(slices.length).toBe(5);
		expect(slices[0]?.x).toBe(strip.x);
		let cursor = strip.x;
		for (const slice of slices) {
			expect(slice.x).toBe(cursor);
			expect(slice.y).toBe(strip.y);
			expect(slice.h).toBe(strip.h);
			cursor += slice.w;
		}
		expect(cursor).toBe(strip.x + strip.w);
	});
});

describe('sanitizeResizerConfig & shouldClearManualCrops', () => {
	it('migrates legacy v1 persisted config cleanly with v2 defaults', () => {
		const legacy = {
			method: 'preset' as const,
			width: 800,
			height: 600,
			lockAspectRatio: true,
			percentage: 50,
			presetId: 'ig-post',
			fit: 'cover' as const,
			outputFormat: 'jpeg' as const,
			quality: 0.85,
		};
		const migrated = sanitizeResizerConfig(legacy, DEFAULT_RESIZER_CONFIG);
		expect(migrated.presetId).toBe('ig-post');
		expect(migrated.filter).toBe(0);
		expect(migrated.autoSharpen).toBe(true);
		expect(migrated.cropMode).toBe('auto');
		expect(migrated.filenameTemplate).toBe(DEFAULT_RESIZER_CONFIG.filenameTemplate);
		expect(migrated.carouselSlides).toBe(5);
	});

	it('clamps invalid values and enforces minKB <= maxKB', () => {
		const clean = sanitizeResizerConfig(
			{
				filter: 99 as 0,
				fillColor: 'not-hex',
				targetMaxKB: 100,
				targetMinKB: 500,
				carouselSlides: 42,
			},
			DEFAULT_RESIZER_CONFIG,
		);
		expect(clean.filter).toBe(0);
		expect(clean.fillColor).toBe('#000000');
		expect(clean.targetMinKB).toBe(100);
		expect(clean.carouselSlides).toBe(10);
	});

	it('does NOT wipe manual crops when tweaking quality, format, filter, sharpen, or template', () => {
		const base = {
			...DEFAULT_RESIZER_CONFIG,
			method: 'preset' as const,
			presetId: 'ig-feed-45',
			fit: 'cover' as const,
		};
		expect(shouldClearManualCrops(base, { ...base, quality: 0.6 })).toBe(false);
		expect(shouldClearManualCrops(base, { ...base, outputFormat: 'webp' })).toBe(false);
		expect(shouldClearManualCrops(base, { ...base, filter: 2 })).toBe(false);
		expect(shouldClearManualCrops(base, { ...base, autoSharpen: false })).toBe(false);
		expect(
			shouldClearManualCrops(base, { ...base, filenameTemplate: '{name}-{w}.{ext}' }),
		).toBe(false);
		expect(shouldClearManualCrops(base, { ...base, presetId: 'ig-story' })).toBe(true);
		expect(shouldClearManualCrops(base, { ...base, fit: 'contain' })).toBe(true);
	});
});

describe('resolveItemResizerConfig & hasItemOverride', () => {
	it('returns global config reference unchanged when override is absent or empty', () => {
		expect(hasItemOverride(undefined)).toBe(false);
		expect(hasItemOverride({})).toBe(false);
		expect(resolveItemResizerConfig(DEFAULT_RESIZER_CONFIG)).toBe(DEFAULT_RESIZER_CONFIG);
		expect(resolveItemResizerConfig(DEFAULT_RESIZER_CONFIG, {})).toBe(DEFAULT_RESIZER_CONFIG);
	});

	it('merges partial overrides while inheriting non-overridden fields and sanitizing bounds', () => {
		const globalCfg = {
			...DEFAULT_RESIZER_CONFIG,
			method: 'preset' as const,
			presetId: 'ig-feed-45',
			quality: 0.9,
			targetMaxKB: 500,
			targetMinKB: 100,
		};
		const override = { quality: 0.65, width: 99999, targetMaxKB: 0 };
		expect(hasItemOverride(override)).toBe(true);
		const resolved = resolveItemResizerConfig(globalCfg, override);
		expect(resolved.presetId).toBe('ig-feed-45');
		expect(resolved.method).toBe('preset');
		expect(resolved.quality).toBe(0.65);
		expect(resolved.width).toBe(16384);
		expect(resolved.targetMaxKB).toBe(0);
		expect(resolved.targetMinKB).toBe(0);
		expect(globalCfg.quality).toBe(0.9);
	});

	it('clamps invalid override values cleanly back to safe ranges', () => {
		const resolved = resolveItemResizerConfig(DEFAULT_RESIZER_CONFIG, {
			percentage: 999,
			filter: 42 as 0,
			fillColor: 'invalid',
			outputFormat: 'webp',
		});
		expect(resolved.percentage).toBe(500);
		expect(resolved.filter).toBe(0);
		expect(resolved.fillColor).toBe('#000000');
		expect(resolved.outputFormat).toBe('webp');
	});
});

describe('resizeBoxRect (Visual Resizer non-crop scaling)', () => {
	const ir = { x: 100, y: 100, w: 400, h: 300 };

	it('scales centered box proportionally from live dimensions', () => {
		const box = resizeBoxRect(ir, 800, 600, 0.25);
		expect(box).toEqual({ x: 200, y: 175, w: 200, h: 150 });
	});

	it('anchors opposite corner during active handle drag', () => {
		const box = resizeBoxRect(ir, 1200, 900, 0.25, 'se', 1600, 1200);
		expect(box).toEqual({ x: 100, y: 100, w: 300, h: 225 });
	});

	it('clamps visual minimum box size for handle grabbability while guarding invalid scale', () => {
		const tiny = resizeBoxRect(ir, 1, 1, 0.25);
		expect(tiny.w).toBe(MIN_VISUAL_BOX);
		expect(tiny.h).toBe(MIN_VISUAL_BOX);
		const safe = resizeBoxRect(ir, 100, 50, 0);
		expect(safe.w).toBe(100);
		expect(safe.h).toBe(50);
	});
});

describe('resizePreviewScale (bounded non-crop preview)', () => {
	it('keeps original fit scale when downscaling so dashed original frame stays fixed', () => {
		const at100 = resizePreviewScale(800, 600, 1080, 1440, 1080, 1440, 1, false);
		const at73 = resizePreviewScale(800, 600, 1080, 1440, 783, 1044, 1, false);
		expect(at73).toBe(at100);
	});

	it('auto-fits upscaled output inside padded canvas so handles never clip chrome', () => {
		const cw = 800;
		const ch = 600;
		const scale = resizePreviewScale(cw, ch, 1080, 1440, 1551, 2067, 1, false);
		expect(1551 * scale).toBeLessThanOrEqual(cw - 64 + 1e-6);
		expect(2067 * scale).toBeLessThanOrEqual(ch - 64 + 1e-6);
	});

	it('keeps source fit scale in crop mode even when output exceeds source', () => {
		const base = resizePreviewScale(800, 600, 1080, 1440, 1080, 1440, 1, true);
		const upscaled = resizePreviewScale(800, 600, 1080, 1440, 2160, 2880, 1, true);
		expect(upscaled).toBe(base);
	});
});

describe('resizeCropRect (free vs aspect-locked crop frame)', () => {
	const full = { x: 0, y: 0, w: 1080, h: 1440 };

	it('resizes dragged edge independently when unlocked while anchoring opposite edge', () => {
		const narrower = resizeCropRect(full, 'e', -200, 0, 1, 1080, 1440, 0.75, false);
		expect(narrower).toEqual({ x: 0, y: 0, w: 880, h: 1440 });
		const fromTopLeft = resizeCropRect(
			{ x: 100, y: 200, w: 600, h: 800 },
			'nw',
			100,
			150,
			1,
			1080,
			1440,
			0.75,
			false,
		);
		expect(fromTopLeft).toEqual({ x: 200, y: 350, w: 500, h: 650 });
	});

	it('clamps free crop strictly inside source image bounds', () => {
		const clamped = resizeCropRect(full, 'se', 500, 500, 1, 1080, 1440, 0.75, false);
		expect(clamped).toEqual(full);
	});
});
