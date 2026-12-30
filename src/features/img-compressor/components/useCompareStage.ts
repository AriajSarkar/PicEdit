'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
	PIXELATED_ZOOM_THRESHOLD,
	clampPan,
	clampPercent,
	computeClipPercent,
	computeFitScale,
	computeFitTransform,
	stepZoom,
	zoomTowardPoint,
	type CompareViewMode,
	type Size,
	type TransformState,
} from '@/features/img-compressor/lib/compareUtils';

function isStageUiTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	return Boolean(target.closest('button, input, textarea, select, [data-diff-controls]'));
}

interface UseCompareStageArgs {
	initialWidth: number;
	initialHeight: number;
	viewMode: CompareViewMode;
}

/**
 * Manages zoom/pan/pinch/split gestures via direct DOM ref writes inside
 * requestAnimationFrame so dragging produces zero React state updates.
 */
export function useCompareStage({ initialWidth, initialHeight, viewMode }: UseCompareStageArgs) {
	const [natSize, setNatSize] = useState<Size>(() =>
		initialWidth > 0 && initialHeight > 0
			? { w: initialWidth, h: initialHeight }
			: { w: 1, h: 1 },
	);
	const [stageSize, setStageSize] = useState<Size>({ w: 0, h: 0 });
	const [committedZoom, setCommittedZoom] = useState(1);

	const stageRef = useRef<HTMLDivElement>(null);
	const viewportRef = useRef<HTMLDivElement>(null);
	const beforeImgRef = useRef<HTMLImageElement>(null);
	const afterImgRef = useRef<HTMLImageElement>(null);
	const diffCanvasRef = useRef<HTMLCanvasElement>(null);
	const splitOverlayRef = useRef<HTMLDivElement>(null);
	const sliderHandleRef = useRef<HTMLDivElement>(null);
	const zoomReadoutRef = useRef<HTMLSpanElement>(null);

	const splitRef = useRef(50);
	const transformRef = useRef<TransformState>({ scale: 1, panX: 0, panY: 0 });
	const natSizeRef = useRef<Size>(natSize);
	const stageSizeRef = useRef<Size>(stageSize);
	const viewModeRef = useRef<CompareViewMode>(viewMode);
	const hasInitFitRef = useRef(false);
	const isFitRef = useRef(true);
	const spaceHeldRef = useRef(false);
	const rafRef = useRef(0);
	const zoomTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
	const gestureRef = useRef<'none' | 'split' | 'pan' | 'pinch'>('none');
	const panOriginRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
	const pointersRef = useRef(new Map<number, { x: number; y: number }>());
	const pinchStartRef = useRef({ dist: 1, scale: 1, panX: 0, panY: 0 });

	useEffect(() => {
		viewModeRef.current = viewMode;
	}, [viewMode]);

	const paintStageDom = useCallback(() => {
		const t = transformRef.current;
		const st = stageSizeRef.current;
		const img = natSizeRef.current;
		if (viewportRef.current) {
			viewportRef.current.style.transform = `translate3d(${t.panX}px, ${t.panY}px, 0) scale(${t.scale})`;
		}
		const rendering = t.scale >= PIXELATED_ZOOM_THRESHOLD ? 'pixelated' : 'auto';
		for (const el of [beforeImgRef.current, afterImgRef.current, diffCanvasRef.current]) {
			if (el) el.style.imageRendering = rendering;
		}
		if (zoomReadoutRef.current)
			zoomReadoutRef.current.textContent = `${Math.round(t.scale * 100)}%`;
		const isZoomed = t.scale > computeFitScale(st, img) + 0.005;
		if (stageRef.current) {
			stageRef.current.style.cursor =
				gestureRef.current === 'pan'
					? 'grabbing'
					: spaceHeldRef.current || isZoomed
						? 'grab'
						: viewModeRef.current === 'split'
							? 'ew-resize'
							: 'default';
		}
		const split = splitRef.current;
		if (splitOverlayRef.current)
			splitOverlayRef.current.style.transform = `translate3d(${split}%, 0, 0)`;
		sliderHandleRef.current?.setAttribute('aria-valuenow', String(Math.round(split)));
		if (beforeImgRef.current) {
			beforeImgRef.current.style.clipPath =
				viewModeRef.current === 'split'
					? `inset(0 ${100 - computeClipPercent(split, t, st.w, img.w)}% 0 0)`
					: 'none';
		}
	}, []);

	const schedulePaint = useCallback(() => {
		cancelAnimationFrame(rafRef.current);
		rafRef.current = requestAnimationFrame(paintStageDom);
	}, [paintStageDom]);

	const applyTransform = useCallback(
		(next: TransformState, commitNow: boolean) => {
			transformRef.current = next;
			schedulePaint();
			clearTimeout(zoomTimerRef.current);
			if (commitNow) setCommittedZoom(next.scale);
			else
				zoomTimerRef.current = setTimeout(
					() => setCommittedZoom(transformRef.current.scale),
					120,
				);
		},
		[schedulePaint],
	);

	useEffect(() => {
		const el = stageRef.current;
		if (!el) return;
		const observer = new ResizeObserver(([entry]) => {
			if (!entry) return;
			const nextStage = { w: entry.contentRect.width, h: entry.contentRect.height };
			stageSizeRef.current = nextStage;
			setStageSize(nextStage);
			if (nextStage.w <= 0 || nextStage.h <= 0 || natSizeRef.current.w <= 0) return;
			if (!hasInitFitRef.current || isFitRef.current) {
				hasInitFitRef.current = true;
				isFitRef.current = true;
				transformRef.current = computeFitTransform(nextStage, natSizeRef.current);
				setCommittedZoom(transformRef.current.scale);
			} else {
				const t = transformRef.current;
				const pan = clampPan(t.panX, t.panY, t.scale, nextStage, natSizeRef.current);
				transformRef.current = { ...t, panX: pan.x, panY: pan.y };
			}
			paintStageDom();
		});
		const onWheel = (e: WheelEvent) => {
			const rect = el.getBoundingClientRect();
			if (rect.width <= 0 || rect.height <= 0 || natSizeRef.current.w <= 0) return;
			e.preventDefault();
			isFitRef.current = false;
			const anchor = { x: e.clientX - rect.left, y: e.clientY - rect.top };
			const t = transformRef.current;
			applyTransform(
				zoomTowardPoint(
					t,
					t.scale * Math.exp(-e.deltaY * 0.002),
					anchor,
					{ w: rect.width, h: rect.height },
					natSizeRef.current,
				),
				false,
			);
		};
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.code === 'Space' && !isStageUiTarget(e.target)) {
				e.preventDefault();
				if (!spaceHeldRef.current) {
					spaceHeldRef.current = true;
					paintStageDom();
				}
			}
		};
		const resetSpace = (e?: KeyboardEvent) => {
			if (!e || e.code === 'Space') {
				spaceHeldRef.current = false;
				paintStageDom();
			}
		};
		const onBlur = () => resetSpace();
		observer.observe(el);
		el.addEventListener('wheel', onWheel, { passive: false });
		window.addEventListener('keydown', onKeyDown);
		window.addEventListener('keyup', resetSpace);
		window.addEventListener('blur', onBlur);
		return () => {
			observer.disconnect();
			el.removeEventListener('wheel', onWheel);
			window.removeEventListener('keydown', onKeyDown);
			window.removeEventListener('keyup', resetSpace);
			window.removeEventListener('blur', onBlur);
			cancelAnimationFrame(rafRef.current);
			clearTimeout(zoomTimerRef.current);
		};
	}, [applyTransform, paintStageDom]);

	useEffect(() => {
		paintStageDom();
	}, [viewMode, natSize, paintStageDom]);

	const handleOriginalLoad = useCallback(
		(e: React.SyntheticEvent<HTMLImageElement>) => {
			const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
			if (w <= 0 || h <= 0) return;
			const sameSize = w === natSizeRef.current.w && h === natSizeRef.current.h;
			const nextNat = { w, h };
			natSizeRef.current = nextNat;
			setNatSize(nextNat);
			if (
				stageSizeRef.current.w > 0 &&
				stageSizeRef.current.h > 0 &&
				(!hasInitFitRef.current || !sameSize)
			) {
				hasInitFitRef.current = true;
				applyTransform(computeFitTransform(stageSizeRef.current, nextNat), true);
			}
		},
		[applyTransform],
	);

	const zoomAtCenter = useCallback(
		(targetScale: number) => {
			isFitRef.current = false;
			const st = stageSizeRef.current;
			const anchor = { x: st.w / 2, y: st.h / 2 };
			applyTransform(
				zoomTowardPoint(transformRef.current, targetScale, anchor, st, natSizeRef.current),
				true,
			);
		},
		[applyTransform],
	);
	const handleResetFit = useCallback(() => {
		isFitRef.current = true;
		applyTransform(computeFitTransform(stageSizeRef.current, natSizeRef.current), true);
	}, [applyTransform]);
	const handleStepZoom = useCallback(
		(dir: 1 | -1) =>
			zoomAtCenter(
				stepZoom(
					transformRef.current.scale,
					dir,
					computeFitScale(stageSizeRef.current, natSizeRef.current),
				),
			),
		[zoomAtCenter],
	);

	const handleDoubleClick = useCallback(
		(e: React.MouseEvent<HTMLDivElement>) => {
			const target = e.target as HTMLElement;
			if (isStageUiTarget(target) || target.closest('[data-compare-handle]')) return;
			const rect = stageRef.current?.getBoundingClientRect();
			if (!rect) return;
			const st = { w: rect.width, h: rect.height };
			const img = natSizeRef.current;
			const t = transformRef.current;
			const anchor = { x: e.clientX - rect.left, y: e.clientY - rect.top };
			const atFit = Math.abs(t.scale - computeFitScale(st, img)) <= 0.01;
			isFitRef.current = !atFit;
			applyTransform(
				atFit ? zoomTowardPoint(t, 2, anchor, st, img) : computeFitTransform(st, img),
				true,
			);
		},
		[applyTransform],
	);

	const handlePointerDown = useCallback(
		(e: React.PointerEvent<HTMLDivElement>) => {
			if ((e.button !== 0 && e.pointerType === 'mouse') || isStageUiTarget(e.target)) return;
			const el = stageRef.current;
			if (!el) return;
			el.setPointerCapture(e.pointerId);
			pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
			if (pointersRef.current.size === 2) {
				const [p0, p1] = Array.from(pointersRef.current.values());
				if (p0 && p1) {
					gestureRef.current = 'pinch';
					pinchStartRef.current = {
						dist: Math.max(1, Math.hypot(p1.x - p0.x, p1.y - p0.y)),
						...transformRef.current,
					};
				}
				return;
			}
			const rect = el.getBoundingClientRect();
			const onHandle = Boolean((e.target as HTMLElement).closest('[data-compare-handle]'));
			const isZoomed =
				transformRef.current.scale >
				computeFitScale(stageSizeRef.current, natSizeRef.current) + 0.005;
			const nearSplit =
				Math.abs(e.clientX - (rect.left + (splitRef.current / 100) * rect.width)) <= 24;
			if (
				!spaceHeldRef.current &&
				viewModeRef.current === 'split' &&
				(onHandle || nearSplit || !isZoomed)
			) {
				gestureRef.current = 'split';
				splitRef.current = clampPercent(((e.clientX - rect.left) / rect.width) * 100);
			} else if (isZoomed || spaceHeldRef.current) {
				gestureRef.current = 'pan';
				panOriginRef.current = {
					x: e.clientX,
					y: e.clientY,
					panX: transformRef.current.panX,
					panY: transformRef.current.panY,
				};
			}
			schedulePaint();
		},
		[schedulePaint],
	);

	const handlePointerMove = useCallback(
		(e: React.PointerEvent<HTMLDivElement>) => {
			if (!pointersRef.current.has(e.pointerId)) return;
			pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
			const rect = stageRef.current?.getBoundingClientRect();
			if (!rect || rect.width <= 0) return;
			const st = { w: rect.width, h: rect.height };
			const mode = gestureRef.current;
			if (mode === 'pinch' && pointersRef.current.size >= 2) {
				const [p0, p1] = Array.from(pointersRef.current.values());
				if (!p0 || !p1) return;
				const s = pinchStartRef.current;
				const mid = { x: (p0.x + p1.x) / 2 - rect.left, y: (p0.y + p1.y) / 2 - rect.top };
				const scale =
					s.scale * (Math.max(1, Math.hypot(p1.x - p0.x, p1.y - p0.y)) / s.dist);
				transformRef.current = zoomTowardPoint(s, scale, mid, st, natSizeRef.current);
			} else if (mode === 'split') {
				splitRef.current = clampPercent(((e.clientX - rect.left) / rect.width) * 100);
			} else if (mode === 'pan') {
				const { scale } = transformRef.current;
				const o = panOriginRef.current;
				const pan = clampPan(
					o.panX + e.clientX - o.x,
					o.panY + e.clientY - o.y,
					scale,
					st,
					natSizeRef.current,
				);
				transformRef.current = { scale, panX: pan.x, panY: pan.y };
			} else return;
			schedulePaint();
		},
		[schedulePaint],
	);

	const handlePointerEnd = useCallback(
		(e: React.PointerEvent<HTMLDivElement>) => {
			pointersRef.current.delete(e.pointerId);
			if (e.currentTarget.hasPointerCapture(e.pointerId))
				e.currentTarget.releasePointerCapture(e.pointerId);
			if (pointersRef.current.size === 0) {
				const wasPinch = gestureRef.current === 'pinch';
				gestureRef.current = 'none';
				schedulePaint();
				if (wasPinch) setCommittedZoom(transformRef.current.scale);
			}
		},
		[schedulePaint],
	);

	const handleSliderKeyDown = useCallback(
		(e: React.KeyboardEvent<HTMLDivElement>) => {
			const step = e.shiftKey ? 10 : 2;
			const cur = splitRef.current;
			const next =
				e.key === 'ArrowLeft'
					? cur - step
					: e.key === 'ArrowRight'
						? cur + step
						: e.key === 'Home'
							? 0
							: e.key === 'End'
								? 100
								: null;
			if (next === null) return;
			splitRef.current = clampPercent(next);
			e.preventDefault();
			schedulePaint();
		},
		[schedulePaint],
	);

	return {
		refs: {
			stageRef,
			viewportRef,
			beforeImgRef,
			afterImgRef,
			diffCanvasRef,
			splitOverlayRef,
			sliderHandleRef,
			zoomReadoutRef,
		},
		handlers: {
			handleOriginalLoad,
			handleResetFit,
			handlePresetZoom: zoomAtCenter,
			handleStepZoom,
			handleDoubleClick,
			handlePointerDown,
			handlePointerMove,
			handlePointerEnd,
			handleSliderKeyDown,
		},
		transformRef,
		natSize,
		committedZoom,
		isFitActive: Math.abs(committedZoom - computeFitScale(stageSize, natSize)) <= 0.01,
	};
}
