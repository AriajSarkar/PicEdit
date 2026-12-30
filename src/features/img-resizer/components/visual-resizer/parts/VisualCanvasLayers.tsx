'use client';

import { memo, useCallback } from 'react';
import type { FocalPoint, ResizeFit, SafeZoneType } from '@/features/img-resizer/types';
import type { GuideMode, Rect } from '../utils/types';
import type { VisualLayerKey } from '../utils/liveDomSync';
import { SafeZoneOverlay } from './SafeZoneOverlay';
import { SaliencyOverlay } from './SaliencyOverlay';

interface VisualCanvasLayersProps {
	imageSrc: string;
	ir: Rect;
	br: Rect;
	cropModeActive: boolean;
	fit: ResizeFit;
	guideMode: GuideMode;
	safeZone: SafeZoneType;
	focalPoint: FocalPoint | null;
	showHeatmap: boolean;
	heatmap: Uint8Array | null;
	onLayerRef: (key: VisualLayerKey, el: HTMLElement | null) => void;
}

export const VisualCanvasLayers = memo(function VisualCanvasLayers({
	imageSrc,
	ir,
	br,
	cropModeActive,
	fit,
	guideMode,
	safeZone,
	focalPoint,
	showHeatmap,
	heatmap,
	onLayerRef,
}: VisualCanvasLayersProps) {
	const isResized =
		!cropModeActive &&
		(Math.abs(br.x - ir.x) > 0.5 ||
			Math.abs(br.y - ir.y) > 0.5 ||
			Math.abs(br.w - ir.w) > 0.5 ||
			Math.abs(br.h - ir.h) > 0.5);

	const setHeatmapOuterRef = useCallback(
		(el: HTMLCanvasElement | null) => onLayerRef('heatmapOuter', el),
		[onLayerRef],
	);
	const setHeatmapInnerRef = useCallback(
		(el: HTMLCanvasElement | null) => onLayerRef('heatmapInner', el),
		[onLayerRef],
	);

	return (
		<>
			{cropModeActive && (
				<img
					ref={(el) => onLayerRef('dimmedImg', el)}
					src={imageSrc}
					alt=""
					className="pointer-events-none absolute max-w-none"
					style={{
						left: ir.x,
						top: ir.y,
						width: ir.w,
						height: ir.h,
						opacity: 0.32,
						filter: 'grayscale(0.25)',
					}}
					draggable={false}
				/>
			)}

			{!cropModeActive && (
				<div
					ref={(el) => onLayerRef('origDash', el)}
					className="pointer-events-none absolute"
					style={{
						left: ir.x,
						top: ir.y,
						width: ir.w,
						height: ir.h,
						opacity: isResized ? 1 : 0,
						border: '1px dashed rgba(255,255,255,0.22)',
					}}
					aria-hidden="true"
				/>
			)}

			{cropModeActive && showHeatmap && (
				<SaliencyOverlay heatmap={heatmap} imageRect={ir} domRef={setHeatmapOuterRef} />
			)}

			<div
				ref={(el) => onLayerRef('clipBox', el)}
				className="pointer-events-none absolute overflow-hidden"
				style={{
					left: br.x,
					top: br.y,
					width: br.w,
					height: br.h,
					boxShadow:
						cropModeActive || isResized ? '0 2px 24px rgba(0,0,0,0.45)' : undefined,
				}}
			>
				{cropModeActive ? (
					<img
						ref={(el) => onLayerRef('cropInnerImg', el)}
						src={imageSrc}
						alt=""
						className="pointer-events-none max-w-none"
						style={{
							position: 'absolute',
							left: ir.x - br.x,
							top: ir.y - br.y,
							width: ir.w,
							height: ir.h,
						}}
						draggable={false}
					/>
				) : (
					<img
						src={imageSrc}
						alt=""
						className="pointer-events-none h-full w-full max-w-none"
						style={{ objectFit: fit === 'stretch' ? 'fill' : 'contain' }}
						draggable={false}
					/>
				)}
				{cropModeActive && showHeatmap && (
					<SaliencyOverlay
						heatmap={heatmap}
						imageRect={{ x: ir.x - br.x, y: ir.y - br.y, w: ir.w, h: ir.h }}
						domRef={setHeatmapInnerRef}
					/>
				)}
			</div>

			{!cropModeActive && showHeatmap && (
				<SaliencyOverlay heatmap={heatmap} imageRect={ir} domRef={setHeatmapOuterRef} />
			)}

			<div
				ref={(el) => onLayerRef('frameOutline', el)}
				className="pointer-events-none absolute"
				style={{
					left: br.x,
					top: br.y,
					width: br.w,
					height: br.h,
					border: '1.5px solid var(--accent)',
					boxShadow: '0 0 0 1px rgba(0,0,0,0.55)',
				}}
			>
				{guideMode === 'thirds' && (
					<div
						ref={(el) => onLayerRef('thirds', el)}
						style={{ display: br.w > 60 && br.h > 60 ? undefined : 'none' }}
					>
						<div
							className="absolute top-0 bottom-0 border-l border-white/20"
							style={{ left: '33.33%' }}
						/>
						<div
							className="absolute top-0 bottom-0 border-l border-white/20"
							style={{ left: '66.66%' }}
						/>
						<div
							className="absolute right-0 left-0 border-t border-white/20"
							style={{ top: '33.33%' }}
						/>
						<div
							className="absolute right-0 left-0 border-t border-white/20"
							style={{ top: '66.66%' }}
						/>
					</div>
				)}
				{guideMode === 'safe-zone' && (
					<SafeZoneOverlay zone={safeZone} width={br.w} height={br.h} />
				)}
			</div>

			{focalPoint && (
				<div
					ref={(el) => onLayerRef('focal', el)}
					className="pointer-events-none absolute z-30 -translate-x-1/2 -translate-y-1/2"
					style={{
						left: ir.x + focalPoint.x * ir.w,
						top: ir.y + focalPoint.y * ir.h,
					}}
					aria-hidden="true"
				>
					<div className="border-accent bg-accent/25 flex h-6 w-6 items-center justify-center rounded-full border-2 shadow-lg">
						<div className="h-1.5 w-1.5 rounded-full bg-white" />
					</div>
				</div>
			)}
		</>
	);
});
