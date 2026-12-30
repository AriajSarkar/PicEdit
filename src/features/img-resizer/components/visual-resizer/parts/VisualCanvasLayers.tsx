'use client';

import { memo } from 'react';
import type { FocalPoint, SafeZoneType } from '@/features/img-resizer/types';
import type { GuideMode, Rect } from '../utils/types';
import { SafeZoneOverlay } from './SafeZoneOverlay';
import { SaliencyOverlay } from './SaliencyOverlay';

interface VisualCanvasLayersProps {
	imageSrc: string;
	ir: Rect;
	br: Rect;
	cropModeActive: boolean;
	guideMode: GuideMode;
	safeZone: SafeZoneType;
	focalPoint: FocalPoint | null;
	showHeatmap: boolean;
	heatmap: Uint8Array | null;
}

export const VisualCanvasLayers = memo(function VisualCanvasLayers({
	imageSrc,
	ir,
	br,
	cropModeActive,
	guideMode,
	safeZone,
	focalPoint,
	showHeatmap,
	heatmap,
}: VisualCanvasLayersProps) {
	return (
		<>
			<img
				src={imageSrc}
				alt=""
				className="pointer-events-none absolute max-w-none"
				style={{
					left: ir.x,
					top: ir.y,
					width: ir.w,
					height: ir.h,
					opacity: cropModeActive ? 0.25 : 1,
					filter: cropModeActive ? 'grayscale(0.35)' : undefined,
				}}
				draggable={false}
			/>

			{showHeatmap && <SaliencyOverlay heatmap={heatmap} imageRect={ir} />}

			{cropModeActive && (
				<div
					className="absolute overflow-hidden"
					style={{
						left: br.x,
						top: br.y,
						width: br.w,
						height: br.h,
						boxShadow: '0 2px 24px rgba(0,0,0,0.45)',
					}}
				>
					<img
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
					{showHeatmap && (
						<SaliencyOverlay
							heatmap={heatmap}
							imageRect={{ x: ir.x - br.x, y: ir.y - br.y, w: ir.w, h: ir.h }}
						/>
					)}
				</div>
			)}

			<div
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
				{guideMode === 'thirds' && br.w > 60 && br.h > 60 && (
					<>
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
					</>
				)}
				{guideMode === 'safe-zone' && (
					<SafeZoneOverlay zone={safeZone} width={br.w} height={br.h} />
				)}
			</div>

			{focalPoint && (
				<div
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
