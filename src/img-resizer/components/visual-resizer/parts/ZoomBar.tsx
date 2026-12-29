'use client';

import { memo, useCallback } from 'react';
import { clamp } from '../utils/geometry';
import { MIN_ZOOM, MAX_ZOOM, DEFAULT_ZOOM } from '../utils/types';
import type { ZoomBarProps } from '../utils/types';

const QUICK_ZOOM = [
	{ label: 'Fit', value: DEFAULT_ZOOM },
	{ label: '50%', value: 0.5 },
	{ label: '100%', value: 1.0 },
	{ label: '200%', value: 2.0 },
] as const;

export const ZoomBar = memo(function ZoomBar({ zoom, onZoom, onReset }: ZoomBarProps) {
	const pct = Math.round(zoom * 100);

	const step = useCallback(
		(delta: number) => onZoom(clamp(+(zoom + delta).toFixed(2), MIN_ZOOM, MAX_ZOOM)),
		[zoom, onZoom],
	);

	return (
		<div className="flex flex-wrap items-center justify-between px-3 sm:px-4 py-2 sm:py-1.5 border-t border-border bg-elevated/40 gap-2">
			{/* Zoom slider group */}
			<div className="flex items-center gap-1.5 min-w-0">
				<span className="text-[10px] text-muted select-none">Zoom</span>
				<button
					type="button"
					aria-label="Zoom out"
					onClick={() => step(-0.1)}
					className="w-9 h-9 sm:w-6 sm:h-6 rounded-md sm:rounded flex items-center justify-center text-muted hover:text-foreground hover:bg-white/5 transition-colors shrink-0"
					title="Zoom out (Ctrl+−)"
				>
					<svg
						className="w-3.5 h-3.5 sm:w-3 sm:h-3"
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
					className="w-20 sm:w-24 h-1.5 sm:h-1 accent-accent cursor-pointer"
					style={{ accentColor: 'var(--accent)' }}
				/>
				<button
					type="button"
					aria-label="Zoom in"
					onClick={() => step(0.1)}
					className="w-9 h-9 sm:w-6 sm:h-6 rounded-md sm:rounded flex items-center justify-center text-muted hover:text-foreground hover:bg-white/5 transition-colors shrink-0"
					title="Zoom in (Ctrl+=)"
				>
					<svg
						className="w-3.5 h-3.5 sm:w-3 sm:h-3"
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
						strokeWidth={2}
					>
						<path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
					</svg>
				</button>
				<span className="text-[11px] sm:text-[10px] font-mono text-muted w-9 sm:w-8 text-center select-none shrink-0">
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
							className={`min-h-9 sm:min-h-0 px-2.5 sm:px-1.5 py-1.5 sm:py-0.5 rounded-md sm:rounded text-[11px] sm:text-[10px] transition-colors ${
								active
									? 'text-accent bg-accent/10 font-medium'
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
			<span className="text-[9px] text-muted/50 hidden lg:inline select-none">
				Scroll=zoom · Space+drag=pan · Dbl-click=toggle · Pinch=zoom
			</span>
		</div>
	);
});
