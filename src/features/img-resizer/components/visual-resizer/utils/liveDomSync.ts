import type { CropRect, FocalPoint } from '@/features/img-resizer/types';
import {
	computeEdgeLabels,
	cropToCanvasRect,
	imgRect,
	resizeBoxRect,
	resizePreviewScale,
} from './geometry';
import {
	BRACKET_ARM,
	BRACKET_THICK,
	CORNER_HIT_EXPAND,
	EDGE_HIT_EXPAND_LONG,
	EDGE_HIT_EXPAND_SHORT,
	EDGE_SIZE_H,
	EDGE_SIZE_W,
	type HandleId,
	type Rect,
} from './types';

export type EdgeHandleId = 'n' | 's' | 'e' | 'w';
export type CornerHandleId = 'nw' | 'ne' | 'sw' | 'se';
export type VisualLayerKey =
	| 'dimmedImg'
	| 'origDash'
	| 'clipBox'
	| 'cropInnerImg'
	| 'frameOutline'
	| 'thirds'
	| 'focal'
	| 'moveFrame'
	| 'heatmapOuter'
	| 'heatmapInner';
export type HandleSlot = 'edgeHit' | 'cornerH' | 'cornerV' | 'cornerHit';

export interface HandleDomMap {
	edgeHit: Partial<Record<EdgeHandleId, HTMLDivElement | null>>;
	cornerH: Partial<Record<CornerHandleId, HTMLDivElement | null>>;
	cornerV: Partial<Record<CornerHandleId, HTMLDivElement | null>>;
	cornerHit: Partial<Record<CornerHandleId, HTMLDivElement | null>>;
}

export interface VisualLiveDomRefs {
	dimmedImg: HTMLElement | null;
	origDash: HTMLElement | null;
	clipBox: HTMLElement | null;
	cropInnerImg: HTMLElement | null;
	frameOutline: HTMLElement | null;
	thirds: HTMLElement | null;
	focal: HTMLElement | null;
	moveFrame: HTMLElement | null;
	heatmapOuter: HTMLElement | null;
	heatmapInner: HTMLElement | null;
	handles: HandleDomMap;
}

export interface VisualTextDomNodes {
	widthLabelBox: HTMLDivElement | null;
	widthLabelText: HTMLSpanElement | null;
	heightLabelBox: HTMLDivElement | null;
	heightLabelText: HTMLSpanElement | null;
	toolbarDims: HTMLSpanElement | null;
	toolbarOrig: HTMLSpanElement | null;
	toolbarPct: HTMLDivElement | null;
	hudDims: HTMLSpanElement | null;
	hudPct: HTMLSpanElement | null;
}

export function createEmptyVisualDomRefs(): VisualLiveDomRefs {
	return {
		dimmedImg: null,
		origDash: null,
		clipBox: null,
		cropInnerImg: null,
		frameOutline: null,
		thirds: null,
		focal: null,
		moveFrame: null,
		heatmapOuter: null,
		heatmapInner: null,
		handles: { edgeHit: {}, cornerH: {}, cornerV: {}, cornerHit: {} },
	};
}

export interface VisualFrameParams {
	cw: number;
	ch: number;
	originalWidth: number;
	originalHeight: number;
	zoom: number;
	panX: number;
	panY: number;
	cropModeActive: boolean;
	lockCropOutputSize: boolean;
	targetW: number;
	targetH: number;
	crop: CropRect;
	activeHandle: HandleId | null;
	isResizeDrag: boolean;
	startW?: number | undefined;
	startH?: number | undefined;
	focalPoint: FocalPoint | null;
}

export interface VisualFrame {
	scale: number;
	ir: Rect;
	br: Rect;
	isResized: boolean;
	isUpscale: boolean;
	pctW: string;
	pctH: string;
	widthLabel: string;
	heightLabel: string;
	edgeLabels: ReturnType<typeof computeEdgeLabels>;
}

const UPSCALE_BADGE_CLASS =
	'hidden shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium whitespace-nowrap sm:inline-flex border-warning/25 bg-warning/10 text-warning';
const NORMAL_BADGE_CLASS =
	'hidden shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium whitespace-nowrap sm:inline-flex border-success/25 bg-success-soft text-success';

