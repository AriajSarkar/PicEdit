'use client';

import { memo } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { TracerItem } from '@/features/img-converter/types';
import { formatBytes } from '@/lib/imageUtils';

interface TracerResultsProps {
	items: TracerItem[];
	onRemove: (id: string) => void;
	onDownload: (id: string) => void;
	onTrace: (id: string) => void;
	onRetry: (id: string) => void;
	onCancel: (id: string) => void;
	onShare?: ((id: string) => void) | undefined;
	canShare?: boolean | undefined;
}

const MAX_VISIBLE = 8;

export const TracerResults = memo(function TracerResults({
	items,
	onRemove,
	onDownload,
	onTrace,
	onRetry,
	onCancel,
	onShare,
	canShare,
}: TracerResultsProps) {
	if (items.length === 0) return null;

	const needsScroll = items.length > MAX_VISIBLE;
	const doneCount = items.filter((i) => i.status === 'done').length;
	const processingCount = items.filter((i) => i.status === 'processing').length;
	const errorCount = items.filter((i) => i.status === 'error').length;

	return (
		<div className="space-y-3">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h3 className="text-muted flex items-center gap-2 text-sm font-medium tracking-wider uppercase">
					<span className="bg-accent/60 h-4 w-1 rounded-full" />
					Images ({items.length})
				</h3>
				<div className="flex flex-wrap items-center gap-2">
					{processingCount > 0 && (
						<span className="bg-accent-soft text-accent-text inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs">
							<span className="bg-accent h-1.5 w-1.5 animate-pulse rounded-full" />
							{processingCount} tracing
						</span>
					)}
					{doneCount > 0 && (
						<span className="inline-flex items-center gap-1 rounded-full bg-green-500/10 px-2 py-0.5 text-xs text-green-400">
							{doneCount} done
						</span>
					)}
					{errorCount > 0 && (
						<span className="inline-flex items-center gap-1 rounded-full bg-red-500/10 px-2 py-0.5 text-xs text-red-400">
							{errorCount} failed
						</span>
					)}
				</div>
			</div>

			<div className={needsScroll ? 'max-h-[70vh] overflow-y-auto pr-1 sm:max-h-176' : ''}>
				<div className="space-y-2">
					<AnimatePresence initial={false}>
						{items.map((item) => (
							<TracerRow
								key={item.id}
								item={item}
								onRemove={onRemove}
								onDownload={onDownload}
								onTrace={onTrace}
								onRetry={onRetry}
								onCancel={onCancel}
								onShare={onShare}
								canShare={canShare}
							/>
						))}
					</AnimatePresence>
				</div>
			</div>

			{needsScroll && (
				<div className="text-muted flex items-center justify-center gap-1.5 text-xs">
					<svg
						className="h-3.5 w-3.5 animate-bounce [animation-iteration-count:3]"
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
						strokeWidth={2}
						aria-hidden="true"
						focusable={false}
					>
						<path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
					</svg>
					Scroll to see {items.length - MAX_VISIBLE} more
				</div>
			)}
		</div>
	);
});

// ── Row component ───────────────────────────────────────────────────────────

