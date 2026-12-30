'use client';

import { memo } from 'react';
import type { ToolbarProps } from '../utils/types';

export const Toolbar = memo(function Toolbar({
	config,
	liveW,
	liveH,
	originalWidth,
	originalHeight,
	cropRect,
	pctW,
	isUpscale,
	itemCount,
	selectedIndex,
}: ToolbarProps) {
	return (
		<div className="border-border bg-elevated/60 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
			<div className="flex items-center gap-2.5">
				<div className="bg-accent/10 flex h-6 w-6 items-center justify-center rounded-md">
					<svg
						className="text-accent-text h-3.5 w-3.5"
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
						strokeWidth={2}
					>
						<path
							strokeLinecap="round"
							strokeLinejoin="round"
							d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4"
						/>
					</svg>
				</div>
				<span className="text-foreground text-xs font-medium">Visual Resize</span>
				{itemCount > 1 && (
					<span className="text-muted text-[10px]">
						{selectedIndex + 1}/{itemCount}
					</span>
				)}
			</div>

			<div className="flex flex-wrap items-center gap-2">
				<div className="bg-background/60 border-border hidden items-center gap-1 rounded-md border px-2 py-0.5 sm:flex">
					<span className="text-muted text-[10px]">{cropRect ? 'Crop' : 'Orig'}</span>
					<span className="text-secondary font-mono text-[10px]">
						{cropRect
							? `${cropRect.w}×${cropRect.h}`
							: `${originalWidth}×${originalHeight}`}
					</span>
				</div>

				<svg
					className="text-muted hidden h-3 w-3 sm:block"
					fill="none"
					viewBox="0 0 24 24"
					stroke="currentColor"
					strokeWidth={2}
				>
					<path
						strokeLinecap="round"
						strokeLinejoin="round"
						d="M13 7l5 5m0 0l-5 5m5-5H6"
					/>
				</svg>

				<div className="bg-accent/8 border-accent/20 flex items-center gap-1 rounded-md border px-2 py-0.5">
					<span className="text-accent-text font-mono text-[10px] font-semibold">
						{liveW}×{liveH}
					</span>
				</div>

				<div
					className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${
						isUpscale
							? 'border-amber-400/15 bg-amber-400/8 text-amber-400/90'
							: 'border-emerald-400/15 bg-emerald-400/8 text-emerald-400/90'
					}`}
				>
					{pctW}%
				</div>

				<div
					className={`flex h-5 w-5 items-center justify-center rounded ${
						config.lockAspectRatio
							? 'text-accent-text bg-accent/8'
							: 'text-muted bg-background/40'
					}`}
					title={config.lockAspectRatio ? 'Aspect ratio locked' : 'Free resize'}
				>
					<svg
						className="h-3 w-3"
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
						strokeWidth={2.5}
					>
						{config.lockAspectRatio ? (
							<path
								strokeLinecap="round"
								strokeLinejoin="round"
								d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z"
							/>
						) : (
							<path
								strokeLinecap="round"
								strokeLinejoin="round"
								d="M13.5 10.5V6.75a4.5 4.5 0 119 0v3.75M3.75 21.75h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H3.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z"
							/>
						)}
					</svg>
				</div>
			</div>
		</div>
	);
});
