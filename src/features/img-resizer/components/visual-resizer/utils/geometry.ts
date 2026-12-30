import type { CropRect } from '@/features/img-resizer/types';
import { clampCropRect } from '@/features/img-resizer/lib/dimensions';
import { PADDING, type HandleId, type Rect } from './types';

/** Compute base scale so image fits inside canvas with padding, multiplied by zoom. */
export function fitScale(cw: number, ch: number, iw: number, ih: number, zoom: number): number {
	const maxW = cw - PADDING * 2;
	const maxH = ch - PADDING * 2;
	if (maxW <= 0 || maxH <= 0 || iw <= 0 || ih <= 0) return 1;
	return Math.min(maxW / iw, maxH / ih) * zoom;
}

/**
 * Compute preview scale so both the original reference frame and the target
 * output box fit inside the padded canvas in non-crop Resize mode (preventing
 * upscaled boxes from overflowing chrome or clipping handles).
 * Crop mode keeps the full source image at fixed fit scale.
 */
export function resizePreviewScale(
	cw: number,
	ch: number,
	origW: number,
	origH: number,
	targetW: number,
	targetH: number,
	zoom: number,
	cropModeActive: boolean,
): number {
	if (cropModeActive) return fitScale(cw, ch, origW, origH, zoom);
	return fitScale(cw, ch, Math.max(origW, targetW), Math.max(origH, targetH), zoom);
}

/** Compute centered image rectangle (before pan offset). */
export function imgRect(cw: number, ch: number, iw: number, ih: number, s: number): Rect {
	const w = iw * s;
	const h = ih * s;
	return { x: (cw - w) / 2, y: (ch - h) / 2, w, h };
}

/** Convert a source-pixel crop rect into canvas display coordinates. */
export function cropToCanvasRect(ir: Rect, crop: CropRect, scale: number): Rect {
	return {
		x: ir.x + crop.x * scale,
		y: ir.y + crop.y * scale,
		w: crop.w * scale,
		h: crop.h * scale,
	};
}

/** Move a source-pixel crop rectangle by canvas delta, clamped inside `(origW, origH)`. */
export function moveCropRect(
	start: CropRect,
	dxCanvas: number,
	dyCanvas: number,
	scale: number,
	origW: number,
	origH: number,
): CropRect {
	if (scale <= 0) return start;
	return clampCropRect(
		{
			x: start.x + dxCanvas / scale,
			y: start.y + dyCanvas / scale,
			w: start.w,
			h: start.h,
		},
		origW,
		origH,
	);
}

/**
 * Resize a source-pixel crop rectangle by handle drag while staying strictly
 * inside `(origW, origH)`. Locks `aspect` when `lockAspect` is true; otherwise
 * resizes the dragged edge(s) independently with opposite-edge anchoring.
 */
