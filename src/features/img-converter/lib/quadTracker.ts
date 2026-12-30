// ═══════════════════════════════════════════════════════════════════
// PicEdit — 1€ Filter Temporal Quad Tracker & Auto-Capture Timer
//
// Implements Casiez, Roussel & Vogel (CHI 2012) speed-adaptive low-pass
// smoothing over normalized quad corners, exact convex-quad IoU gating
// (Sutherland-Hodgman clipping), and a hysteresis auto-capture timer.
// Pure TypeScript — zero React or DOM dependencies.
// ═══════════════════════════════════════════════════════════════════

import type { DetectionResult, Point2D, Quad } from './scannerTypes';

export interface OneEuroConfig {
	/** Minimum cutoff frequency (Hz) for jitter suppression when stationary. */
	minCutoff: number;
	/** Speed coefficient increasing cutoff during fast movement. */
	beta: number;
	/** Derivative cutoff frequency (Hz). */
	dCutoff: number;
}

export interface AutoCaptureConfig {
	minScore: number;
	minSharpness: number;
	minAreaRatio: number;
	maxCornerDelta: number;
	holdDurationMs: number;
	iouResetThreshold: number;
}

export type AutoCapturePhase = 'searching' | 'tracking' | 'locking' | 'captured';

export interface QuadTrackState {
	quad: Quad | null;
	isValid: boolean;
	score: number;
	sharpness: number;
	phase: AutoCapturePhase;
	/** Auto-capture radial countdown progress in [0, 1]. */
	progress: number;
	hint: string;
	/** True on the single tick where auto-capture reaches 100%. */
	shouldCapture: boolean;
	/** True if the tracker snapped cleanly to a new quad on this tick. */
	didReset: boolean;
}

export const DEFAULT_ONE_EURO_CONFIG: OneEuroConfig = {
	minCutoff: 1.2,
	beta: 4.0,
	dCutoff: 1.0,
};

export const DEFAULT_AUTO_CAPTURE_CONFIG: AutoCaptureConfig = {
	minScore: 0.5,
	minSharpness: 45,
	minAreaRatio: 0.14,
	maxCornerDelta: 0.018,
	holdDurationMs: 1200,
	iouResetThreshold: 0.5,
};

function smoothingAlpha(cutoffHz: number, dtSeconds: number): number {
	const tau = 1 / (2 * Math.PI * Math.max(cutoffHz, 1e-4));
	return 1 / (1 + tau / dtSeconds);
}

/** 1D speed-adaptive 1€ Filter (Casiez et al., CHI 2012). */
export class OneEuroScalarFilter {
	private prevX: number | null = null;
	private prevDx = 0;

	constructor(private readonly config: OneEuroConfig = DEFAULT_ONE_EURO_CONFIG) {}

	filter(value: number, dtSeconds: number): number {
		if (!Number.isFinite(value)) return this.prevX ?? 0;
		const dt = Number.isFinite(dtSeconds) && dtSeconds > 1e-4 ? Math.min(dtSeconds, 1.0) : 0.1;

		if (this.prevX === null) {
			this.prevX = value;
			this.prevDx = 0;
			return value;
		}

		const dx = (value - this.prevX) / dt;
		const alphaD = smoothingAlpha(this.config.dCutoff, dt);
		const edx = alphaD * dx + (1 - alphaD) * this.prevDx;
		const cutoff = this.config.minCutoff + this.config.beta * Math.abs(edx);
		const alpha = smoothingAlpha(cutoff, dt);
		const filtered = alpha * value + (1 - alpha) * this.prevX;

		this.prevX = filtered;
		this.prevDx = edx;
		return filtered;
	}

	reset(): void {
		this.prevX = null;
		this.prevDx = 0;
	}
}

export function clampPoint01(p: Point2D): Point2D {
	return {
		x: Math.min(Math.max(Number.isFinite(p.x) ? p.x : 0, 0), 1),
		y: Math.min(Math.max(Number.isFinite(p.y) ? p.y : 0, 0), 1),
	};
}

