// ═══════════════════════════════════════════════════════════════════
// PicEdit — Pure ONNX Tensor & Mask Helpers (Zero DOM / ORT / React)
//
// Implements exact preprocessing, output normalization, and bilinear
// mask upsampling contracts verified against each model's card.
// ═══════════════════════════════════════════════════════════════════

import type { ModelNormalization, ModelPostProcess } from './modelRegistry';

export const MAX_WORKING_SIDE_DESKTOP = 1600;
export const MAX_WORKING_SIDE_MOBILE = 1280;

const IMAGENET_MEAN = [0.485, 0.456, 0.406] as const;
const IMAGENET_STD = [0.229, 0.224, 0.225] as const;

function clamp01(value: number): number {
	if (!Number.isFinite(value)) return 0;
	if (value <= 0) return 0;
	if (value >= 1) return 1;
	return value;
}

/** Caps working image resolution (preserving aspect ratio) so 4K photos never OOM. */
export function computeWorkingDimensions(
	srcWidth: number,
	srcHeight: number,
	maxSide = MAX_WORKING_SIDE_DESKTOP,
): { width: number; height: number; scaled: boolean } {
	if (srcWidth <= 0 || srcHeight <= 0 || maxSide <= 0) {
		return { width: Math.max(0, srcWidth), height: Math.max(0, srcHeight), scaled: false };
	}
	const longest = Math.max(srcWidth, srcHeight);
	if (longest <= maxSide) {
		return { width: srcWidth, height: srcHeight, scaled: false };
	}
	const scale = maxSide / longest;
	return {
		width: Math.max(1, Math.round(srcWidth * scale)),
		height: Math.max(1, Math.round(srcHeight * scale)),
		scaled: true,
	};
}

/**
 * Converts RGBA8 pixel data into an NCHW `Float32Array` (`[1, 3, H, W]`).
 * - `'imagenet'`: `(px / 255 - mean) / std` (BiRefNet_lite)
 * - `'imagenet-max-scaled'`: `(px / maxPx - mean) / std` (u2netp rembg contract)
 * - `'minus-one-to-one'`: `px / 127.5 - 1` (MODNet)
 */
export function rgbaToNchwFloat32(
	rgba: Uint8Array | Uint8ClampedArray,
	width: number,
	height: number,
	normalization: ModelNormalization,
): Float32Array {
	const npx = width * height;
	if (width <= 0 || height <= 0 || rgba.length < npx * 4) {
		throw new Error(`Invalid RGBA input buffer for tensor conversion (${width}x${height})`);
	}

	const out = new Float32Array(npx * 3);
	const gOffset = npx;
	const bOffset = npx * 2;

	if (normalization === 'minus-one-to-one') {
		for (let i = 0; i < npx; i++) {
			const p = i * 4;
			out[i] = (rgba[p] ?? 0) / 127.5 - 1;
			out[gOffset + i] = (rgba[p + 1] ?? 0) / 127.5 - 1;
			out[bOffset + i] = (rgba[p + 2] ?? 0) / 127.5 - 1;
		}
		return out;
	}

	let denom = 255;
	if (normalization === 'imagenet-max-scaled') {
		let maxPx = 0;
		for (let i = 0; i < npx; i++) {
			const p = i * 4;
			const r = rgba[p] ?? 0;
			const g = rgba[p + 1] ?? 0;
			const b = rgba[p + 2] ?? 0;
			if (r > maxPx) maxPx = r;
			if (g > maxPx) maxPx = g;
			if (b > maxPx) maxPx = b;
		}
		denom = maxPx > 0 ? maxPx : 255;
	}

	const [mr, mg, mb] = IMAGENET_MEAN;
	const [sr, sg, sb] = IMAGENET_STD;
	for (let i = 0; i < npx; i++) {
		const p = i * 4;
		out[i] = ((rgba[p] ?? 0) / denom - mr) / sr;
		out[gOffset + i] = ((rgba[p + 1] ?? 0) / denom - mg) / sg;
		out[bOffset + i] = ((rgba[p + 2] ?? 0) / denom - mb) / sb;
	}
	return out;
}

/** Converts a single-channel model output tensor into `[0, 1]` matte floats. */
export function normalizeOutputMask(
	raw: ArrayLike<number>,
	postProcess: ModelPostProcess,
): Float32Array {
	const len = raw.length;
	const out = new Float32Array(len);
	if (len === 0) return out;

	if (postProcess === 'sigmoid') {
		for (let i = 0; i < len; i++) {
			const v = raw[i] ?? 0;
			if (!Number.isFinite(v)) {
				out[i] = 0;
				continue;
			}
			const clamped = Math.max(-60, Math.min(60, v));
			out[i] = clamp01(1 / (1 + Math.exp(-clamped)));
		}
		return out;
	}

	if (postProcess === 'clamp-01') {
		for (let i = 0; i < len; i++) {
			out[i] = clamp01(raw[i] ?? 0);
		}
		return out;
	}

	// min-max normalization (u2netp saliency map contract)
	let minVal = Number.POSITIVE_INFINITY;
	let maxVal = Number.NEGATIVE_INFINITY;
	for (let i = 0; i < len; i++) {
		const v = raw[i] ?? 0;
		if (!Number.isFinite(v)) continue;
		if (v < minVal) minVal = v;
		if (v > maxVal) maxVal = v;
	}
	const range = maxVal - minVal;
	if (!Number.isFinite(range) || range <= 1e-6) {
		return out;
	}
	for (let i = 0; i < len; i++) {
		out[i] = clamp01(((raw[i] ?? minVal) - minVal) / range);
	}
	return out;
}