export function resizeCropRect(
	start: CropRect,
	handle: HandleId,
	dxCanvas: number,
	dyCanvas: number,
	scale: number,
	origW: number,
	origH: number,
	aspect: number,
	lockAspect = true,
): CropRect {
	if (scale <= 0 || (lockAspect && aspect <= 0)) return start;
	const minH = Math.min(origH, Math.max(16, Math.round(origH * 0.08)));
	const dx = dxCanvas / scale;
	const dy = dyCanvas / scale;

	if (!lockAspect) {
		const minW = Math.min(origW, Math.max(16, Math.round(origW * 0.08)));
		let x = start.x;
		let y = start.y;
		let w = start.w;
		let h = start.h;

		if (handle.includes('w')) {
			const maxW = start.x + start.w;
			w = clamp(start.w - dx, Math.min(minW, maxW), maxW);
			x = start.x + start.w - w;
		} else if (handle.includes('e')) {
			w = clamp(start.w + dx, Math.min(minW, origW - start.x), origW - start.x);
		}
		if (handle.includes('n')) {
			const maxH = start.y + start.h;
			h = clamp(start.h - dy, Math.min(minH, maxH), maxH);
			y = start.y + start.h - h;
		} else if (handle.includes('s')) {
			h = clamp(start.h + dy, Math.min(minH, origH - start.y), origH - start.y);
		}

		return clampCropRect({ x, y, w, h }, origW, origH);
	}

	const minW = Math.min(origW, Math.max(16, Math.round(minH * aspect)));
	const cx = start.x + start.w / 2;
	const cy = start.y + start.h / 2;

	let w = start.w;
	let h = start.h;

	if (handle === 'e' || handle === 'ne' || handle === 'se') w += dx;
	if (handle === 'w' || handle === 'nw' || handle === 'sw') w -= dx;
	if (handle === 's' || handle === 'se' || handle === 'sw') h += dy;
	if (handle === 'n' || handle === 'ne' || handle === 'nw') h -= dy;

	const useWidth = handle === 'e' || handle === 'w' || Math.abs(dx) >= Math.abs(dy);
	if (useWidth) {
		w = clamp(w, minW, origW);
		h = w / aspect;
		if (h > origH) {
			h = origH;
			w = h * aspect;
		}
	} else {
		h = clamp(h, minH, origH);
		w = h * aspect;
		if (w > origW) {
			w = origW;
			h = w / aspect;
		}
	}

	const nextW = Math.max(1, Math.min(origW, Math.round(w)));
	const nextH = Math.max(1, Math.min(origH, Math.round(h)));

	// Anchor opposite corner/edge for predictable drag feel
	let nextX = cx - nextW / 2;
	let nextY = cy - nextH / 2;
	if (handle.includes('w')) nextX = start.x + start.w - nextW;
	else if (handle.includes('e')) nextX = start.x;
	if (handle.includes('n')) nextY = start.y + start.h - nextH;
	else if (handle.includes('s')) nextY = start.y;

	return clampCropRect({ x: nextX, y: nextY, w: nextW, h: nextH }, origW, origH);
}

/** Minimum rendered box size (px) so handles remain grabbable at 1px outputs. */
export const MIN_VISUAL_BOX = 4;

/**
 * Compute dynamic canvas rectangle for non-crop resize preview from `(targetW, targetH)`.
 * Centers on `ir` when idle; anchors the opposite corner/edge during an active handle drag.
 * Only rendered dimensions clamp to `MIN_VISUAL_BOX` — HUD values stay exact.
 */
export function resizeBoxRect(
	ir: Rect,
	targetW: number,
	targetH: number,
	scale: number,
	activeHandle: HandleId | null = null,
	startW?: number,
	startH?: number,
): Rect {
	const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
	const bw = Math.max(MIN_VISUAL_BOX, targetW * safeScale);
	const bh = Math.max(MIN_VISUAL_BOX, targetH * safeScale);
	const cx = ir.x + ir.w / 2;
	const cy = ir.y + ir.h / 2;

	if (!activeHandle || startW === undefined || startH === undefined) {
		return { x: cx - bw / 2, y: cy - bh / 2, w: bw, h: bh };
	}

	const sbw = Math.max(MIN_VISUAL_BOX, startW * safeScale);
	const sbh = Math.max(MIN_VISUAL_BOX, startH * safeScale);
	const startLeft = cx - sbw / 2;
	const startRight = cx + sbw / 2;
	const startTop = cy - sbh / 2;
	const startBottom = cy + sbh / 2;

	let x = cx - bw / 2;
	if (activeHandle.includes('w')) x = startRight - bw;
	else if (activeHandle.includes('e')) x = startLeft;

	let y = cy - bh / 2;
	if (activeHandle.includes('n')) y = startBottom - bh;
	else if (activeHandle.includes('s')) y = startTop;

	return { x, y, w: bw, h: bh };
}

/** Legacy centered box helper for non-crop resize preview. */
export function boxRect(
	ix: number,
	iy: number,
	iw: number,
	ih: number,
	tw: number,
	th: number,
	s: number,
	offX: number,
	offY: number,
): Rect {
	const bw = tw * s;
	const bh = th * s;
	return {
		x: ix + iw / 2 - bw / 2 + offX,
		y: iy + ih / 2 - bh / 2 + offY,
		w: bw,
		h: bh,
	};
}

