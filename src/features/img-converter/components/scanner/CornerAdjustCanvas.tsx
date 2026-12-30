'use client';

import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
	clampPoint01,
	isQuadConvex,
	rotateQuad90CW,
} from '@/features/img-converter/lib/quadTracker';
import {
	FULL_QUAD,
	computeContainRect,
	formatAspectLabel,
	type ContainRect,
	type Point2D,
	type Quad,
} from '@/features/img-converter/lib/scannerTypes';
import type { DraftSource } from '@/features/img-converter/hooks/useDocScanner';

const CORNER_LABELS = ['Top-left', 'Top-right', 'Bottom-right', 'Bottom-left'] as const;
const LOUPE_SIZE = 108;
const LOUPE_ZOOM = 2.5;

interface CornerAdjustCanvasProps {
	draft: DraftSource;
	isBusy: boolean;
	onCornersChange: (corners: Quad) => void;
	onRedetect: () => void;
	onRotateCW: (rotatedCorners: Quad) => void;
	onRetake: () => void;
	onConfirm: () => void;
}

function lerpPoint(a: Point2D, b: Point2D, t: number): Point2D {
	return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

export const CornerAdjustCanvas = memo(function CornerAdjustCanvas({
	draft,
	isBusy,
	onCornersChange,
	onRedetect,
	onRotateCW,
	onRetake,
	onConfirm,
}: CornerAdjustCanvasProps) {
	const maskId = useId();
	const stageRef = useRef<HTMLDivElement>(null);
	const imgRef = useRef<HTMLImageElement>(null);
	const loupeCanvasRef = useRef<HTMLCanvasElement>(null);
	const dragRafRef = useRef<number | null>(null);
	const pendingDragRef = useRef<{ idx: number; x: number; y: number } | null>(null);

	const [stageSize, setStageSize] = useState({ w: 0, h: 0 });
	const [dragIndex, setDragIndex] = useState<number | null>(null);

	const updateStageSize = useCallback(() => {
		const el = stageRef.current;
		if (!el) return;
		setStageSize({ w: el.clientWidth, h: el.clientHeight });
	}, []);

	useEffect(() => {
		const el = stageRef.current;
		if (!el || typeof ResizeObserver === 'undefined') return;
		updateStageSize();
		const observer = new ResizeObserver(updateStageSize);
		observer.observe(el);
		return () => observer.disconnect();
	}, [updateStageSize]);

	const rect = useMemo<ContainRect>(
		() => computeContainRect(stageSize.w, stageSize.h, draft.width, draft.height),
		[stageSize.w, stageSize.h, draft.width, draft.height],
	);

	// Draw 2.5× corner magnifier loupe while dragging
	useEffect(() => {
		if (dragIndex === null) return;
		const canvas = loupeCanvasRef.current;
		const img = imgRef.current;
		const corner = draft.corners[dragIndex];
		if (!canvas || !img || !corner || !img.complete) return;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;

		const srcX = corner.x * draft.width;
		const srcY = corner.y * draft.height;
		const sampleSpan = (LOUPE_SIZE / LOUPE_ZOOM) * (draft.width / Math.max(rect.w, 1));
		const half = sampleSpan * 0.5;

		ctx.clearRect(0, 0, LOUPE_SIZE, LOUPE_SIZE);
		ctx.fillStyle = '#09090b';
		ctx.fillRect(0, 0, LOUPE_SIZE, LOUPE_SIZE);
		ctx.drawImage(
			img,
			srcX - half,
			srcY - half,
			sampleSpan,
			sampleSpan,
			0,
			0,
			LOUPE_SIZE,
			LOUPE_SIZE,
		);
	}, [dragIndex, draft.corners, draft.width, draft.height, rect.w]);

	const updateCornerFromPointer = useCallback(
		(idx: number, clientX: number, clientY: number) => {
			const stage = stageRef.current;
			if (!stage || rect.w <= 0 || rect.h <= 0) return;
			const bounds = stage.getBoundingClientRect();
			const pt = clampPoint01({
				x: (clientX - bounds.left - rect.x) / rect.w,
				y: (clientY - bounds.top - rect.y) / rect.h,
			});
			const next: Quad = [...draft.corners] as Quad;
			next[idx] = pt;
			if (isQuadConvex(next)) {
				onCornersChange(next);
			}
		},
		[draft.corners, onCornersChange, rect],
	);

	const handlePointerDown = useCallback(
		(idx: number) => (e: React.PointerEvent<HTMLButtonElement>) => {
			e.preventDefault();
			e.stopPropagation();
			e.currentTarget.setPointerCapture(e.pointerId);
			setDragIndex(idx);
			updateCornerFromPointer(idx, e.clientX, e.clientY);
		},
		[updateCornerFromPointer],
	);

	useEffect(
		() => () => {
			if (dragRafRef.current !== null) cancelAnimationFrame(dragRafRef.current);
		},
		[],
	);

	const handlePointerMove = useCallback(
		(idx: number) => (e: React.PointerEvent<HTMLButtonElement>) => {
			if (dragIndex !== idx) return;
			pendingDragRef.current = { idx, x: e.clientX, y: e.clientY };
			if (dragRafRef.current !== null) return;
			dragRafRef.current = requestAnimationFrame(() => {
				dragRafRef.current = null;
				const pending = pendingDragRef.current;
				pendingDragRef.current = null;
				if (pending) updateCornerFromPointer(pending.idx, pending.x, pending.y);
			});
		},
		[dragIndex, updateCornerFromPointer],
	);

	const endDrag = useCallback((e: React.PointerEvent<HTMLButtonElement>) => {
		if (dragRafRef.current !== null) {
			cancelAnimationFrame(dragRafRef.current);
			dragRafRef.current = null;
		}
		pendingDragRef.current = null;
		if (e.currentTarget.hasPointerCapture(e.pointerId)) {
			e.currentTarget.releasePointerCapture(e.pointerId);
		}
		setDragIndex(null);
	}, []);

	const handleKeyDown = useCallback(
		(idx: number) => (e: React.KeyboardEvent<HTMLButtonElement>) => {
			const step = e.shiftKey ? 0.03 : 0.008;
			let dx = 0;
			let dy = 0;
			if (e.key === 'ArrowLeft') dx = -step;
			else if (e.key === 'ArrowRight') dx = step;
			else if (e.key === 'ArrowUp') dy = -step;
			else if (e.key === 'ArrowDown') dy = step;
			else return;
			e.preventDefault();
			const cur = draft.corners[idx]!;
			const next: Quad = [...draft.corners] as Quad;
			next[idx] = clampPoint01({ x: cur.x + dx, y: cur.y + dy });
			if (isQuadConvex(next)) onCornersChange(next);
		},
		[draft.corners, onCornersChange],
	);

	const screenPts = draft.corners.map((p) => ({
		x: rect.x + p.x * rect.w,
		y: rect.y + p.y * rect.h,
	})) as [Point2D, Point2D, Point2D, Point2D];

	const polygonStr = screenPts.map((p) => `${p.x},${p.y}`).join(' ');
	const borderColor =
		dragIndex !== null ? '#cf856c' : draft.detectionValid ? '#4ade80' : '#fbbf24';

	const estRatioLabel = useMemo(() => {
		const [tl, tr, br, bl] = draft.corners;
		const topW = Math.hypot((tr.x - tl.x) * draft.width, (tr.y - tl.y) * draft.height);
		const botW = Math.hypot((br.x - bl.x) * draft.width, (br.y - bl.y) * draft.height);
		const leftH = Math.hypot((bl.x - tl.x) * draft.width, (bl.y - tl.y) * draft.height);
		const rightH = Math.hypot((br.x - tr.x) * draft.width, (br.y - tr.y) * draft.height);
		return formatAspectLabel(Math.max(topW, botW), Math.max(leftH, rightH));
	}, [draft.corners, draft.width, draft.height]);

	const activeScreenPt = dragIndex !== null ? screenPts[dragIndex] : null;
	const loupeTop = activeScreenPt
		? activeScreenPt.y < 140
			? activeScreenPt.y + 36
			: activeScreenPt.y - LOUPE_SIZE - 36
		: 0;
	const loupeLeft = activeScreenPt
		? Math.min(
				Math.max(activeScreenPt.x - LOUPE_SIZE * 0.5, 8),
				Math.max(8, stageSize.w - LOUPE_SIZE - 8),
			)
		: 0;

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<div
				ref={stageRef}
				className="bg-background relative min-h-0 flex-1 overflow-hidden select-none"
			>
				{/* eslint-disable-next-line @next/next/no-img-element */}
				<img
					ref={imgRef}
					src={draft.url}
					alt="Captured document to adjust"
					draggable={false}
					onLoad={updateStageSize}
					className="h-full w-full object-contain"
				/>

				{stageSize.w > 0 && rect.w > 0 && (
					<>
						<svg
							className="pointer-events-none absolute inset-0 h-full w-full"
							viewBox={`0 0 ${stageSize.w} ${stageSize.h}`}
							aria-hidden="true"
						>
							<path
								fill="rgba(9, 9, 11, 0.58)"
								fillRule="evenodd"
								d={`M0,0 H${stageSize.w} V${stageSize.h} H0 Z M${screenPts[0].x},${screenPts[0].y} L${screenPts[1].x},${screenPts[1].y} L${screenPts[2].x},${screenPts[2].y} L${screenPts[3].x},${screenPts[3].y} Z`}
							/>
							{[1 / 3, 2 / 3].map((t) => {
								const hA = lerpPoint(screenPts[0], screenPts[3], t);
								const hB = lerpPoint(screenPts[1], screenPts[2], t);
								const vA = lerpPoint(screenPts[0], screenPts[1], t);
								const vB = lerpPoint(screenPts[3], screenPts[2], t);
								return (
									<g
										key={`${maskId}-${t}`}
										stroke="rgba(255,255,255,0.22)"
										strokeWidth={1}
									>
										<line x1={hA.x} y1={hA.y} x2={hB.x} y2={hB.y} />
										<line x1={vA.x} y1={vA.y} x2={vB.x} y2={vB.y} />
									</g>
								);
							})}
							<polygon
								points={polygonStr}
								fill="none"
								stroke={borderColor}
								strokeWidth={2.5}
								strokeLinejoin="round"
							/>
						</svg>

						{/* 48×48px touch-friendly corner drag handles */}
						{screenPts.map((pt, idx) => (
							<button
								key={idx}
								type="button"
								aria-label={`${CORNER_LABELS[idx]} corner handle`}
								onPointerDown={handlePointerDown(idx)}
								onPointerMove={handlePointerMove(idx)}
								onPointerUp={endDrag}
								onPointerCancel={endDrag}
								onKeyDown={handleKeyDown(idx)}
								style={{
									left: pt.x - 24,
									top: pt.y - 24,
									touchAction: 'none',
								}}
								className="focus:ring-accent-text absolute flex h-12 w-12 cursor-grab items-center justify-center rounded-full focus:ring-2 focus:outline-none active:cursor-grabbing"
							>
								<span
									className="border-background block h-6 w-6 rounded-full border-2 shadow-lg transition-transform"
									style={{
										backgroundColor: borderColor,
										transform: dragIndex === idx ? 'scale(1.18)' : 'scale(1)',
									}}
								/>
							</button>
						))}

						{/* Circular 2.5× magnifier loupe while dragging */}
						{dragIndex !== null && activeScreenPt && (
							<div
								style={{
									left: loupeLeft,
									top: loupeTop,
									width: LOUPE_SIZE,
									height: LOUPE_SIZE,
								}}
								className="border-accent pointer-events-none absolute overflow-hidden rounded-full border-2 shadow-2xl"
								aria-hidden="true"
							>
								<canvas
									ref={loupeCanvasRef}
									width={LOUPE_SIZE}
									height={LOUPE_SIZE}
								/>
								<div className="absolute inset-0 flex items-center justify-center">
									<span className="bg-accent-text/90 h-px w-5" />
								</div>
								<div className="absolute inset-0 flex items-center justify-center">
									<span className="bg-accent-text/90 h-5 w-px" />
								</div>
							</div>
						)}
					</>
				)}

				<div className="pointer-events-none absolute top-3 left-3">
					<span className="bg-background/90 text-foreground rounded-full border border-white/10 px-2.5 py-1 font-mono text-[11px]">
						{estRatioLabel} · Drag corners to fit
					</span>
				</div>
			</div>

			{/* Quick toolbar */}
			<div className="border-border bg-elevated flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-4">
				<div className="flex flex-wrap items-center gap-1.5">
					<button
						type="button"
						onClick={onRedetect}
						disabled={isBusy}
						className="btn-secondary min-h-11 px-3 text-xs font-medium disabled:opacity-50"
					>
						Auto
					</button>
					<button
						type="button"
						onClick={() => onCornersChange(FULL_QUAD)}
						disabled={isBusy}
						className="btn-secondary min-h-11 px-3 text-xs font-medium disabled:opacity-50"
					>
						Full
					</button>
					<button
						type="button"
						onClick={() => onRotateCW(rotateQuad90CW(draft.corners))}
						disabled={isBusy}
						className="btn-secondary min-h-11 px-3 text-xs font-medium disabled:opacity-50"
					>
						Rotate 90°
					</button>
					<button
						type="button"
						onClick={onRetake}
						disabled={isBusy}
						className="text-muted hover:text-foreground min-h-11 px-2.5 text-xs font-medium transition-colors disabled:opacity-50"
					>
						Retake
					</button>
				</div>

				<button
					type="button"
					onClick={onConfirm}
					disabled={isBusy}
					className="btn-primary min-h-11 px-5 text-sm font-semibold disabled:opacity-50"
				>
					Next →
				</button>
			</div>
		</div>
	);
});
