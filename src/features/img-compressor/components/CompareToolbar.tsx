'use client';

import { memo, type RefObject } from 'react';
import {
	COMPARE_ZOOM_PRESETS,
	type CompareViewMode,
} from '@/features/img-compressor/lib/compareUtils';

const VIEW_MODES: { id: CompareViewMode; label: string }[] = [
	{ id: 'split', label: 'Split' },
	{ id: 'diff', label: 'Diff' },
	{ id: 'original', label: 'Original' },
	{ id: 'compressed', label: 'Compressed' },
];

interface CompareToolbarProps {
	fileName: string;
	viewMode: CompareViewMode;
	onViewModeChange: (mode: CompareViewMode) => void;
	onClose: () => void;
	committedZoom: number;
	isFitActive: boolean;
	zoomReadoutRef: RefObject<HTMLSpanElement | null>;
	onResetFit: () => void;
	onPresetZoom: (scale: number) => void;
	onStepZoom: (dir: 1 | -1) => void;
}

function chipClass(active: boolean): string {
	return `inline-flex min-h-10 items-center rounded-md px-2 font-mono text-xs transition-colors sm:min-h-8 ${
		active
			? 'bg-accent text-white'
			: 'text-secondary hover:bg-surface-hover hover:text-foreground'
	}`;
}

export const CompareToolbar = memo(function CompareToolbar({
	fileName,
	viewMode,
	onViewModeChange,
	onClose,
	committedZoom,
	isFitActive,
	zoomReadoutRef,
	onResetFit,
	onPresetZoom,
	onStepZoom,
}: CompareToolbarProps) {
	return (
		<>
			<div className="border-border flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2.5">
				<div className="min-w-0">
					<h2 className="text-foreground truncate text-sm font-semibold">
						Before / After
					</h2>
					<p className="text-muted truncate text-xs">{fileName}</p>
				</div>
				<button
					type="button"
					onClick={onClose}
					aria-label="Close comparison"
					className="text-muted hover:text-foreground inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-white/10"
				>
					<svg
						className="h-5 w-5"
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
						strokeWidth={2}
						aria-hidden="true"
					>
						<path
							strokeLinecap="round"
							strokeLinejoin="round"
							d="M6 18L18 6M6 6l12 12"
						/>
					</svg>
				</button>
			</div>

			<div className="border-border bg-surface flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
				<div
					role="group"
					aria-label="View mode"
					className="bg-background border-border inline-flex flex-wrap items-center gap-0.5 rounded-lg border p-0.5"
				>
					{VIEW_MODES.map((m) => (
						<button
							key={m.id}
							type="button"
							aria-pressed={viewMode === m.id}
							onClick={() => onViewModeChange(m.id)}
							className={`${chipClass(viewMode === m.id)} px-2.5 font-sans font-medium`}
						>
							{m.label}
						</button>
					))}
				</div>

				<div
					role="group"
					aria-label="Zoom controls"
					className="flex flex-wrap items-center gap-1"
				>
					<button
						type="button"
						onClick={() => onStepZoom(-1)}
						aria-label="Zoom out"
						className="border-border text-secondary hover:bg-surface-hover hover:text-foreground inline-flex min-h-10 min-w-10 items-center justify-center rounded-md border font-mono text-sm sm:min-h-8 sm:min-w-8"
					>
						−
					</button>
					<span
						ref={zoomReadoutRef}
						title="Current magnification"
						className="text-secondary min-w-12 text-center font-mono text-xs tabular-nums"
					>
						{Math.round(committedZoom * 100)}%
					</span>
					<button
						type="button"
						onClick={() => onStepZoom(1)}
						aria-label="Zoom in"
						className="border-border text-secondary hover:bg-surface-hover hover:text-foreground inline-flex min-h-10 min-w-10 items-center justify-center rounded-md border font-mono text-sm sm:min-h-8 sm:min-w-8"
					>
						+
					</button>
					<div className="bg-background border-border inline-flex items-center gap-0.5 rounded-lg border p-0.5">
						<button
							type="button"
							aria-pressed={isFitActive}
							onClick={onResetFit}
							className={chipClass(isFitActive)}
						>
							Fit
						</button>
						{COMPARE_ZOOM_PRESETS.map((preset) => {
							const active = !isFitActive && Math.abs(committedZoom - preset) <= 0.01;
							return (
								<button
									key={preset}
									type="button"
									aria-pressed={active}
									onClick={() => onPresetZoom(preset)}
									className={chipClass(active)}
								>
									{preset}×
								</button>
							);
						})}
					</div>
				</div>
			</div>
		</>
	);
});
