'use client';

import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { FocalPoint } from '@/features/img-resizer/types';
import {
	applyVisualFrameToDom,
	computeVisualFrame,
	createEmptyVisualDomRefs,
	type CornerHandleId,
	type EdgeHandleId,
	type HandleSlot,
	type VisualLayerKey,
	type VisualLiveDomRefs,
} from '../utils/liveDomSync';
import type { ToolbarLiveRefs } from '../utils/types';
import type { LiveInteractionSnapshot } from './useResizeInteraction';

export interface VisualLiveContext {
	cSize: { w: number; h: number };
	originalWidth: number;
	originalHeight: number;
	zoom: number;
	cropModeActive: boolean;
	lockCropOutputSize: boolean;
	focalPoint: FocalPoint | null;
}

export interface UseVisualLiveRefsReturn {
	widthLabelBoxRef: React.RefObject<HTMLDivElement | null>;
	widthLabelTextRef: React.RefObject<HTMLSpanElement | null>;
	heightLabelBoxRef: React.RefObject<HTMLDivElement | null>;
	heightLabelTextRef: React.RefObject<HTMLSpanElement | null>;
	hudDimsRef: React.RefObject<HTMLSpanElement | null>;
	hudPctRef: React.RefObject<HTMLSpanElement | null>;
	toolbarLiveRefs: ToolbarLiveRefs;
	handleLayerRef: (key: VisualLayerKey, el: HTMLElement | null) => void;
	handleHandleRef: (
		slot: HandleSlot,
		id: EdgeHandleId | CornerHandleId,
		el: HTMLDivElement | null,
	) => void;
	handleLiveFrame: (snap: LiveInteractionSnapshot) => void;
}

/**
 * Owns DOM node refs and imperative `rAF` updates for Visual Resizer drags
 * so pointer moves mutate style/textContent directly with zero React rerenders.
 */
export function useVisualLiveRefs(ctx: VisualLiveContext): UseVisualLiveRefsReturn {
	const domRefs = useRef<VisualLiveDomRefs>(createEmptyVisualDomRefs());
	const widthLabelBoxRef = useRef<HTMLDivElement>(null);
	const widthLabelTextRef = useRef<HTMLSpanElement>(null);
	const heightLabelBoxRef = useRef<HTMLDivElement>(null);
	const heightLabelTextRef = useRef<HTMLSpanElement>(null);
	const toolbarDimsRef = useRef<HTMLSpanElement>(null);
	const toolbarOrigRef = useRef<HTMLSpanElement>(null);
	const toolbarPctRef = useRef<HTMLDivElement>(null);
	const hudDimsRef = useRef<HTMLSpanElement>(null);
	const hudPctRef = useRef<HTMLSpanElement>(null);

	const toolbarLiveRefs = useMemo<ToolbarLiveRefs>(
		() => ({ dimsRef: toolbarDimsRef, origRef: toolbarOrigRef, pctRef: toolbarPctRef }),
		[],
	);

	const liveCtxRef = useRef(ctx);
	useEffect(() => {
		liveCtxRef.current = ctx;
	}, [ctx]);

	const handleLayerRef = useCallback((key: VisualLayerKey, el: HTMLElement | null) => {
		domRefs.current[key] = el;
	}, []);

	const handleHandleRef = useCallback(
		(slot: HandleSlot, id: EdgeHandleId | CornerHandleId, el: HTMLDivElement | null) => {
			if (slot === 'edgeHit') {
				domRefs.current.handles.edgeHit[id as EdgeHandleId] = el;
			} else {
				domRefs.current.handles[slot][id as CornerHandleId] = el;
			}
		},
		[],
	);

	const handleLiveFrame = useCallback((snap: LiveInteractionSnapshot) => {
		const live = liveCtxRef.current;
		const params = {
			cw: live.cSize.w,
			ch: live.cSize.h,
			originalWidth: live.originalWidth,
			originalHeight: live.originalHeight,
			zoom: live.zoom,
			panX: snap.panX,
			panY: snap.panY,
			cropModeActive: live.cropModeActive,
			lockCropOutputSize: live.lockCropOutputSize,
			targetW: snap.targetW,
			targetH: snap.targetH,
			crop: snap.crop,
			activeHandle: snap.handle,
			isResizeDrag: snap.mode === 'resize',
			startW: snap.startW,
			startH: snap.startH,
			focalPoint: live.focalPoint,
		};
		const frame = computeVisualFrame(params);
		applyVisualFrameToDom(
			domRefs.current,
			{
				widthLabelBox: widthLabelBoxRef.current,
				widthLabelText: widthLabelTextRef.current,
				heightLabelBox: heightLabelBoxRef.current,
				heightLabelText: heightLabelTextRef.current,
				toolbarDims: toolbarDimsRef.current,
				toolbarOrig: toolbarOrigRef.current,
				toolbarPct: toolbarPctRef.current,
				hudDims: hudDimsRef.current,
				hudPct: hudPctRef.current,
			},
			frame,
			params,
		);
	}, []);

	return {
		widthLabelBoxRef,
		widthLabelTextRef,
		heightLabelBoxRef,
		heightLabelTextRef,
		hudDimsRef,
		hudPctRef,
		toolbarLiveRefs,
		handleLayerRef,
		handleHandleRef,
		handleLiveFrame,
	};
}