export function computeVisualFrame(p: VisualFrameParams): VisualFrame {
	const scale = resizePreviewScale(
		p.cw,
		p.ch,
		p.originalWidth,
		p.originalHeight,
		p.targetW,
		p.targetH,
		p.zoom,
		p.cropModeActive,
	);
	const base = imgRect(p.cw, p.ch, p.originalWidth, p.originalHeight, scale);
	const ir: Rect = { x: base.x + p.panX, y: base.y + p.panY, w: base.w, h: base.h };

	let br: Rect;
	if (p.cropModeActive) {
		br = cropToCanvasRect(ir, p.crop, scale);
	} else {
		const isUpscalingFrame = p.targetW > p.originalWidth || p.targetH > p.originalHeight;
		// Keep enlarged frames centered when auto-fit shrinks `scale`, so handles never drift off-canvas.
		const anchorHandle = p.isResizeDrag && !isUpscalingFrame ? p.activeHandle : null;
		br = resizeBoxRect(ir, p.targetW, p.targetH, scale, anchorHandle, p.startW, p.startH);
	}

	const isResized =
		!p.cropModeActive &&
		(Math.abs(br.x - ir.x) > 0.5 ||
			Math.abs(br.y - ir.y) > 0.5 ||
			Math.abs(br.w - ir.w) > 0.5 ||
			Math.abs(br.h - ir.h) > 0.5);

	const pctW = p.originalWidth > 0 ? ((p.targetW / p.originalWidth) * 100).toFixed(0) : '—';
	const pctH = p.originalHeight > 0 ? ((p.targetH / p.originalHeight) * 100).toFixed(0) : '—';
	const isUpscale = p.cropModeActive
		? p.lockCropOutputSize && (p.targetW > p.crop.w || p.targetH > p.crop.h)
		: p.targetW > p.originalWidth || p.targetH > p.originalHeight;

	const widthLabel =
		p.cropModeActive && p.lockCropOutputSize
			? `${p.crop.w}px src`
			: `${p.cropModeActive ? p.crop.w : p.targetW}px`;
	const heightLabel =
		p.cropModeActive && p.lockCropOutputSize
			? `${p.crop.h}px src`
			: `${p.cropModeActive ? p.crop.h : p.targetH}px`;
	const edgeLabels = computeEdgeLabels(br, p.cw, p.ch, widthLabel, heightLabel);

	return {
		scale,
		ir,
		br,
		isResized,
		isUpscale,
		pctW,
		pctH,
		widthLabel,
		heightLabel,
		edgeLabels,
	};
}

function setRect(el: HTMLElement | null, r: Rect): void {
	if (!el) return;
	el.style.left = `${r.x}px`;
	el.style.top = `${r.y}px`;
	el.style.width = `${r.w}px`;
	el.style.height = `${r.h}px`;
}

const EDGE_IDS: EdgeHandleId[] = ['n', 's', 'e', 'w'];
const CORNER_IDS: CornerHandleId[] = ['nw', 'ne', 'sw', 'se'];

/**
 * Push live frame geometry & HUD text directly to DOM nodes inside `rAF`
 * so pointer drags run with zero React reconciliation.
 */
