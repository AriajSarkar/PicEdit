'use client';

import { memo } from 'react';
import type { FocalPoint } from '@/features/img-resizer/types';
import type { GuideMode } from '../utils/types';

interface OverlayControlsBarProps {
	guideMode: GuideMode;
	onCycleGuides: () => void;
	pinMode: boolean;
	onTogglePinMode: () => void;
	focalPoint: FocalPoint | null;
	onClearFocal: () => void;
	showHeatmap: boolean;
	heatmapLoading: boolean;
	onToggleHeatmap: () => void;
}

export const OverlayControlsBar = memo(function OverlayControlsBar({
	guideMode,
	onCycleGuides,
	pinMode,
	onTogglePinMode,
	focalPoint,
	onClearFocal,
	showHeatmap,
	heatmapLoading,
	onToggleHeatmap,
}: OverlayControlsBarProps) {
	const guideLabel =
		guideMode === 'safe-zone' ? 'Safe Zone' : guideMode === 'thirds' ? 'Thirds' : 'Off';

	return (
		<div className="border-border bg-elevated/40 flex shrink-0 flex-wrap items-center gap-1.5 border-b px-3 py-1.5">
			<button
				type="button"
				onClick={onCycleGuides}
				aria-pressed={guideMode !== 'off'}
				className={`min-h-10 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors sm:min-h-7 ${
					guideMode !== 'off'
						? 'bg-accent/10 border-accent/30 text-accent-text'
						: 'bg-background border-border text-muted hover:text-foreground'
				}`}
				title="Cycle guides (G)"
			>
				Guides: {guideLabel}
			</button>

			<button
				type="button"
				onClick={onTogglePinMode}
				aria-pressed={pinMode}
				className={`min-h-10 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors sm:min-h-7 ${
					pinMode
						? 'bg-accent border-accent text-white'
						: 'bg-background border-border text-muted hover:text-foreground'
				}`}
				title="Click image to pin subject (P)"
			>
				{pinMode ? 'Tap Subject…' : 'Pin Subject'}
			</button>

			{focalPoint && (
				<button
					type="button"
					onClick={onClearFocal}
					aria-label="Reset focal point to auto"
					className="bg-background border-border text-secondary hover:text-foreground min-h-10 rounded-lg border px-2.5 py-1 text-[11px] transition-colors sm:min-h-7"
					title="Reset focal point to auto"
				>
					Pin {Math.round(focalPoint.x * 100)}%,{Math.round(focalPoint.y * 100)}% ×
				</button>
			)}

			<button
				type="button"
				onClick={onToggleHeatmap}
				aria-pressed={showHeatmap}
				disabled={heatmapLoading}
				className={`min-h-10 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-50 sm:min-h-7 ${
					showHeatmap
						? 'bg-accent/10 border-accent/30 text-accent-text'
						: 'bg-background border-border text-muted hover:text-foreground'
				}`}
				title="Show AI saliency focus map (H)"
			>
				{heatmapLoading ? 'Analyzing…' : 'AI Focus'}
			</button>
		</div>
	);
});
