import { describe, expect, it } from 'bun:test';
import {
	DEFAULT_AUTO_CAPTURE_CONFIG,
	OneEuroScalarFilter,
	QuadTracker,
	computeQuadArea,
	computeQuadIoU,
	isQuadConvex,
	orderQuadCorners,
	rotateQuad90CW,
} from '../quadTracker';
import type { DetectionResult, Quad } from '../scannerTypes';

const CENTER_QUAD: Quad = [
	{ x: 0.15, y: 0.15 },
	{ x: 0.85, y: 0.15 },
	{ x: 0.85, y: 0.85 },
	{ x: 0.15, y: 0.85 },
];

const SHIFTED_QUAD: Quad = [
	{ x: 0.55, y: 0.55 },
	{ x: 0.95, y: 0.55 },
	{ x: 0.95, y: 0.95 },
	{ x: 0.55, y: 0.95 },
];

function makeDetection(quad: Quad, overrides: Partial<DetectionResult> = {}): DetectionResult {
	return {
		found: true,
		isValid: true,
		score: 0.88,
		sharpness: 120,
		quad,
		...overrides,
	};
}

describe('OneEuroScalarFilter', () => {
	it('suppresses high-frequency stationary jitter', () => {
		const filter = new OneEuroScalarFilter();
		filter.filter(0.5, 0.1);
		let maxDiff = 0;
		for (let i = 1; i <= 10; i++) {
			const noisy = 0.5 + (i % 2 === 0 ? 0.02 : -0.02);
			const out = filter.filter(noisy, 0.1);
			maxDiff = Math.max(maxDiff, Math.abs(out - 0.5));
		}
		expect(maxDiff <= 0.015).toBe(true);
	});

	it('responds quickly to large jumps because cutoff scales with speed', () => {
		const filter = new OneEuroScalarFilter();
		filter.filter(0.1, 0.1);
		const jumped = filter.filter(0.9, 0.1);
		expect(jumped > 0.75).toBe(true);
	});
});

describe('quad geometry helpers', () => {
	it('computes exact area and IoU for identical and disjoint quads', () => {
		expect(Math.abs(computeQuadArea(CENTER_QUAD) - 0.49) <= 1e-6).toBe(true);
		expect(Math.abs(computeQuadIoU(CENTER_QUAD, CENTER_QUAD) - 1) <= 1e-6).toBe(true);
		const farQuad: Quad = [
			{ x: 0.0, y: 0.0 },
			{ x: 0.1, y: 0.0 },
			{ x: 0.1, y: 0.1 },
			{ x: 0.0, y: 0.1 },
		];
		expect(computeQuadIoU(CENTER_QUAD, farQuad)).toBe(0);
	});

	it('detects bow-tie concave quads and accepts convex quads', () => {
		expect(isQuadConvex(CENTER_QUAD)).toBe(true);
		const bowTie: Quad = [
			{ x: 0.1, y: 0.1 },
			{ x: 0.9, y: 0.9 },
			{ x: 0.9, y: 0.1 },
			{ x: 0.1, y: 0.9 },
		];
		expect(isQuadConvex(bowTie)).toBe(false);
	});

	it('orders scrambled corners canonically and rotates 90 degrees clockwise', () => {
		const scrambled: Quad = [CENTER_QUAD[2], CENTER_QUAD[0], CENTER_QUAD[3], CENTER_QUAD[1]];
		expect(orderQuadCorners(scrambled)).toEqual(CENTER_QUAD);

		const portrait: Quad = [
			{ x: 0.2, y: 0.1 },
			{ x: 0.6, y: 0.1 },
			{ x: 0.6, y: 0.9 },
			{ x: 0.2, y: 0.9 },
		];
		const rotated = rotateQuad90CW(portrait);
		expect(Math.abs(rotated[0].x - 0.1) <= 1e-6).toBe(true);
		expect(Math.abs(rotated[0].y - 0.2) <= 1e-6).toBe(true);
	});
});

describe('QuadTracker', () => {
	it('resets filter immediately when IoU drops below threshold', () => {
		const tracker = new QuadTracker();
		tracker.update(makeDetection(CENTER_QUAD), 0, true);
		const snapped = tracker.update(makeDetection(SHIFTED_QUAD), 100, true);
		expect(snapped.didReset).toBe(true);
		expect(Math.abs((snapped.quad?.[0].x ?? 0) - 0.55) <= 1e-6).toBe(true);
	});

	it('completes auto-capture countdown once held steady and fires once', () => {
		const tracker = new QuadTracker(undefined, {
			...DEFAULT_AUTO_CAPTURE_CONFIG,
			holdDurationMs: 1000,
		});
		// First frame establishes baseline (no velocity estimate yet).
		const s0 = tracker.update(makeDetection(CENTER_QUAD), 0, true);
		expect(s0.phase).toBe('tracking');
		expect(s0.shouldCapture).toBe(false);

		// Second steady frame starts the countdown.
		const sStart = tracker.update(makeDetection(CENTER_QUAD), 100, true);
		expect(sStart.phase).toBe('locking');
		expect(sStart.progress).toBe(0);

		const sMid = tracker.update(makeDetection(CENTER_QUAD), 600, true);
		expect(sMid.phase).toBe('locking');
		expect(Math.abs(sMid.progress - 0.5) <= 1e-6).toBe(true);

		const sFire = tracker.update(makeDetection(CENTER_QUAD), 1100, true);
		expect(sFire.phase).toBe('captured');
		expect(sFire.shouldCapture).toBe(true);
		expect(sFire.progress).toBe(1);

		const sRepeat = tracker.update(makeDetection(CENTER_QUAD), 1200, true);
		expect(sRepeat.shouldCapture).toBe(false);
	});

	it('guides user on missing doc, small coverage, and blurry frame', () => {
		const tracker = new QuadTracker();
		const missing = tracker.update(
			{ found: false, isValid: false, score: 0, sharpness: 0, quad: null },
			0,
			true,
		);
		expect(missing.phase).toBe('searching');

		const tiny: Quad = [
			{ x: 0.4, y: 0.4 },
			{ x: 0.6, y: 0.4 },
			{ x: 0.6, y: 0.6 },
			{ x: 0.4, y: 0.6 },
		];
		const tooFar = tracker.update(makeDetection(tiny), 100, true);
		expect(tooFar.hint).toContain('Move closer');

		const blurry = tracker.update(makeDetection(CENTER_QUAD, { sharpness: 10 }), 200, true);
		expect(blurry.hint).toContain('focus');
	});
});