export function applyVisualFrameToDom(
	dom: VisualLiveDomRefs,
	textNodes: VisualTextDomNodes,
	frame: VisualFrame,
	p: VisualFrameParams,
): void {
	const { ir, br, edgeLabels } = frame;

	setRect(dom.dimmedImg, ir);
	setRect(dom.heatmapOuter, ir);

	if (dom.origDash) {
		setRect(dom.origDash, ir);
		dom.origDash.style.opacity = frame.isResized ? '1' : '0';
	}

	if (dom.clipBox) {
		setRect(dom.clipBox, br);
		dom.clipBox.style.boxShadow =
			p.cropModeActive || frame.isResized ? '0 2px 24px rgba(0,0,0,0.45)' : '';
	}

	if (p.cropModeActive) {
		const rel: Rect = { x: ir.x - br.x, y: ir.y - br.y, w: ir.w, h: ir.h };
		setRect(dom.cropInnerImg, rel);
		setRect(dom.heatmapInner, rel);
	}

	setRect(dom.frameOutline, br);
	if (dom.thirds) {
		dom.thirds.style.display = br.w > 60 && br.h > 60 ? '' : 'none';
	}

	if (dom.focal && p.focalPoint) {
		dom.focal.style.left = `${ir.x + p.focalPoint.x * ir.w}px`;
		dom.focal.style.top = `${ir.y + p.focalPoint.y * ir.h}px`;
	}

	if (dom.moveFrame) {
		dom.moveFrame.style.left = `${br.x + BRACKET_ARM}px`;
		dom.moveFrame.style.top = `${br.y + BRACKET_ARM}px`;
		dom.moveFrame.style.width = `${Math.max(0, br.w - BRACKET_ARM * 2)}px`;
		dom.moveFrame.style.height = `${Math.max(0, br.h - BRACKET_ARM * 2)}px`;
	}

	for (const id of EDGE_IDS) {
		const el = dom.handles.edgeHit[id];
		if (!el) continue;
		const isHoriz = id === 'n' || id === 's';
		const vw = isHoriz ? EDGE_SIZE_W : EDGE_SIZE_H;
		const vh = isHoriz ? EDGE_SIZE_H : EDGE_SIZE_W;
		const padX = isHoriz ? EDGE_HIT_EXPAND_LONG : EDGE_HIT_EXPAND_SHORT;
		const padY = isHoriz ? EDGE_HIT_EXPAND_SHORT : EDGE_HIT_EXPAND_LONG;
		let vx = br.x;
		let vy = br.y;
		if (id === 'n') {
			vx = br.x + br.w / 2 - vw / 2;
			vy = br.y - vh / 2;
		} else if (id === 's') {
			vx = br.x + br.w / 2 - vw / 2;
			vy = br.y + br.h - vh / 2;
		} else if (id === 'e') {
			vx = br.x + br.w - vw / 2;
			vy = br.y + br.h / 2 - vh / 2;
		} else {
			vx = br.x - vw / 2;
			vy = br.y + br.h / 2 - vh / 2;
		}
		el.style.left = `${vx - padX}px`;
		el.style.top = `${vy - padY}px`;
	}

	for (const id of CORNER_IDS) {
		const cx = id === 'ne' || id === 'se' ? br.x + br.w : br.x;
		const cy = id === 'sw' || id === 'se' ? br.y + br.h : br.y;
		const dirX = id === 'nw' || id === 'sw' ? 1 : -1;
		const dirY = id === 'nw' || id === 'ne' ? 1 : -1;

		const hEl = dom.handles.cornerH[id];
		if (hEl) {
			hEl.style.left = `${dirX === 1 ? cx : cx - BRACKET_ARM}px`;
			hEl.style.top = `${cy - BRACKET_THICK / 2}px`;
		}
		const vEl = dom.handles.cornerV[id];
		if (vEl) {
			vEl.style.left = `${cx - BRACKET_THICK / 2}px`;
			vEl.style.top = `${dirY === 1 ? cy : cy - BRACKET_ARM}px`;
		}
		const hitEl = dom.handles.cornerHit[id];
		if (hitEl) {
			hitEl.style.left = `${(dirX === 1 ? cx : cx - BRACKET_ARM) - CORNER_HIT_EXPAND}px`;
			hitEl.style.top = `${(dirY === 1 ? cy : cy - BRACKET_ARM) - CORNER_HIT_EXPAND}px`;
		}
	}

	if (textNodes.widthLabelBox) {
		textNodes.widthLabelBox.style.left = `${edgeLabels.widthX}px`;
		textNodes.widthLabelBox.style.top = `${edgeLabels.widthY}px`;
	}
	if (textNodes.widthLabelText) textNodes.widthLabelText.textContent = frame.widthLabel;

	if (textNodes.heightLabelBox) {
		textNodes.heightLabelBox.style.left = `${edgeLabels.heightX}px`;
		textNodes.heightLabelBox.style.top = `${edgeLabels.heightY}px`;
		textNodes.heightLabelBox.style.transform =
			edgeLabels.heightAlign === 'end' ? 'translate(-100%, -50%)' : 'translateY(-50%)';
	}
	if (textNodes.heightLabelText) textNodes.heightLabelText.textContent = frame.heightLabel;

	if (textNodes.toolbarDims) textNodes.toolbarDims.textContent = `${p.targetW}×${p.targetH}`;
	if (textNodes.toolbarOrig && p.cropModeActive) {
		textNodes.toolbarOrig.textContent = `${p.crop.w}×${p.crop.h}`;
	}
	if (textNodes.toolbarPct) {
		textNodes.toolbarPct.textContent = `${frame.pctW}%`;
		textNodes.toolbarPct.className = frame.isUpscale ? UPSCALE_BADGE_CLASS : NORMAL_BADGE_CLASS;
	}

	if (textNodes.hudDims) {
		const hw = p.cropModeActive ? p.crop.w : p.targetW;
		const hh = p.cropModeActive ? p.crop.h : p.targetH;
		textNodes.hudDims.textContent = `${hw} × ${hh}`;
	}
	if (textNodes.hudPct) {
		textNodes.hudPct.textContent = `${frame.pctW}×${frame.pctH}%`;
		textNodes.hudPct.className = `font-mono text-[10px] ${frame.isUpscale ? 'text-warning' : 'text-success'}`;
	}
}
