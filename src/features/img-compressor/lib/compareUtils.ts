export const COMPARE_ZOOM_PRESETS = [1, 2, 4, 8] as const;
export const DIFF_GAINS = [4, 8] as const;
export const DIFF_MAX_DIMENSION = 1600;
export const PIXELATED_ZOOM_THRESHOLD = 4;

export type CompareViewMode = 'split' | 'diff' | 'original' | 'compressed';
export type DiffGain = (typeof DIFF_GAINS)[number];

export interface Point {
	x: number;
	y: number;
}

export interface Size {
	w: number;
	h: number;
}

export interface TransformState {
	scale: number;
	panX: number;
	panY: number;
}

export interface DiffHeatmapResult {
	output: Uint8ClampedArray<ArrayBuffer>;
	width: number;
	height: number;
	mae: number;
	psnr: number | null;
	maxChannelDiff: number;
}

export function clampPercent(value: number): number {
	if (!Number.isFinite(value)) return 50;
	return Math.max(0, Math.min(100, value));
}

export function computeFitScale(stage: Size, image: Size): number {
	if (stage.w <= 0 || stage.h <= 0 || image.w <= 0 || image.h <= 0) return 1;
	return Math.min(stage.w / image.w, stage.h / image.h);
}

export function getMinZoom(fitScale: number): number {
	if (!Number.isFinite(fitScale) || fitScale <= 0) return 1;
	return Math.min(fitScale, 1);
}

export function getMaxZoom(fitScale: number): number {
	const safeFit = Number.isFinite(fitScale) && fitScale > 0 ? fitScale : 1;
	return Math.max(8, safeFit);
}

export function clampZoom(scale: number, fitScale: number): number {
	const min = getMinZoom(fitScale);
	const max = getMaxZoom(fitScale);
	if (!Number.isFinite(scale)) return Math.max(min, Math.min(max, fitScale || 1));
	return Math.max(min, Math.min(max, scale));
}

export function stepZoom(current: number, direction: 1 | -1, fitScale: number): number {
	const stops = Array.from(new Set([getMinZoom(fitScale), fitScale, ...COMPARE_ZOOM_PRESETS]))
		.filter((s) => s <= getMaxZoom(fitScale) + 1e-6)
		.sort((a, b) => a - b);
	const epsilon = 0.01;
	if (direction > 0) {
		const next = stops.find((s) => s > current + epsilon);
		return next !== undefined ? clampZoom(next, fitScale) : getMaxZoom(fitScale);
	}
	for (let i = stops.length - 1; i >= 0; i--) {
		const candidate = stops[i];
		if (candidate !== undefined && candidate < current - epsilon) {
			return clampZoom(candidate, fitScale);
		}
	}
	return getMinZoom(fitScale);
}

export function clampPan(
	panX: number,
	panY: number,
	scale: number,
	stage: Size,
	image: Size,
): Point {
	const renderedW = image.w * scale;
	const renderedH = image.h * scale;
	const safeX = Number.isFinite(panX) ? panX : 0;
	const safeY = Number.isFinite(panY) ? panY : 0;

	const x =
		renderedW <= stage.w
			? (stage.w - renderedW) / 2
			: Math.max(stage.w - renderedW, Math.min(0, safeX));
	const y =
		renderedH <= stage.h
			? (stage.h - renderedH) / 2
			: Math.max(stage.h - renderedH, Math.min(0, safeY));
	return { x, y };
}

export function computeFitTransform(stage: Size, image: Size): TransformState {
	const scale = computeFitScale(stage, image);
	const pan = clampPan(0, 0, scale, stage, image);
	return { scale, panX: pan.x, panY: pan.y };
}

export function zoomTowardPoint(
	state: TransformState,
	nextScale: number,
	anchor: Point,
	stage: Size,
	image: Size,
): TransformState {
	const fitScale = computeFitScale(stage, image);
	const clampedScale = clampZoom(nextScale, fitScale);
	const prevScale = state.scale > 0 ? state.scale : fitScale;
	const imgX = (anchor.x - state.panX) / prevScale;
	const imgY = (anchor.y - state.panY) / prevScale;
	const pan = clampPan(
		anchor.x - imgX * clampedScale,
		anchor.y - imgY * clampedScale,
		clampedScale,
		stage,
		image,
	);
	return { scale: clampedScale, panX: pan.x, panY: pan.y };
}

/** Map a stage-space split percentage (0..100) into the unscaled image clip percentage (0..100). */
export function computeClipPercent(
	splitPercent: number,
	state: TransformState,
	stageWidth: number,
	imageWidth: number,
): number {
	if (stageWidth <= 0 || imageWidth <= 0 || state.scale <= 0) return clampPercent(splitPercent);
	const stageSplitX = (clampPercent(splitPercent) / 100) * stageWidth;
	const imgSplitX = (stageSplitX - state.panX) / state.scale;
	return clampPercent((imgSplitX / imageWidth) * 100);
}

export function computeBoundedDiffSize(image: Size, maxDim = DIFF_MAX_DIMENSION): Size {
	const safeW = Math.max(1, Math.round(image.w));
	const safeH = Math.max(1, Math.round(image.h));
	const longest = Math.max(safeW, safeH);
	if (longest <= maxDim || maxDim <= 0) return { w: safeW, h: safeH };
	const ratio = maxDim / longest;
	return {
		w: Math.max(1, Math.round(safeW * ratio)),
		h: Math.max(1, Math.round(safeH * ratio)),
	};
}