function cross2(o: Point2D, a: Point2D, b: Point2D): number {
	return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

function signedPolygonArea(poly: readonly Point2D[]): number {
	let sum = 0;
	for (let i = 0; i < poly.length; i++) {
		const a = poly[i]!;
		const b = poly[(i + 1) % poly.length]!;
		sum += a.x * b.y - b.x * a.y;
	}
	return sum * 0.5;
}

export function computeQuadArea(quad: Quad): number {
	return Math.abs(signedPolygonArea(quad));
}

/** Verify strict convexity (non-degenerate, non-self-intersecting quad). */
export function isQuadConvex(quad: Quad): boolean {
	let sign = 0;
	for (let i = 0; i < 4; i++) {
		const o = quad[i]!;
		const a = quad[(i + 1) % 4]!;
		const b = quad[(i + 2) % 4]!;
		const c = cross2(o, a, b);
		if (Math.abs(c) < 1e-6) return false;
		const nextSign = c > 0 ? 1 : -1;
		if (sign === 0) sign = nextSign;
		else if (sign !== nextSign) return false;
	}
	return computeQuadArea(quad) > 1e-4;
}

/** Order 4 arbitrary points into canonical clockwise [TL, TR, BR, BL] order. */
export function orderQuadCorners(points: Quad): Quad {
	let cx = 0;
	let cy = 0;
	for (const p of points) {
		cx += p.x;
		cy += p.y;
	}
	cx *= 0.25;
	cy *= 0.25;

	const sorted = [...points].sort(
		(a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx),
	);
	let tlIdx = 0;
	let bestSum = Infinity;
	for (let i = 0; i < 4; i++) {
		const p = sorted[i]!;
		const sum = p.x + p.y;
		if (sum < bestSum) {
			bestSum = sum;
			tlIdx = i;
		}
	}
	return [
		sorted[tlIdx % 4]!,
		sorted[(tlIdx + 1) % 4]!,
		sorted[(tlIdx + 2) % 4]!,
		sorted[(tlIdx + 3) % 4]!,
	];
}

/** Map normalized corners across a 90° clockwise image rotation. */
export function rotateQuad90CW(quad: Quad): Quad {
	const rotated = quad.map((p) => clampPoint01({ x: 1 - p.y, y: p.x })) as Quad;
	return orderQuadCorners(rotated);
}

function clipPolygonHalfPlane(
	subject: readonly Point2D[],
	edgeStart: Point2D,
	edgeEnd: Point2D,
	windingSign: number,
): Point2D[] {
	const output: Point2D[] = [];
	const n = subject.length;
	if (n === 0) return output;

	const inside = (p: Point2D): boolean => cross2(edgeStart, edgeEnd, p) * windingSign >= -1e-9;

	const intersect = (a: Point2D, b: Point2D): Point2D => {
		const da = cross2(edgeStart, edgeEnd, a);
		const db = cross2(edgeStart, edgeEnd, b);
		const denom = da - db;
		if (Math.abs(denom) < 1e-12) return a;
		const t = Math.min(Math.max(da / denom, 0), 1);
		return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
	};

	for (let i = 0; i < n; i++) {
		const curr = subject[i]!;
		const prev = subject[(i + n - 1) % n]!;
		const currIn = inside(curr);
		const prevIn = inside(prev);
		if (currIn) {
			if (!prevIn) output.push(intersect(prev, curr));
			output.push(curr);
		} else if (prevIn) {
			output.push(intersect(prev, curr));
		}
	}
	return output;
}

/** Exact Intersection-over-Union between two convex quads (Sutherland-Hodgman). */
export function computeQuadIoU(a: Quad, b: Quad): number {
	const areaA = computeQuadArea(a);
	const areaB = computeQuadArea(b);
	if (areaA <= 1e-6 || areaB <= 1e-6) return 0;

	const winding = signedPolygonArea(b) >= 0 ? 1 : -1;
	let poly: Point2D[] = [...a];
	for (let i = 0; i < 4; i++) {
		poly = clipPolygonHalfPlane(poly, b[i]!, b[(i + 1) % 4]!, winding);
		if (poly.length < 3) return 0;
	}
	const inter = Math.abs(signedPolygonArea(poly));
	const union = areaA + areaB - inter;
	return union > 1e-6 ? Math.min(Math.max(inter / union, 0), 1) : 0;
}

export function maxCornerDistance(a: Quad, b: Quad): number {
	let maxDist = 0;
	for (let i = 0; i < 4; i++) {
		const dx = a[i]!.x - b[i]!.x;
		const dy = a[i]!.y - b[i]!.y;
		const d = Math.hypot(dx, dy);
		if (d > maxDist) maxDist = d;
	}
	return maxDist;
}

/**
 * Stateful temporal tracker combining 8× 1€ corner filters, IoU snap-reset,
 * and an auto-capture stability countdown.
 */
export class QuadTracker {
	private readonly filters: readonly OneEuroScalarFilter[];
	private prevRaw: Quad | null = null;
	private prevSmoothed: Quad | null = null;
	private lastTimestampMs: number | null = null;
	private stableSinceMs: number | null = null;
	private captured = false;

	constructor(
		euroConfig: OneEuroConfig = DEFAULT_ONE_EURO_CONFIG,
		private readonly autoConfig: AutoCaptureConfig = DEFAULT_AUTO_CAPTURE_CONFIG,
	) {
		this.filters = Array.from({ length: 8 }, () => new OneEuroScalarFilter(euroConfig));
	}

	reset(): void {
		for (const f of this.filters) f.reset();
		this.prevRaw = null;
		this.prevSmoothed = null;
		this.lastTimestampMs = null;
		this.stableSinceMs = null;
		this.captured = false;
	}

	acknowledgeCapture(): void {
		this.captured = false;
		this.stableSinceMs = null;
	}

	update(
		detection: DetectionResult,
		timestampMs: number,
		autoCaptureEnabled: boolean,
	): QuadTrackState {
		if (!detection.found || !detection.quad) {
			this.reset();
			return {
				quad: null,
				isValid: false,
				score: detection.score,
				sharpness: detection.sharpness,
				phase: 'searching',
				progress: 0,
				hint: 'Point camera at a document',
				shouldCapture: false,
				didReset: false,
			};
		}

		const nextRaw = orderQuadCorners(detection.quad);
		const dtSeconds =
			this.lastTimestampMs !== null
				? Math.max((timestampMs - this.lastTimestampMs) / 1000, 1e-3)
				: 0.1;
		this.lastTimestampMs = timestampMs;

		let didReset = false;
		if (
			this.prevRaw &&
			computeQuadIoU(this.prevRaw, nextRaw) < this.autoConfig.iouResetThreshold
		) {
			for (const f of this.filters) f.reset();
			this.stableSinceMs = null;
			this.captured = false;
			didReset = true;
		}

		const smoothed: Quad = [
			clampPoint01({
				x: this.filters[0]!.filter(nextRaw[0].x, dtSeconds),
				y: this.filters[1]!.filter(nextRaw[0].y, dtSeconds),
			}),
			clampPoint01({
				x: this.filters[2]!.filter(nextRaw[1].x, dtSeconds),
				y: this.filters[3]!.filter(nextRaw[1].y, dtSeconds),
			}),
			clampPoint01({
				x: this.filters[4]!.filter(nextRaw[2].x, dtSeconds),
				y: this.filters[5]!.filter(nextRaw[2].y, dtSeconds),
			}),
			clampPoint01({
				x: this.filters[6]!.filter(nextRaw[3].x, dtSeconds),
				y: this.filters[7]!.filter(nextRaw[3].y, dtSeconds),
			}),
		];

		const isValid = detection.isValid && detection.score >= this.autoConfig.minScore;
		const delta = this.prevSmoothed ? maxCornerDistance(this.prevSmoothed, smoothed) : Infinity;
		const area = computeQuadArea(smoothed);
		this.prevRaw = nextRaw;
		this.prevSmoothed = smoothed;

		if (!isValid) {
			this.stableSinceMs = null;
			return {
				quad: smoothed,
				isValid: false,
				score: detection.score,
				sharpness: detection.sharpness,
				phase: 'searching',
				progress: 0,
				hint: 'Align document edges in frame',
				shouldCapture: false,
				didReset,
			};
		}

		if (area < this.autoConfig.minAreaRatio) {
			this.stableSinceMs = null;
			return {
				quad: smoothed,
				isValid: true,
				score: detection.score,
				sharpness: detection.sharpness,
				phase: 'tracking',
				progress: 0,
				hint: 'Move closer to document',
				shouldCapture: false,
				didReset,
			};
		}

		if (detection.sharpness < this.autoConfig.minSharpness) {
			this.stableSinceMs = null;
			return {
				quad: smoothed,
				isValid: true,
				score: detection.score,
				sharpness: detection.sharpness,
				phase: 'tracking',
				progress: 0,
				hint: 'Hold steady to focus',
				shouldCapture: false,
				didReset,
			};
		}

		if (!autoCaptureEnabled) {
			this.stableSinceMs = null;
			return {
				quad: smoothed,
				isValid: true,
				score: detection.score,
				sharpness: detection.sharpness,
				phase: 'tracking',
				progress: 0,
				hint: 'Document detected — tap shutter',
				shouldCapture: false,
				didReset,
			};
		}

		if (this.captured) {
			return {
				quad: smoothed,
				isValid: true,
				score: detection.score,
				sharpness: detection.sharpness,
				phase: 'captured',
				progress: 1,
				hint: 'Captured',
				shouldCapture: false,
				didReset,
			};
		}

		if (delta > this.autoConfig.maxCornerDelta) {
			this.stableSinceMs = null;
			return {
				quad: smoothed,
				isValid: true,
				score: detection.score,
				sharpness: detection.sharpness,
				phase: 'tracking',
				progress: 0,
				hint: 'Hold steady',
				shouldCapture: false,
				didReset,
			};
		}

		if (this.stableSinceMs === null) {
			this.stableSinceMs = timestampMs;
		}
		const elapsed = Math.max(0, timestampMs - this.stableSinceMs);
		const progress = Math.min(elapsed / Math.max(this.autoConfig.holdDurationMs, 1), 1);

		if (progress >= 1) {
			this.captured = true;
			return {
				quad: smoothed,
				isValid: true,
				score: detection.score,
				sharpness: detection.sharpness,
				phase: 'captured',
				progress: 1,
				hint: 'Captured',
				shouldCapture: true,
				didReset,
			};
		}

		return {
			quad: smoothed,
			isValid: true,
			score: detection.score,
			sharpness: detection.sharpness,
			phase: 'locking',
			progress,
			hint: 'Hold steady…',
			shouldCapture: false,
			didReset,
		};
	}
}
