'use client';

import {
	useState,
	useRef,
	useCallback,
	useEffect,
	type PointerEvent as ReactPointerEvent,
} from 'react';
import type { CropRect, ResizerConfig } from '@/features/img-resizer/types';
import { clampCropRect, computeCropRectFromFocus } from '@/features/img-resizer/lib/dimensions';
import { clamp, moveCropRect, resizeCropRect } from '../utils/geometry';
import {
	MIN_DIM,
	MAX_DIM,
	NUDGE_PX,
	NUDGE_SHIFT_PX,
	type HandleId,
	type InteractionMode,
	type DragState,
} from '../utils/types';

export interface LiveInteractionSnapshot {
	mode: InteractionMode;
	handle: HandleId | null;
	targetW: number;
	targetH: number;
	startW: number;
	startH: number;
	crop: CropRect;
	panX: number;
	panY: number;
}

export interface UseResizeInteractionOptions {
	config: ResizerConfig;
	cropModeActive: boolean;
	lockCropOutputSize: boolean;
	effectiveW: number;
	effectiveH: number;
	originalWidth: number;
	originalHeight: number;
	initialCrop?: CropRect | undefined;
	disabled: boolean;
	scale: number;
	panX: number;
	panY: number;
	spaceHeld: boolean;
	onResize: (w: number, h: number, crop?: CropRect) => void;
	setPanX: React.Dispatch<React.SetStateAction<number>>;
	setPanY: React.Dispatch<React.SetStateAction<number>>;
	onLiveFrame?: ((snapshot: LiveInteractionSnapshot) => void) | undefined;
}

export interface UseResizeInteractionReturn {
	isDragging: boolean;
	interactionMode: InteractionMode;
	activeHandle: HandleId | null;
	liveW: number;
	liveH: number;
	liveCrop: CropRect;
	handlePointerDown: (handle: HandleId, e: ReactPointerEvent) => void;
	framePointerDown: (e: ReactPointerEvent) => void;
	canvasPointerDown: (e: ReactPointerEvent) => void;
	handleKeyDown: (e: React.KeyboardEvent) => void;
	setCropDirectly: (crop: CropRect) => void;
}

/**
 * Manages pointer drag/pan and keyboard nudges for Visual Resizer.
 * During active pointer drags, mutations stay purely in refs and push to DOM via
 * `onLiveFrame` inside `rAF` — React state commits only on pointerdown/pointerup.
 */