const TracerRow = memo(function TracerRow({
	item,
	onRemove,
	onDownload,
	onTrace,
	onRetry,
	onCancel,
	onShare,
	canShare,
}: {
	item: TracerItem;
	onRemove: (id: string) => void;
	onDownload: (id: string) => void;
	onTrace: (id: string) => void;
	onRetry: (id: string) => void;
	onCancel: (id: string) => void;
	onShare?: ((id: string) => void) | undefined;
	canShare?: boolean | undefined;
}) {
	const thumbnailSrc = item.thumbnail || item.preview;

	return (
		<motion.div
			layout
			initial={{ opacity: 0, y: 8 }}
			animate={{ opacity: 1, y: 0 }}
			exit={{ opacity: 0, x: -20, transition: { duration: 0.15 } }}
			className="glass group relative overflow-hidden rounded-xl px-3 py-2.5"
		>
			<div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:gap-3">
				{/* Thumbnails + Info */}
				<div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
					{/* Source thumbnail */}
					<div className="bg-elevated border-border h-11 w-11 shrink-0 overflow-hidden rounded-lg border sm:h-12 sm:w-12">
						<img
							src={thumbnailSrc}
							alt={item.file.name}
							className="h-full w-full object-cover"
							loading="lazy"
							decoding="async"
						/>
					</div>

					{/* Arrow */}
					<svg
						className="text-muted h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4"
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
						strokeWidth={2}
						aria-hidden="true"
						focusable={false}
					>
						<path
							strokeLinecap="round"
							strokeLinejoin="round"
							d="M13 7l5 5m0 0l-5 5m5-5H6"
						/>
					</svg>

					{/* SVG preview or status */}
					<div className="bg-elevated border-border flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border sm:h-12 sm:w-12">
						{item.status === 'done' && item.result ? (
							<img
								src={item.result.url}
								alt={`${item.file.name} traced`}
								className="h-full w-full bg-white object-contain"
								loading="lazy"
								decoding="async"
							/>
						) : item.status === 'processing' ? (
							<svg
								className="text-accent-text h-5 w-5 animate-spin"
								fill="none"
								viewBox="0 0 24 24"
								aria-hidden="true"
								focusable={false}
							>
								<circle
									className="opacity-25"
									cx="12"
									cy="12"
									r="10"
									stroke="currentColor"
									strokeWidth="4"
								/>
								<path
									className="opacity-75"
									fill="currentColor"
									d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
								/>
							</svg>
						) : item.status === 'error' ? (
							<svg
								className="h-5 w-5 text-red-400"
								fill="none"
								viewBox="0 0 24 24"
								stroke="currentColor"
								strokeWidth={2}
								aria-hidden="true"
								focusable={false}
							>
								<path
									strokeLinecap="round"
									strokeLinejoin="round"
									d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z"
								/>
							</svg>
						) : (
							<span className="text-muted font-mono text-xs">SVG</span>
						)}
					</div>

					{/* Info */}
					<div className="min-w-0 flex-1">
						<p className="text-foreground truncate text-sm">{item.file.name}</p>
						<div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
							{item.status === 'done' && item.result ? (
								<>
									<span className="text-muted text-xs">
										{formatBytes(item.result.originalSize)}
									</span>
									<span className="text-muted text-xs">→</span>
									<span className="text-accent-text text-xs font-medium">
										{formatBytes(item.result.svgSize)}
									</span>
									<span className="text-muted text-[10px]">
										{item.result.durationMs}ms
									</span>
								</>
							) : item.status === 'processing' ? (
								<>
									<span className="text-accent-text text-xs">
										{item.stage || 'Starting...'}
									</span>
									{item.progress > 0 && (
										<span className="text-muted font-mono text-xs tabular-nums">
											{item.progress}%
										</span>
									)}
								</>
							) : item.status === 'error' ? (
								<span className="text-xs wrap-break-word text-red-400">
									{item.error || 'Failed'}
								</span>
							) : (
								<span className="text-muted text-xs">
									{formatBytes(item.file.size)} · {item.originalWidth}×
									{item.originalHeight}
								</span>
							)}
						</div>
					</div>
				</div>

				{/* Actions */}
				<div className="flex shrink-0 items-center justify-end gap-1.5 border-t border-white/5 pt-2 sm:gap-1 sm:border-t-0 sm:pt-0">
					{item.status === 'pending' && (
						<button
							type="button"
							aria-label={`Trace ${item.file.name}`}
							onClick={() => onTrace(item.id)}
							className="hover:bg-accent/10 text-accent-text flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2.5 transition-colors sm:min-h-0 sm:min-w-0 sm:p-1.5"
							title="Trace to SVG"
						>
							<svg
								className="h-4 w-4"
								fill="none"
								viewBox="0 0 24 24"
								stroke="currentColor"
								strokeWidth={2}
								aria-hidden="true"
								focusable={false}
							>
								<path
									strokeLinecap="round"
									strokeLinejoin="round"
									d="M5.25 5.653c0-.856.917-1.398 1.667-.986l11.54 6.347a1.125 1.125 0 010 1.972l-11.54 6.347a1.125 1.125 0 01-1.667-.986V5.653z"
								/>
							</svg>
						</button>
					)}

					{item.status === 'processing' && (
						<button
							type="button"
							aria-label={`Cancel ${item.file.name}`}
							onClick={() => onCancel(item.id)}
							className="flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2.5 text-red-400 transition-colors hover:bg-red-500/10 sm:min-h-0 sm:min-w-0 sm:p-1.5"
							title="Cancel"
						>
							<svg
								className="h-4 w-4"
								fill="none"
								viewBox="0 0 24 24"
								stroke="currentColor"
								strokeWidth={2}
								aria-hidden="true"
								focusable={false}
							>
								<circle cx="12" cy="12" r="9" />
								<rect
									x="9"
									y="9"
									width="6"
									height="6"
									rx="0.5"
									fill="currentColor"
								/>
							</svg>
						</button>
					)}

					{item.status === 'done' && (
						<>
							<button
								type="button"
								aria-label={`Re-trace ${item.file.name}`}
								onClick={() => onRetry(item.id)}
								className="flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2.5 text-amber-400 transition-colors hover:bg-amber-500/10 sm:min-h-0 sm:min-w-0 sm:p-1.5"
								title="Re-trace with current settings"
							>
								<svg
									className="h-4 w-4"
									fill="none"
									viewBox="0 0 24 24"
									stroke="currentColor"
									strokeWidth={2}
									aria-hidden="true"
									focusable={false}
								>
									<path
										strokeLinecap="round"
										strokeLinejoin="round"
										d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
									/>
								</svg>
							</button>
							{onShare && (
								<button
									type="button"
									aria-label={`Share ${item.file.name} SVG`}
									onClick={() => onShare(item.id)}
									className="hover:bg-accent/10 text-accent-text flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2.5 transition-colors sm:min-h-0 sm:min-w-0 sm:p-1.5"
									title={canShare ? 'Share SVG' : 'Share (mobile HTTPS)'}
								>
									<svg
										className="h-4 w-4"
										fill="none"
										viewBox="0 0 24 24"
										stroke="currentColor"
										strokeWidth={2}
										aria-hidden="true"
										focusable={false}
									>
										<path
											strokeLinecap="round"
											strokeLinejoin="round"
											d="M7.217 10.907a2.25 2.25 0 100 2.186m0-2.186c.18.324.283.696.283 1.093s-.103.77-.283 1.093m0-2.186l9.566-5.314m-9.566 7.5l9.566 5.314m0 0a2.25 2.25 0 103.935 2.186 2.25 2.25 0 00-3.935-2.186zm0-12.814a2.25 2.25 0 103.933-2.185 2.25 2.25 0 00-3.933 2.185z"
										/>
									</svg>
								</button>
							)}
							<button
								type="button"
								aria-label={`Download ${item.file.name}`}
								onClick={() => onDownload(item.id)}
								className="flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2.5 text-green-400 transition-colors hover:bg-green-500/10 sm:min-h-0 sm:min-w-0 sm:p-1.5"
								title="Download SVG"
							>
								<svg
									className="h-4 w-4"
									fill="none"
									viewBox="0 0 24 24"
									stroke="currentColor"
									strokeWidth={2}
									aria-hidden="true"
									focusable={false}
								>
									<path
										strokeLinecap="round"
										strokeLinejoin="round"
										d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3"
									/>
								</svg>
							</button>
						</>
					)}

					{item.status === 'error' && (
						<button
							type="button"
							aria-label={`Retry ${item.file.name}`}
							onClick={() => onRetry(item.id)}
							className="flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2.5 text-amber-400 transition-colors hover:bg-amber-500/10 sm:min-h-0 sm:min-w-0 sm:p-1.5"
							title="Retry"
						>
							<svg
								className="h-4 w-4"
								fill="none"
								viewBox="0 0 24 24"
								stroke="currentColor"
								strokeWidth={2}
								aria-hidden="true"
								focusable={false}
							>
								<path
									strokeLinecap="round"
									strokeLinejoin="round"
									d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
								/>
							</svg>
						</button>
					)}

					<button
						type="button"
						aria-label={`Remove ${item.file.name}`}
						onClick={() => onRemove(item.id)}
						className="text-muted flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2.5 opacity-100 transition-colors hover:bg-red-500/10 hover:text-red-400 focus-visible:opacity-100 sm:min-h-0 sm:min-w-0 sm:p-1.5 sm:opacity-0 sm:group-hover:opacity-100"
						title="Remove"
					>
						<svg
							className="h-4 w-4"
							fill="none"
							viewBox="0 0 24 24"
							stroke="currentColor"
							strokeWidth={2}
							aria-hidden="true"
							focusable={false}
						>
							<path
								strokeLinecap="round"
								strokeLinejoin="round"
								d="M6 18L18 6M6 6l12 12"
							/>
						</svg>
					</button>
				</div>
			</div>

			{/* Progress bar for processing items */}
			{item.status === 'processing' && item.progress > 0 && (
				<div className="bg-elevated absolute right-0 bottom-0 left-0 h-0.5 overflow-hidden">
					<div
						className="bg-accent h-full transition-all duration-300"
						style={{ width: `${item.progress}%` }}
					/>
				</div>
			)}
		</motion.div>
	);
});
