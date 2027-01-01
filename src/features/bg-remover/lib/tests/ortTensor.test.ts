import { describe, expect, test } from 'bun:test';
import { sha256Hex } from '../modelStore';
import {
	applyAlphaMaskToRgba,
	bilinearUpsampleMask,
	computeWorkingDimensions,
	float16BitsToNumber,
	fuseConsensusMasks,
	MAX_WORKING_SIDE_DESKTOP,
	MAX_WORKING_SIDE_MOBILE,
	normalizeOutputMask,
	rgbaToNchwFloat32,
	validateMaskStats,
} from '../ortTensor';

describe('ORT tensor preprocessing & postprocessing math', () => {
	test('caps working dimensions while preserving aspect ratio', () => {
		expect(computeWorkingDimensions(800, 600, MAX_WORKING_SIDE_DESKTOP)).toEqual({
			width: 800,
			height: 600,
			scaled: false,
		});
		expect(computeWorkingDimensions(4000, 2000, MAX_WORKING_SIDE_DESKTOP)).toEqual({
			width: 1600,
			height: 800,
			scaled: true,
		});
		expect(computeWorkingDimensions(2560, 1280, MAX_WORKING_SIDE_MOBILE)).toEqual({
			width: 1280,
			height: 640,
			scaled: true,
		});
	});

	test('converts RGBA to NCHW for minus-one-to-one (MODNet)', () => {
		// 2x1 pixels: black (0,0,0) and white (255,255,255)
		const rgba = new Uint8Array([0, 0, 0, 255, 255, 255, 255, 128]);
		const nchw = rgbaToNchwFloat32(rgba, 2, 1, 'minus-one-to-one');
		expect(nchw.length).toBe(6);
		expect(nchw[0]).toBeCloseTo(-1, 5);
		expect(nchw[1]).toBeCloseTo(1, 5);
		expect(nchw[2]).toBeCloseTo(-1, 5);
		expect(nchw[3]).toBeCloseTo(1, 5);
		expect(nchw[4]).toBeCloseTo(-1, 5);
		expect(nchw[5]).toBeCloseTo(1, 5);
	});

	test('converts RGBA to NCHW for imagenet and imagenet-max-scaled', () => {
		const rgba = new Uint8Array([128, 64, 32, 255]);
		const imagenet = rgbaToNchwFloat32(rgba, 1, 1, 'imagenet');
		expect(imagenet[0]).toBeCloseTo((128 / 255 - 0.485) / 0.229, 4);
		expect(imagenet[1]).toBeCloseTo((64 / 255 - 0.456) / 0.224, 4);
		expect(imagenet[2]).toBeCloseTo((32 / 255 - 0.406) / 0.225, 4);

		const maxScaled = rgbaToNchwFloat32(rgba, 1, 1, 'imagenet-max-scaled');
		expect(maxScaled[0]).toBeCloseTo((1 - 0.485) / 0.229, 4);
		expect(maxScaled[1]).toBeCloseTo((0.5 - 0.456) / 0.224, 4);
		expect(maxScaled[2]).toBeCloseTo((0.25 - 0.406) / 0.225, 4);

		// All-black image avoids divide-by-zero
		const black = rgbaToNchwFloat32(
			new Uint8Array([0, 0, 0, 255]),
			1,
			1,
			'imagenet-max-scaled',
		);
		expect(Number.isFinite(black[0]!)).toBe(true);
	});

	test('normalizes model outputs via min-max, clamp-01, and sigmoid', () => {
		const mm = normalizeOutputMask(new Float32Array([2, 4, 6]), 'min-max');
		expect(mm[0]).toBeCloseTo(0, 5);
		expect(mm[1]).toBeCloseTo(0.5, 5);
		expect(mm[2]).toBeCloseTo(1, 5);

		const flat = normalizeOutputMask(new Float32Array([3, 3, 3]), 'min-max');
		expect(Array.from(flat)).toEqual([0, 0, 0]);

		const clamped = normalizeOutputMask(
			new Float32Array([-0.2, 0.4, 1.8, Number.NaN]),
			'clamp-01',
		);
		expect(clamped[0]).toBeCloseTo(0, 5);
		expect(clamped[1]).toBeCloseTo(0.4, 5);
		expect(clamped[2]).toBeCloseTo(1, 5);
		expect(clamped[3]).toBeCloseTo(0, 5);

		const sig = normalizeOutputMask(new Float32Array([-100, 0, 100, Number.NaN]), 'sigmoid');
		expect(sig[0]).toBeCloseTo(0, 5);
		expect(sig[1]).toBeCloseTo(0.5, 5);
		expect(sig[2]).toBeCloseTo(1, 5);
		expect(sig[3]).toBeCloseTo(0, 5);

		const leveled = normalizeOutputMask(new Float32Array([-4, 0, 4]), 'sigmoid', {
			low: 8 / 255,
			high: 247 / 255,
		});
		expect(leveled[0]).toBe(0);
		expect(leveled[1]).toBeCloseTo(0.5, 4);
		expect(leveled[2]).toBe(1);

		const logitCal = normalizeOutputMask(new Float32Array([0, 1]), 'sigmoid', undefined, {
			scale: 1.5,
			bias: -0.5,
		});
		expect(logitCal[0]).toBeCloseTo(1 / (1 + Math.exp(0.5)), 5);
		expect(logitCal[1]).toBeCloseTo(1 / (1 + Math.exp(-1.0)), 5);
	});

	test('fuseConsensusMasks pools unbiased logits to keep fine wisps and cancel false chunks', () => {
		// px0: agreed solid FG (250, 245) -> high FG (>= 250)
		// px1: agreed soft wisp (160, 150) -> preserved (~160+)
		// px2: fine hair wisp primary kept, secondary dropped (153, 2) -> preserved (~105, NOT crushed!)
		// px3: secondary missed white window chunk (0, 255) -> suppressed (<= 6)
		const primary = new Uint8Array([
			10, 20, 30, 250, 40, 50, 60, 160, 70, 80, 90, 153, 100, 110, 120, 0,
		]);
		const secondary = new Uint8Array([1, 2, 3, 245, 4, 5, 6, 150, 7, 8, 9, 2, 10, 11, 12, 255]);
		const fused = fuseConsensusMasks(primary, secondary);
		expect(fused[3]).toBeGreaterThanOrEqual(249);
		expect(fused[7]).toBeGreaterThanOrEqual(158);
		expect(fused[11]).toBeGreaterThanOrEqual(85);
		expect(fused[11]).toBeLessThanOrEqual(120);
		expect(fused[15]).toBeLessThanOrEqual(6);

		// Inverting primaryAlphaLogit restores unbiased primary wisps so double-shifting never erodes hair.
		const unbiased = fuseConsensusMasks(primary, secondary, {
			primaryAlphaLogit: { scale: 1.5, bias: -0.5 },
		});
		expect(unbiased[11]!).toBeGreaterThan(fused[11]!);

		// RGB always comes from primary without mutating input arrays.
		expect(Array.from(fused.slice(0, 3))).toEqual([10, 20, 30]);
		expect(primary[11]).toBe(153);
	});

	test('bilinear upsamples mask and applies alpha without mutating input', () => {
		const src = new Float32Array([0, 1, 0, 1]);
		const upsampled = bilinearUpsampleMask(src, 2, 2, 3, 2);
		expect(Array.from(upsampled)).toEqual([0, 128, 255, 0, 128, 255]);

		const rgba = new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]);
		const out = applyAlphaMaskToRgba(rgba, new Uint8Array([100, 200]));
		expect(Array.from(out)).toEqual([10, 20, 30, 100, 40, 50, 60, 200]);
		expect(rgba[3]).toBe(255);
	});

	test('decodes IEEE-754 float16 bits and computes SHA-256 hex digest', async () => {
		expect(float16BitsToNumber(0x0000)).toBe(0);
		expect(float16BitsToNumber(0x3c00)).toBe(1);
		expect(float16BitsToNumber(0xc000)).toBe(-2);
		expect(Number.isNaN(float16BitsToNumber(0x7e00))).toBe(true);

		const digest = await sha256Hex(new ArrayBuffer(0));
		expect(digest).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
	});

	test('validateMaskStats rejects empty, NaN, all-zero, and flat sigmoid outputs', () => {
		expect(validateMaskStats(new Float32Array(0), 'sigmoid').valid).toBe(false);
		expect(validateMaskStats(new Float32Array([Number.NaN, Number.NaN]), 'sigmoid').valid).toBe(
			false,
		);
		expect(validateMaskStats(new Float32Array([0.1, Number.NaN, 0.9]), 'clamp-01').valid).toBe(
			false,
		);
		expect(validateMaskStats(new Float32Array([0, 0, 0, 0]), 'min-max').valid).toBe(false);
		expect(validateMaskStats(new Float32Array([0, 0, 0, 0]), 'clamp-01').valid).toBe(false);
		expect(validateMaskStats(new Float32Array([0.5, 0.5, 0.5, 0.5]), 'sigmoid').valid).toBe(
			false,
		);
		expect(validateMaskStats(new Float32Array([1, 1, 1, 1]), 'sigmoid').valid).toBe(false);

		const ok = validateMaskStats(new Float32Array([0.0, 0.2, 0.8, 1.0]), 'sigmoid');
		expect(ok.valid).toBe(true);
		expect(ok.min).toBeCloseTo(0, 5);
		expect(ok.max).toBeCloseTo(1, 5);
		expect(ok.mean).toBeCloseTo(0.5, 5);
		expect(ok.range).toBeCloseTo(1, 5);

		// Valid single-pixel mask and solid clamp-01 mask pass
		expect(validateMaskStats(new Float32Array([0.8]), 'sigmoid').valid).toBe(true);
		expect(validateMaskStats(new Float32Array([1, 1, 1, 1]), 'clamp-01').valid).toBe(true);
	});
});
