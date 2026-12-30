/**
 * Pure dimension, crop-rect, focal-point, and carousel slice calculations.
 *
 * Zero browser, React, or `@/` alias dependencies so this module runs identically
 * on the main thread, inside resizeWorker, and under `bun test`.
 */

import type { CropRect, FocalPoint, ResizerConfig, ResizeFit } from '../types';
import { RESIZE_PRESETS, type ResizePreset } from './resizePresets';

/** Return true for any smart-background fill fit mode. */
export function isSmartFillFit(fit: ResizeFit): boolean {
	return (
		fit === 'contain-blur' ||
		fit === 'contain-gradient' ||
		fit === 'contain-mirror' ||
		fit === 'contain-solid'
	);
}

/** Return true when exported pixels match exact target W×H (cover, stretch, or smart fill). */
export function isExactTargetFit(fit: ResizeFit): boolean {
	return fit === 'cover' || fit === 'stretch' || isSmartFillFit(fit);
}

/** Return true when Visual Resizer should edit a source aspect-ratio crop frame. */
export function isCropFrameMode(config: Pick<ResizerConfig, 'method' | 'fit'>): boolean {
	if (config.method === 'percentage' || config.method === 'carousel') return false;
	return config.fit === 'cover';
}

/**
 * Apply fit mode to compute actual output pixel dimensions.
 * Cover, stretch, and smart-fill modes always produce exact `(targetW, targetH)`.
 */
export function applyFit(
	srcW: number,
	srcH: number,
	targetW: number,
	targetH: number,
	fit: ResizeFit,
): { width: number; height: number } {
	if (srcW <= 0 || srcH <= 0 || targetW <= 0 || targetH <= 0) {
		return {
			width: Math.max(1, Math.round(targetW)),
			height: Math.max(1, Math.round(targetH)),
		};
	}
	if (isExactTargetFit(fit)) {
		return {
			width: Math.max(1, Math.round(targetW)),
			height: Math.max(1, Math.round(targetH)),
		};
	}

	const srcRatio = srcW / srcH;
	if (targetW / targetH > srcRatio) {
		return {
			width: Math.max(1, Math.round(targetH * srcRatio)),
			height: Math.max(1, Math.round(targetH)),
		};
	}
	return {
		width: Math.max(1, Math.round(targetW)),
		height: Math.max(1, Math.round(targetW / srcRatio)),
	};
}

/**
 * Calculate final output dimensions for a given image and config.
 */
export function calculateOutputDimensions(
	origWidth: number,
	origHeight: number,
	config: ResizerConfig,
): { width: number; height: number } {
	switch (config.method) {
		case 'percentage': {
			const scale = config.percentage / 100;
			return {
				width: Math.max(1, Math.round(origWidth * scale)),
				height: Math.max(1, Math.round(origHeight * scale)),
			};
		}

		case 'preset': {
			const preset = RESIZE_PRESETS.find((p) => p.id === config.presetId);
			if (!preset) return { width: origWidth, height: origHeight };
			return applyFit(origWidth, origHeight, preset.width, preset.height, config.fit);
		}

		case 'carousel': {
			const preset = RESIZE_PRESETS.find((p) => p.id === config.carouselPresetId);
			if (!preset) return { width: 1080, height: 1440 };
			return { width: preset.width, height: preset.height };
		}

		case 'pack': {
			const preset = RESIZE_PRESETS.find((p) => p.id === config.presetId);
			if (preset) return { width: preset.width, height: preset.height };
			return { width: origWidth, height: origHeight };
		}

		case 'dimensions': {
			const tw = config.width || origWidth;
			const th = config.height || origHeight;
			if (config.lockAspectRatio || isExactTargetFit(config.fit)) {
				return applyFit(origWidth, origHeight, tw, th, config.fit);
			}
			return { width: Math.max(1, Math.round(tw)), height: Math.max(1, Math.round(th)) };
		}

		default:
			return { width: origWidth, height: origHeight };
	}
}

/** Get preset metadata by ID. */
export function getPresetDimensions(presetId: string): ResizePreset | undefined {
	return RESIZE_PRESETS.find((p) => p.id === presetId);
}

/** Resolve explicit target box dimensions used for cover and smart-fill modes. */
export function getCoverTargetDimensions(
	config: ResizerConfig,
	fallbackW: number,
	fallbackH: number,
): { targetW: number; targetH: number } {
	if (config.method === 'preset') {
		const preset = RESIZE_PRESETS.find((p) => p.id === config.presetId);
		return {
			targetW: preset?.width || fallbackW,
			targetH: preset?.height || fallbackH,
		};
	}
	if (config.method === 'carousel') {
		const preset = RESIZE_PRESETS.find((p) => p.id === config.carouselPresetId);
		return {
			targetW: preset?.width || fallbackW,
			targetH: preset?.height || fallbackH,
		};
	}
	return {
		targetW: config.width || fallbackW,
		targetH: config.height || fallbackH,
	};
}

