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
	onClose,
	onToggleAspectLock,
	aspectLockForced = false,
	liveRefs,
}: ToolbarProps) {
	const modeTitle = cropRect ? 'Crop Frame' : 'Visual Resize';
	const shortTitle = cropRect ? 'Crop' : 'Resize';

	return (
		<div className="border-border bg-elevated/60 flex min-h-12 shrink-0 flex-nowrap items-center justify-between gap-2 border-b px-3 py-1.5 sm:px-4">
			<div className="flex min-w-0 shrink-0 items-center gap-2">
				<div className="bg-accent/10 flex h-6 w-6 shrink-0 items-center justify-center rounded-md">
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
				<span className="text-foreground hidden text-xs font-medium whitespace-nowrap sm:inline">
					{modeTitle}
				</span>
				<span className="text-foreground text-xs font-medium whitespace-nowrap sm:hidden">
					{shortTitle}
				</span>
				{itemCount > 1 && (
					<span className="text-muted shrink-0 font-mono text-[10px] whitespace-nowrap">
						{selectedIndex + 1}/{itemCount}
					</span>
				)}
			</div>

			<div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
				<div className="bg-background/60 border-border hidden items-center gap-1 rounded-md border px-2 py-0.5 md:flex">
					<span className="text-muted text-[10px]">{cropRect ? 'Crop' : 'Orig'}</span>
					<span
						ref={liveRefs?.origRef}
						className="text-secondary font-mono text-[10px] whitespace-nowrap"
					>
						{cropRect
							? `${cropRect.w}×${cropRect.h}`
							: `${originalWidth}×${originalHeight}`}
					</span>
				</div>

				<svg
					className="text-muted hidden h-3 w-3 shrink-0 md:block"
					fill="none"
					viewBox="0 0 24 24"
					stroke="currentColor"
					strokeWidth={2}
					aria-hidden="true"
				>
					<path
						strokeLinecap="round"
						strokeLinejoin="round"
						d="M13 7l5 5m0 0l-5 5m5-5H6"
					/>
				</svg>

				<div className="bg-accent-soft border-accent/30 flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5">
					<span
						ref={liveRefs?.dimsRef}
						className="text-accent-text font-mono text-[10px] font-semibold whitespace-nowrap"
					>
						{liveW}×{liveH}
					</span>
				</div>

				<div
					ref={liveRefs?.pctRef}
					className={`hidden shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium whitespace-nowrap sm:inline-flex ${
						isUpscale
							? 'border-warning/25 bg-warning/10 text-warning'
							: 'border-success/25 bg-success-soft text-success'
					}`}
				>
					{pctW}%
				</div>

				<button
					type="button"
					onClick={onToggleAspectLock}
					disabled={!onToggleAspectLock || aspectLockForced}
					aria-pressed={aspectLockForced || config.lockAspectRatio}
					className={`flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-lg border transition-colors disabled:cursor-not-allowed disabled:opacity-60 sm:h-7 sm:min-h-0 sm:w-7 sm:min-w-0 sm:rounded ${
						aspectLockForced || config.lockAspectRatio
							? 'text-accent-text border-accent/30 bg-accent-soft hover:bg-accent/20'
							: 'text-secondary border-border bg-background/60 hover:text-foreground hover:border-border-light'
					}`}
					title={
						aspectLockForced
							? 'Locked by Preset/Cover fit (switch Fit to Contain for free crop)'
							: config.lockAspectRatio
								? 'Aspect ratio locked — click for free crop'
								: 'Free crop — click to lock aspect ratio'
					}
					aria-label={
						aspectLockForced
							? 'Aspect ratio locked by preset or cover fit'
							: config.lockAspectRatio
								? 'Unlock aspect ratio'
								: 'Lock aspect ratio'
					}
				>
					<svg
						className="h-3.5 w-3.5 sm:h-3 sm:w-3"
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
						strokeWidth={2.5}
						aria-hidden="true"
					>
						{aspectLockForced || config.lockAspectRatio ? (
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
				</button>

				{onClose && (
					<>
						<div className="bg-border mx-0.5 hidden h-5 w-px shrink-0 sm:block" />
						<button
							type="button"
							onClick={onClose}
							className="bg-accent hover:bg-accent-hover flex min-h-10 shrink-0 items-center justify-center rounded-lg px-3 text-xs font-semibold text-white transition-colors sm:min-h-8 sm:px-3.5"
							title="Apply changes and close"
						>
							Done
						</button>
						<button
							type="button"
							aria-label="Close visual resizer"
							onClick={onClose}
							className="border-border bg-background/60 text-secondary hover:text-foreground hover:border-border-light flex min-h-10 min-w-10 shrink-0 items-center justify-center gap-1 rounded-lg border px-2 transition-colors sm:min-h-8 sm:min-w-8"
							title="Close (Esc)"
						>
							<svg
								className="h-4 w-4 sm:h-3.5 sm:w-3.5"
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
							<span className="hidden font-mono text-[10px] sm:inline">ESC</span>
						</button>
					</>
				)}
			</div>
		</div>
	);
});