export function useResizeInteraction({
	config,
	cropModeActive,
	lockCropOutputSize,
	effectiveW,
	effectiveH,
	originalWidth,
	originalHeight,
	initialCrop,
	disabled,
	scale,
	panX,
	panY,
	spaceHeld,
	onResize,
	setPanX,
	setPanY,
	onLiveFrame,
}: UseResizeInteractionOptions): UseResizeInteractionReturn {
	const dragRef = useRef<DragState | null>(null);
	const defaultCrop =
		initialCrop ??
		computeCropRectFromFocus(originalWidth, originalHeight, effectiveW, effectiveH);

	const [isDragging, setIsDragging] = useState(false);
	const [interactionMode, setInteractionMode] = useState<InteractionMode>('idle');
	const [activeHandle, setActiveHandle] = useState<HandleId | null>(null);
	const [liveCrop, setLiveCrop] = useState<CropRect>(() =>
		clampCropRect(defaultCrop, originalWidth, originalHeight),
	);

	const configRef = useRef(config);
	const cropModeRef = useRef(cropModeActive);
	const lockCropOutputRef = useRef(lockCropOutputSize);
	const onResizeRef = useRef(onResize);
	const onLiveFrameRef = useRef(onLiveFrame);
	const liveRef = useRef({ w: effectiveW, h: effectiveH });
	const cropRef = useRef(liveCrop);
	const scaleRef = useRef(scale);
	const panRef = useRef({ x: panX, y: panY });
	const origRef = useRef({ w: originalWidth, h: originalHeight });

	useEffect(() => {
		configRef.current = config;
		cropModeRef.current = cropModeActive;
		lockCropOutputRef.current = lockCropOutputSize;
		onResizeRef.current = onResize;
		onLiveFrameRef.current = onLiveFrame;
		scaleRef.current = scale;
		origRef.current = { w: originalWidth, h: originalHeight };
		if (!dragRef.current) {
			liveRef.current = { w: effectiveW, h: effectiveH };
			cropRef.current = liveCrop;
			panRef.current = { x: panX, y: panY };
		}
	}, [
		config,
		cropModeActive,
		lockCropOutputSize,
		onResize,
		onLiveFrame,
		effectiveW,
		effectiveH,
		liveCrop,
		scale,
		panX,
		panY,
		originalWidth,
		originalHeight,
	]);

	const setCropDirectly = useCallback((crop: CropRect) => {
		const clamped = clampCropRect(crop, origRef.current.w, origRef.current.h);
		cropRef.current = clamped;
		setLiveCrop(clamped);
	}, []);

	const handlePointerDown = useCallback(
		(handle: HandleId, e: ReactPointerEvent) => {
			if (disabled) return;
			e.preventDefault();
			e.stopPropagation();
			(e.target as HTMLElement).setPointerCapture(e.pointerId);

			dragRef.current = {
				mode: 'resize',
				handle,
				startX: e.clientX,
				startY: e.clientY,
				startW: liveRef.current.w,
				startH: liveRef.current.h,
				startScale: scaleRef.current,
				startCrop: cropRef.current,
				startPanX: panRef.current.x,
				startPanY: panRef.current.y,
			};
			setActiveHandle(handle);
			setIsDragging(true);
			setInteractionMode('resize');
		},
		[disabled],
	);

	const framePointerDown = useCallback(
		(e: ReactPointerEvent) => {
			if (disabled || !cropModeRef.current) return;
			e.preventDefault();
			e.stopPropagation();
			(e.target as HTMLElement).setPointerCapture(e.pointerId);

			dragRef.current = {
				mode: 'move-frame',
				handle: null,
				startX: e.clientX,
				startY: e.clientY,
				startW: liveRef.current.w,
				startH: liveRef.current.h,
				startScale: scaleRef.current,
				startCrop: cropRef.current,
				startPanX: panRef.current.x,
				startPanY: panRef.current.y,
			};
			setIsDragging(true);
			setInteractionMode('move-frame');
		},
		[disabled],
	);

	const imagePanDown = useCallback(
		(e: ReactPointerEvent) => {
			if (disabled) return;
			e.preventDefault();
			e.stopPropagation();
			(e.target as HTMLElement).setPointerCapture(e.pointerId);

			dragRef.current = {
				mode: 'pan-image',
				handle: null,
				startX: e.clientX,
				startY: e.clientY,
				startW: liveRef.current.w,
				startH: liveRef.current.h,
				startScale: scaleRef.current,
				startCrop: cropRef.current,
				startPanX: panRef.current.x,
				startPanY: panRef.current.y,
			};
			setIsDragging(true);
			setInteractionMode('pan-image');
		},
		[disabled],
	);

	const rafId = useRef(0);
	const pendingPointer = useRef<{ x: number; y: number } | null>(null);

	const emitLiveFrame = useCallback((d: DragState) => {
		onLiveFrameRef.current?.({
			mode: d.mode,
			handle: d.handle,
			targetW: liveRef.current.w,
			targetH: liveRef.current.h,
			startW: d.startW,
			startH: d.startH,
			crop: cropRef.current,
			panX: panRef.current.x,
			panY: panRef.current.y,
		});
	}, []);

	const applyPointerMove = useCallback(() => {
		rafId.current = 0;
		const pos = pendingPointer.current;
		const d = dragRef.current;
		if (!pos || !d) return;

		const dx = pos.x - d.startX;
		const dy = pos.y - d.startY;
		// Use scale captured on pointerdown so auto-fit scaling never oscillates under pointer.
		const s = d.startScale;

		if (d.mode === 'resize' && cropModeRef.current && d.handle) {
			const lockAspect = lockCropOutputRef.current || configRef.current.lockAspectRatio;
			const aspect = lockCropOutputRef.current
				? d.startW / Math.max(1, d.startH)
				: d.startCrop.w / Math.max(1, d.startCrop.h);
			const nextCrop = resizeCropRect(
				d.startCrop,
				d.handle,
				dx,
				dy,
				s,
				origRef.current.w,
				origRef.current.h,
				aspect,
				lockAspect,
			);
			cropRef.current = nextCrop;
			if (!lockCropOutputRef.current) {
				liveRef.current = { w: nextCrop.w, h: nextCrop.h };
			}
			emitLiveFrame(d);
			return;
		}

		if (d.mode === 'resize') {
			if (!Number.isFinite(s) || s <= 0) return;
			const pixDx = dx / s;
			const pixDy = dy / s;
			const baseW = Math.max(MIN_DIM, d.startW);
			const baseH = Math.max(MIN_DIM, d.startH);
			const ratio = baseW / baseH;
			let rawW = baseW;
			let rawH = baseH;
			if (d.handle === 'e' || d.handle === 'ne' || d.handle === 'se') rawW += pixDx;
			if (d.handle === 'w' || d.handle === 'nw' || d.handle === 'sw') rawW -= pixDx;
			if (d.handle === 's' || d.handle === 'se' || d.handle === 'sw') rawH += pixDy;
			if (d.handle === 'n' || d.handle === 'ne' || d.handle === 'nw') rawH -= pixDy;

			let nw = clamp(Math.round(rawW), MIN_DIM, MAX_DIM);
			let nh = clamp(Math.round(rawH), MIN_DIM, MAX_DIM);
			if (configRef.current.lockAspectRatio && d.handle) {
				const isHorizEdge = d.handle === 'e' || d.handle === 'w';
				const isVertEdge = d.handle === 'n' || d.handle === 's';
				const driveByWidth =
					isHorizEdge ||
					(!isVertEdge &&
						Math.abs(rawW - baseW) / baseW >= Math.abs(rawH - baseH) / baseH);
				if (driveByWidth) {
					nh = Math.round(nw / ratio);
					if (nh < MIN_DIM || nh > MAX_DIM) {
						nh = clamp(nh, MIN_DIM, MAX_DIM);
						nw = clamp(Math.round(nh * ratio), MIN_DIM, MAX_DIM);
					}
				} else {
					nw = Math.round(nh * ratio);
					if (nw < MIN_DIM || nw > MAX_DIM) {
						nw = clamp(nw, MIN_DIM, MAX_DIM);
						nh = clamp(Math.round(nw / ratio), MIN_DIM, MAX_DIM);
					}
				}
			}
			liveRef.current = { w: nw, h: nh };
			emitLiveFrame(d);
			return;
		}

		if (d.mode === 'move-frame') {
			cropRef.current = moveCropRect(
				d.startCrop,
				dx,
				dy,
				s,
				origRef.current.w,
				origRef.current.h,
			);
			emitLiveFrame(d);
			return;
		}

		if (d.mode === 'pan-image') {
			panRef.current = { x: d.startPanX + dx, y: d.startPanY + dy };
			emitLiveFrame(d);
		}
	}, [emitLiveFrame]);

	const pointerMove = useCallback(
		(e: PointerEvent) => {
			if (!dragRef.current) return;
			pendingPointer.current = { x: e.clientX, y: e.clientY };
			if (!rafId.current) rafId.current = requestAnimationFrame(applyPointerMove);
		},
		[applyPointerMove],
	);

	const pointerUp = useCallback(() => {
		const d = dragRef.current;
		if (!d) return;
		if (rafId.current) {
			cancelAnimationFrame(rafId.current);
			rafId.current = 0;
		}
		if (pendingPointer.current) {
			applyPointerMove();
			pendingPointer.current = null;
		}
		dragRef.current = null;

		if (d.mode === 'pan-image') {
			setPanX(panRef.current.x);
			setPanY(panRef.current.y);
		} else if (cropModeRef.current && (d.mode === 'resize' || d.mode === 'move-frame')) {
			setLiveCrop(cropRef.current);
			onResizeRef.current(liveRef.current.w, liveRef.current.h, cropRef.current);
		} else if (d.mode === 'resize') {
			onResizeRef.current(liveRef.current.w, liveRef.current.h, undefined);
		}

		setIsDragging(false);
		setInteractionMode('idle');
		setActiveHandle(null);
	}, [applyPointerMove, setPanX, setPanY]);

	useEffect(() => {
		if (!isDragging) return;
		window.addEventListener('pointermove', pointerMove);
		window.addEventListener('pointerup', pointerUp);
		window.addEventListener('pointercancel', pointerUp);
		return () => {
			window.removeEventListener('pointermove', pointerMove);
			window.removeEventListener('pointerup', pointerUp);
			window.removeEventListener('pointercancel', pointerUp);
		};
	}, [isDragging, pointerMove, pointerUp]);

	const canvasPointerDown = useCallback(
		(e: ReactPointerEvent) => {
			if (disabled) return;
			if (spaceHeld || e.button === 1) {
				imagePanDown(e);
			}
		},
		[disabled, spaceHeld, imagePanDown],
	);

	const handleKeyDown = useCallback(
		(e: React.KeyboardEvent) => {
			if (disabled || e.code === 'Space') return;
			const step = e.shiftKey ? NUDGE_SHIFT_PX : NUDGE_PX;

			if (cropModeRef.current) {
				const c = cropRef.current;
				let nx = c.x;
				let ny = c.y;
				if (e.key === 'ArrowRight') nx += step;
				else if (e.key === 'ArrowLeft') nx -= step;
				else if (e.key === 'ArrowDown') ny += step;
				else if (e.key === 'ArrowUp') ny -= step;
				else return;
				e.preventDefault();
				const next = clampCropRect(
					{ x: nx, y: ny, w: c.w, h: c.h },
					origRef.current.w,
					origRef.current.h,
				);
				cropRef.current = next;
				setLiveCrop(next);
				onResizeRef.current(liveRef.current.w, liveRef.current.h, next);
				return;
			}

			let nw = liveRef.current.w;
			let nh = liveRef.current.h;
			if (e.key === 'ArrowRight') nw += step;
			else if (e.key === 'ArrowLeft') nw -= step;
			else if (e.key === 'ArrowDown') nh += step;
			else if (e.key === 'ArrowUp') nh -= step;
			else return;
			e.preventDefault();
			nw = clamp(nw, MIN_DIM, MAX_DIM);
			nh = clamp(nh, MIN_DIM, MAX_DIM);
			onResizeRef.current(nw, nh, undefined);
		},
		[disabled],
	);

	return {
		isDragging,
		interactionMode,
		activeHandle,
		liveW: effectiveW,
		liveH: effectiveH,
		liveCrop,
		handlePointerDown,
		framePointerDown,
		canvasPointerDown,
		handleKeyDown,
		setCropDirectly,
	};
}