export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

const EDGE_LABEL_MARGIN = 4;
const EDGE_LABEL_TOP_OFFSET = 28;
const EDGE_LABEL_BOTTOM_OFFSET = 12;
const EDGE_LABEL_TOP_INSIDE_OFFSET = 12;
const EDGE_LABEL_RIGHT_OFFSET = 18;
const EDGE_LABEL_INSIDE_RIGHT_OFFSET = 14;
const EDGE_LABEL_CHAR_PX = 6;
const EDGE_LABEL_PAD_PX = 16;
const EDGE_LABEL_HEIGHT_PX = 16;
const SHORT_BOX_FLIP_PX = 72;

export interface EdgeLabelLayout {
	widthX: number;
	widthY: number;
	heightX: number;
	heightY: number;
	heightAlign: 'start' | 'end';
}

/**
 * Compute clamped canvas positions for width/height edge labels so they never
 * clip off-canvas or collide with handles or each other on tight frames.
 */
export function computeEdgeLabels(
	br: Rect,
	canvasW: number,
	canvasH: number,
	widthLabel: string,
	heightLabel: string,
): EdgeLabelLayout {
	const widthHalfEst = Math.ceil(
		(widthLabel.length * EDGE_LABEL_CHAR_PX + EDGE_LABEL_PAD_PX) / 2,
	);
	const widthX = clamp(
		br.x + br.w / 2,
		EDGE_LABEL_MARGIN + widthHalfEst,
		Math.max(EDGE_LABEL_MARGIN + widthHalfEst, canvasW - EDGE_LABEL_MARGIN - widthHalfEst),
	);
	const widthMaxY = Math.max(
		EDGE_LABEL_MARGIN,
		canvasH - EDGE_LABEL_MARGIN - EDGE_LABEL_HEIGHT_PX,
	);
	const belowY = br.y + br.h + EDGE_LABEL_BOTTOM_OFFSET;
	let widthY: number;
	if (br.y >= EDGE_LABEL_TOP_OFFSET + EDGE_LABEL_MARGIN) {
		widthY = clamp(br.y - EDGE_LABEL_TOP_OFFSET, EDGE_LABEL_MARGIN, widthMaxY);
	} else if (br.h < SHORT_BOX_FLIP_PX && belowY <= widthMaxY) {
		widthY = Math.max(EDGE_LABEL_MARGIN, belowY);
	} else {
		widthY = clamp(br.y + EDGE_LABEL_TOP_INSIDE_OFFSET, EDGE_LABEL_MARGIN, widthMaxY);
	}

	const heightLabelEst = heightLabel.length * EDGE_LABEL_CHAR_PX + EDGE_LABEL_PAD_PX;
	const heightOutsideX = br.x + br.w + EDGE_LABEL_RIGHT_OFFSET;
	const heightAlign =
		heightOutsideX + heightLabelEst <= canvasW - EDGE_LABEL_MARGIN ? 'start' : 'end';
	const heightX =
		heightAlign === 'start'
			? Math.max(EDGE_LABEL_MARGIN, heightOutsideX)
			: clamp(
					br.x + br.w - EDGE_LABEL_INSIDE_RIGHT_OFFSET,
					EDGE_LABEL_MARGIN + heightLabelEst,
					Math.max(EDGE_LABEL_MARGIN + heightLabelEst, canvasW - EDGE_LABEL_MARGIN),
				);
	const heightHalfH = EDGE_LABEL_HEIGHT_PX / 2;
	const heightY = clamp(
		br.y + br.h / 2,
		EDGE_LABEL_MARGIN + heightHalfH,
		Math.max(EDGE_LABEL_MARGIN + heightHalfH, canvasH - EDGE_LABEL_MARGIN - heightHalfH),
	);

	return { widthX, widthY, heightX, heightY, heightAlign };
}