export interface MaskValidationResult {
	valid: boolean;
	min: number;
	max: number;
	mean: number;
	range: number;
	nonFiniteCount: number;
	reason?: string;
}

/**
 * Checks a normalized `[0, 1]` matte mask for degenerate silent-failure outputs
 * (empty, non-finite/NaN, all-zero transparent, or flat sigmoid constants).
 */
export function validateMaskStats(
	mask: Float32Array,
	postProcess: ModelPostProcess,
): MaskValidationResult {
	const len = mask.length;
	if (len === 0) {
		return {
			valid: false,
			min: 0,
			max: 0,
			mean: 0,
			range: 0,
			nonFiniteCount: 0,
			reason: 'Model returned an empty alpha mask',
		};
	}

	let min = Number.POSITIVE_INFINITY;
	let max = Number.NEGATIVE_INFINITY;
	let sum = 0;
	let finiteCount = 0;
	let nonFiniteCount = 0;

	for (let i = 0; i < len; i++) {
		const v = mask[i] ?? Number.NaN;
		if (!Number.isFinite(v)) {
			nonFiniteCount++;
			continue;
		}
		finiteCount++;
		sum += v;
		if (v < min) min = v;
		if (v > max) max = v;
	}

	if (finiteCount === 0) {
		return {
			valid: false,
			min: 0,
			max: 0,
			mean: 0,
			range: 0,
			nonFiniteCount,
			reason: 'Model output contained only NaN or non-finite values',
		};
	}

	const mean = sum / finiteCount;
	const range = max - min;

	if (nonFiniteCount > 0) {
		return {
			valid: false,
			min,
			max,
			mean,
			range,
			nonFiniteCount,
			reason: `Model output contained ${nonFiniteCount} NaN or non-finite values`,
		};
	}

	if (max <= 1e-4) {
		return {
			valid: false,
			min,
			max,
			mean,
			range,
			nonFiniteCount: 0,
			reason: 'Model returned an all-zero transparent mask (possible GPU pipeline failure)',
		};
	}

	if (postProcess === 'sigmoid' && len > 1 && range <= 1e-5) {
		return {
			valid: false,
			min,
			max,
			mean,
			range,
			nonFiniteCount: 0,
			reason: `Model returned a completely flat sigmoid mask (value=${mean.toFixed(4)}; possible GPU pipeline failure)`,
		};
	}

	return { valid: true, min, max, mean, range, nonFiniteCount: 0 };
}

/** Bilinearly upsamples a `[0, 1]` matte mask to `[0, 255]` alpha bytes. */
export function bilinearUpsampleMask(
	src: Float32Array,
	srcW: number,
	srcH: number,
	dstW: number,
	dstH: number,
): Uint8Array {
	const dst = new Uint8Array(dstW * dstH);
	if (srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0 || src.length < srcW * srcH) {
		return dst;
	}

	if (srcW === dstW && srcH === dstH) {
		for (let i = 0; i < dst.length; i++) {
			dst[i] = Math.round(clamp01(src[i] ?? 0) * 255);
		}
		return dst;
	}

	const xRatio = dstW > 1 ? (srcW - 1) / (dstW - 1) : 0;
	const yRatio = dstH > 1 ? (srcH - 1) / (dstH - 1) : 0;

	for (let y = 0; y < dstH; y++) {
		const sy = y * yRatio;
		const y0 = Math.floor(sy);
		const y1 = Math.min(srcH - 1, y0 + 1);
		const wy = sy - y0;
		const row0 = y0 * srcW;
		const row1 = y1 * srcW;
		const dstRow = y * dstW;

		for (let x = 0; x < dstW; x++) {
			const sx = x * xRatio;
			const x0 = Math.floor(sx);
			const x1 = Math.min(srcW - 1, x0 + 1);
			const wx = sx - x0;

			const p00 = src[row0 + x0] ?? 0;
			const p10 = src[row0 + x1] ?? 0;
			const p01 = src[row1 + x0] ?? 0;
			const p11 = src[row1 + x1] ?? 0;

			const top = p00 + (p10 - p00) * wx;
			const bot = p01 + (p11 - p01) * wx;
			dst[dstRow + x] = Math.round(clamp01(top + (bot - top) * wy) * 255);
		}
	}

	return dst;
}

/** Copies source RGBA pixels and replaces the alpha channel with `alphaMask`. */
export function applyAlphaMaskToRgba(rgba: Uint8Array, alphaMask: Uint8Array): Uint8Array {
	const out = rgba.slice();
	const npx = Math.min(alphaMask.length, Math.floor(out.length / 4));
	for (let i = 0; i < npx; i++) {
		out[i * 4 + 3] = alphaMask[i] ?? 0;
	}
	return out;
}

/** Converts an IEEE-754 binary16 bit pattern to JS float64 (for FP16 tensor outputs). */
export function float16BitsToNumber(bits: number): number {
	const sign = (bits & 0x8000) !== 0 ? -1 : 1;
	const exp = (bits >> 10) & 0x1f;
	const mant = bits & 0x03ff;
	if (exp === 0) return sign * Math.pow(2, -14) * (mant / 1024);
	if (exp === 0x1f) return mant === 0 ? sign * Infinity : Number.NaN;
	return sign * Math.pow(2, exp - 15) * (1 + mant / 1024);
}
