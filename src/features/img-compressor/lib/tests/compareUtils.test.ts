import { describe, expect, it } from 'bun:test';
import {
	computeBoundedDiffSize,
	computeClipPercent,
	computeDiffHeatmap,
	computeFitScale,
	computeFitTransform,
	clampPan,
	stepZoom,
	zoomTowardPoint,
} from '../compareUtils';

describe('compareUtils zoom and pan geometry', () => {
	it('computes fit transform centered inside stage', () => {
		const stage = { w: 800, h: 400 };
		const image = { w: 1600, h: 1600 };
		expect(computeFitScale(stage, image)).toBe(0.25);
		expect(computeFitTransform(stage, image)).toEqual({
			scale: 0.25,
			panX: 200,
			panY: 0,
		});
	});

	it('keeps cursor anchor fixed while zooming toward pointer', () => {
		const stage = { w: 800, h: 600 };
		const image = { w: 800, h: 600 };
		const start = computeFitTransform(stage, image);
		const anchor = { x: 200, y: 150 };
		const zoomed = zoomTowardPoint(start, 2, anchor, stage, image);

		expect(zoomed.scale).toBe(2);
		expect((anchor.x - zoomed.panX) / zoomed.scale).toBeCloseTo(200, 6);
		expect((anchor.y - zoomed.panY) / zoomed.scale).toBeCloseTo(150, 6);
	});

	it('clamps pan inside bounds and centers axes smaller than stage', () => {
		const stage = { w: 800, h: 600 };
		const image = { w: 400, h: 600 };
		expect(clampPan(50, -50, 1, stage, image)).toEqual({ x: 200, y: 0 });
		expect(clampPan(500, -1000, 2, stage, image)).toEqual({ x: 0, y: -600 });
		expect(clampPan(-500, 100, 2, stage, image)).toEqual({ x: 0, y: 0 });
	});

	it('steps cleanly across fit and preset zoom stops', () => {
		const fitScale = 0.5;
		expect(stepZoom(fitScale, 1, fitScale)).toBe(1);
		expect(stepZoom(1, 1, fitScale)).toBe(2);
		expect(stepZoom(2, 1, fitScale)).toBe(4);
		expect(stepZoom(4, 1, fitScale)).toBe(8);
		expect(stepZoom(8, 1, fitScale)).toBe(8);
		expect(stepZoom(1, -1, fitScale)).toBe(0.5);
	});

	it('maps stage split percentage to image clip percentage under zoom and pan', () => {
		expect(computeClipPercent(50, { scale: 1, panX: 0, panY: 0 }, 800, 800)).toBe(50);
		expect(computeClipPercent(50, { scale: 4, panX: -200, panY: 0 }, 800, 800)).toBeCloseTo(
			18.75,
			6,
		);
		expect(computeClipPercent(50, { scale: 4, panX: 500, panY: 0 }, 800, 800)).toBe(0);
	});

	it('bounds diff canvas size while preserving aspect ratio', () => {
		expect(computeBoundedDiffSize({ w: 800, h: 600 }, 1600)).toEqual({ w: 800, h: 600 });
		expect(computeBoundedDiffSize({ w: 3200, h: 1600 }, 1600)).toEqual({ w: 1600, h: 800 });
	});
});

describe('computeDiffHeatmap', () => {
	it('reports zero MAE and null PSNR for identical pixels', () => {
		const px = new Uint8ClampedArray([10, 20, 30, 255, 200, 100, 50, 255]);
		const res = computeDiffHeatmap(px, px, 2, 1, 4);
		expect(res.mae).toBe(0);
		expect(res.psnr).toBeNull();
		expect(res.maxChannelDiff).toBe(0);
		expect(Array.from(res.output)).toEqual([0, 0, 0, 255, 0, 0, 0, 255]);
	});

	it('amplifies absolute RGB deltas, clamps to 255, and computes exact MAE/PSNR', () => {
		const orig = new Uint8ClampedArray([100, 50, 20, 255]);
		const comp = new Uint8ClampedArray([110, 50, 100, 255]);
		const res = computeDiffHeatmap(orig, comp, 1, 1, 4);
		expect(Array.from(res.output)).toEqual([40, 0, 255, 255]);
		expect(res.mae).toBeCloseTo(30, 6);
		const expectedMse = (10 * 10 + 0 + 80 * 80) / 3;
		expect(res.psnr).toBeCloseTo(10 * Math.log10((255 * 255) / expectedMse), 6);
		expect(res.maxChannelDiff).toBe(80);
	});

	it('ignores garbage RGB when both pixels are fully transparent, but surfaces alpha-only diffs', () => {
		const orig = new Uint8ClampedArray([255, 0, 0, 0, 100, 100, 100, 255]);
		const comp = new Uint8ClampedArray([0, 255, 0, 0, 100, 100, 100, 235]);
		const res = computeDiffHeatmap(orig, comp, 2, 1, 8);
		expect(Array.from(res.output.slice(0, 4))).toEqual([0, 0, 0, 255]);
		expect(Array.from(res.output.slice(4, 8))).toEqual([160, 160, 160, 255]);
		expect(res.mae).toBe(0);
		expect(res.psnr).toBeNull();
		expect(res.maxChannelDiff).toBe(20);
	});

	it('throws on undersized buffers', () => {
		const small = new Uint8ClampedArray(3);
		expect(() => computeDiffHeatmap(small, small, 1, 1, 4)).toThrow(/smaller/);
	});
});
