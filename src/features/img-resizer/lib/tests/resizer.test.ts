import { describe, expect, it } from 'bun:test';
import { DEFAULT_RESIZER_CONFIG, PLATFORM_PACKS, RESIZE_PRESETS } from '../../types';
import {
	calculateOutputDimensions,
	computeCarouselSlices,
	computeCarouselStripRect,
	computeContainRect,
	computeCropRectFromFocus,
	findPreset,
	resolvePackPresets,
	sanitizeResizerConfig,
	shouldClearManualCrops,
} from '../resizeUtils';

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
