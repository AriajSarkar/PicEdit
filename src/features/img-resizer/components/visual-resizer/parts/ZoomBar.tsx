'use client';

import { memo, useCallback } from 'react';
import { clamp } from '../utils/geometry';
import { MIN_ZOOM, MAX_ZOOM, DEFAULT_ZOOM } from '../utils/types';
import type { ZoomBarProps } from '../utils/types';

const QUICK_ZOOM = [
	{ label: 'Fit', value: DEFAULT_ZOOM },
	{ label: '50%', value: 0.5 },
	{ label: '150%', value: 1.5 },
	{ label: '200%', value: 2.0 },
] as const;

export const ZoomBar = memo(function ZoomBar({ zoom, onZoom, onReset }: ZoomBarProps) {
	const pct = Math.round(zoom * 100);

	const step = useCallback(
		(delta: number) => onZoom(clamp(+(zoom + delta).toFixed(2), MIN_ZOOM, MAX_ZOOM)),
		[zoom, onZoom],
	);

	return (
		<div className="border-border bg-elevated/40 flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-3 py-2 sm:px-4 sm:py-1.5">
			{/* Zoom slider group */}
			<div className="flex min-w-0 items-center gap-1.5">
				<span className="text-muted text-[10px] select-none">Zoom</span>
				<button
					type="button"
					aria-label="Zoom out"
					onClick={() => step(-0.1)}
					className="text-muted hover:text-foreground flex h-10 w-10 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-white/5 sm:h-6 sm:w-6 sm:rounded"
					title="Zoom out (Ctrl+−)"
				>
					<svg
						className="h-3.5 w-3.5 sm:h-3 sm:w-3"
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
						strokeWidth={2}
					>
						<path strokeLinecap="round" strokeLinejoin="round" d="M20 12H4" />
					</svg>
				</button>
				<input
					type="range"
					aria-label="Zoom level"
					min={MIN_ZOOM * 100}
					max={MAX_ZOOM * 100}
					value={zoom * 100}
					onChange={(e) => onZoom(clamp(+e.target.value / 100, MIN_ZOOM, MAX_ZOOM))}
					className="accent-accent h-1.5 w-20 cursor-pointer sm:h-1 sm:w-24"
					style={{ accentColor: 'var(--accent)' }}
				/>
				<button
					type="button"
					aria-label="Zoom in"
					onClick={() => step(0.1)}
					className="text-muted hover:text-foreground flex h-10 w-10 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-white/5 sm:h-6 sm:w-6 sm:rounded"
					title="Zoom in (Ctrl+=)"
				>
					<svg
						className="h-3.5 w-3.5 sm:h-3 sm:w-3"
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
						strokeWidth={2}
					>
						<path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
					</svg>
				</button>
				<span className="text-muted w-9 shrink-0 text-center font-mono text-[11px] select-none sm:w-8 sm:text-[10px]">
					{pct}%
				</span>
			</div>

			{/* Quick zoom presets */}
			<div className="flex flex-wrap items-center gap-1">
				{QUICK_ZOOM.map((q) => {
					const active =
						q.label === 'Fit' ? zoom === DEFAULT_ZOOM : Math.abs(zoom - q.value) < 0.01;
					return (
						<button
							type="button"
							key={q.label}
							onClick={() => (q.label === 'Fit' ? onReset() : onZoom(q.value))}
							className={`min-h-10 rounded-md px-2.5 py-1.5 text-[11px] transition-colors sm:min-h-0 sm:rounded sm:px-1.5 sm:py-0.5 sm:text-[10px] ${
								active
									? 'text-accent-text bg-accent/10 font-medium'
									: 'text-muted hover:text-foreground hover:bg-white/5'
							}`}
							title={
								q.label === 'Fit' ? 'Fit to canvas (Ctrl+0)' : `Zoom to ${q.label}`
							}
						>
							{q.label}
						</button>
					);
				})}
			</div>

			{/* Shortcut hints */}
			<span className="text-muted hidden text-[9px] select-none lg:inline">
				Scroll=zoom · Space+drag=pan · Dbl-click=toggle · Pinch=zoom
			</span>
		</div>
	);
});