/** Clamp a crop rectangle strictly inside `(srcW, srcH)` with positive integer dims. */
export function clampCropRect(crop: CropRect, srcW: number, srcH: number): CropRect {
	const maxW = Math.max(1, Math.floor(srcW));
	const maxH = Math.max(1, Math.floor(srcH));
	const w = Math.max(1, Math.min(Math.round(crop.w), maxW));
	const h = Math.max(1, Math.min(Math.round(crop.h), maxH));
	const x = Math.max(0, Math.min(Math.round(crop.x), maxW - w));
	const y = Math.max(0, Math.min(Math.round(crop.y), maxH - h));
	return { x, y, w, h };
}

/**
 * Compute the largest source crop rectangle matching `targetW / targetH`,
 * centered on normalized `focal` (`[0..1]`, default center) and clamped to bounds.
 */
export function computeCropRectFromFocus(
	srcW: number,
	srcH: number,
	targetW: number,
	targetH: number,
	focal?: FocalPoint,
): CropRect {
	if (srcW <= 0 || srcH <= 0) return { x: 0, y: 0, w: 1, h: 1 };
	if (targetW <= 0 || targetH <= 0)
		return { x: 0, y: 0, w: Math.round(srcW), h: Math.round(srcH) };

	const srcRatio = srcW / srcH;
	const targetRatio = targetW / targetH;

	let cw: number;
	let ch: number;
	if (srcRatio > targetRatio) {
		ch = srcH;
		cw = Math.round(srcH * targetRatio);
	} else {
		cw = srcW;
		ch = Math.round(srcW / targetRatio);
	}
	cw = Math.max(1, Math.min(cw, srcW));
	ch = Math.max(1, Math.min(ch, srcH));

	const fx = Math.max(0, Math.min(1, focal?.x ?? 0.5));
	const fy = Math.max(0, Math.min(1, focal?.y ?? 0.5));
	const x = Math.round(fx * srcW - cw / 2);
	const y = Math.round(fy * srcH - ch / 2);

	return clampCropRect({ x, y, w: cw, h: ch }, srcW, srcH);
}

/** Compute centered draw rect for a source image inside `(dstW, dstH)` preserving aspect ratio. */
export function computeContainRect(
	srcW: number,
	srcH: number,
	dstW: number,
	dstH: number,
): CropRect {
	if (srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0) {
		return { x: 0, y: 0, w: Math.max(1, Math.round(dstW)), h: Math.max(1, Math.round(dstH)) };
	}
	const scale = Math.min(dstW / srcW, dstH / srcH);
	const w = Math.max(1, Math.min(dstW, Math.round(srcW * scale)));
	const h = Math.max(1, Math.min(dstH, Math.round(srcH * scale)));
	return {
		x: Math.round((dstW - w) / 2),
		y: Math.round((dstH - h) / 2),
		w,
		h,
	};
}

/**
 * Compute seamless carousel panorama strip crop rect for `slides` horizontal frames
 * of size `slideW × slideH`.
 */
export function computeCarouselStripRect(
	srcW: number,
	srcH: number,
	slideW: number,
	slideH: number,
	slides: number,
	focal?: FocalPoint,
): CropRect {
	const count = Math.max(2, Math.min(10, Math.round(slides)));
	return computeCropRectFromFocus(srcW, srcH, slideW * count, slideH, focal);
}

/**
 * Partition `stripRect` horizontally into `slides` exact adjacent slices
 * with zero gap and zero overlap (`slice[k].x === slice[k-1].x + slice[k-1].w`).
 */
export function computeCarouselSlices(stripRect: CropRect, slides: number): CropRect[] {
	const count = Math.max(2, Math.min(10, Math.round(slides)));
	const out: CropRect[] = [];
	const x0 = Math.round(stripRect.x);
	const y0 = Math.round(stripRect.y);
	const totalW = Math.max(count, Math.round(stripRect.w));
	const h = Math.max(1, Math.round(stripRect.h));

	for (let i = 0; i < count; i++) {
		const start = Math.round((i * totalW) / count);
		const end = i === count - 1 ? totalW : Math.round(((i + 1) * totalW) / count);
		out.push({
			x: x0 + start,
			y: y0,
			w: Math.max(1, end - start),
			h,
		});
	}
	return out;
}