/**
 * Compute an amplified absolute RGB difference heatmap plus MAE/PSNR metrics.
 * Fully transparent pixels in both inputs are excluded from visible RGB artifacts
 * (matching zeroed alpha output). Runs in O(W * H) time and O(W * H) space.
 */
export function computeDiffHeatmap(
	orig: Uint8ClampedArray,
	comp: Uint8ClampedArray,
	width: number,
	height: number,
	gain: DiffGain,
	outBuffer?: Uint8ClampedArray<ArrayBuffer>,
): DiffHeatmapResult {
	const pixelCount = Math.max(0, Math.floor(width) * Math.floor(height));
	const byteLength = pixelCount * 4;
	if (orig.length < byteLength || comp.length < byteLength) {
		throw new RangeError('Diff image buffers are smaller than width * height * 4.');
	}

	const output =
		outBuffer && outBuffer.length >= byteLength
			? outBuffer
			: new Uint8ClampedArray(new ArrayBuffer(byteLength));

	if (pixelCount === 0) {
		return { output, width: 0, height: 0, mae: 0, psnr: null, maxChannelDiff: 0 };
	}

	let sumAbs = 0;
	let sumSq = 0;
	let maxChannelDiff = 0;

	for (let i = 0; i < byteLength; i += 4) {
		const a1 = orig[i + 3] ?? 255;
		const a2 = comp[i + 3] ?? 255;
		if (a1 === 0 && a2 === 0) {
			output[i] = 0;
			output[i + 1] = 0;
			output[i + 2] = 0;
			output[i + 3] = 255;
			continue;
		}

		const dr = Math.abs((orig[i] ?? 0) - (comp[i] ?? 0));
		const dg = Math.abs((orig[i + 1] ?? 0) - (comp[i + 1] ?? 0));
		const db = Math.abs((orig[i + 2] ?? 0) - (comp[i + 2] ?? 0));
		const da = Math.abs(a1 - a2);

		sumAbs += dr + dg + db;
		sumSq += dr * dr + dg * dg + db * db;
		const localMax = Math.max(dr, dg, db, da);
		if (localMax > maxChannelDiff) maxChannelDiff = localMax;

		output[i] = Math.min(255, Math.max(dr, da) * gain);
		output[i + 1] = Math.min(255, Math.max(dg, da) * gain);
		output[i + 2] = Math.min(255, Math.max(db, da) * gain);
		output[i + 3] = 255;
	}

	const channelCount = pixelCount * 3;
	const mae = sumAbs / channelCount;
	const mse = sumSq / channelCount;
	const psnr = mse === 0 ? null : 10 * Math.log10((255 * 255) / mse);

	return { output, width, height, mae, psnr, maxChannelDiff };
}

export interface DiffPixelCache {
	orig: Uint8ClampedArray;
	comp: Uint8ClampedArray;
	out: Uint8ClampedArray<ArrayBuffer>;
	width: number;
	height: number;
}

async function decodeOrientedBitmap(blob: Blob): Promise<ImageBitmap> {
	try {
		return await createImageBitmap(blob, { imageOrientation: 'from-image' });
	} catch {
		return createImageBitmap(blob);
	}
}

/** Decode both blobs to a bounded RGBA pair for lazy Diff heatmap rendering. */
export async function loadDiffPixelCache(
	origBlob: Blob,
	compBlob: Blob,
	isCancelled: () => boolean,
): Promise<DiffPixelCache | null> {
	let origBmp: ImageBitmap | null = null;
	let compBmp: ImageBitmap | null = null;
	let scratch: HTMLCanvasElement | null = null;
	try {
		[origBmp, compBmp] = await Promise.all([
			decodeOrientedBitmap(origBlob),
			decodeOrientedBitmap(compBlob),
		]);
		if (isCancelled()) return null;
		const { w, h } = computeBoundedDiffSize({ w: origBmp.width, h: origBmp.height });
		scratch = document.createElement('canvas');
		scratch.width = w;
		scratch.height = h;
		const ctx = scratch.getContext('2d', { willReadFrequently: true });
		if (!ctx) throw new Error('Canvas 2D unavailable');
		ctx.drawImage(origBmp, 0, 0, w, h);
		const orig = ctx.getImageData(0, 0, w, h).data;
		ctx.clearRect(0, 0, w, h);
		ctx.drawImage(compBmp, 0, 0, w, h);
		const comp = ctx.getImageData(0, 0, w, h).data;
		return {
			orig,
			comp,
			out: new Uint8ClampedArray(new ArrayBuffer(w * h * 4)),
			width: w,
			height: h,
		};
	} finally {
		origBmp?.close();
		compBmp?.close();
		if (scratch) {
			scratch.width = 0;
			scratch.height = 0;
		}
	}
}

export function renderDiffCacheToCanvas(
	canvas: HTMLCanvasElement,
	cache: DiffPixelCache,
	gain: DiffGain,
): DiffHeatmapResult {
	const res = computeDiffHeatmap(
		cache.orig,
		cache.comp,
		cache.width,
		cache.height,
		gain,
		cache.out,
	);
	if (canvas.width !== cache.width) canvas.width = cache.width;
	if (canvas.height !== cache.height) canvas.height = cache.height;
	canvas
		.getContext('2d')
		?.putImageData(new ImageData(res.output, cache.width, cache.height), 0, 0);
	return res;
}
