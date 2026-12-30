'use client';

import { memo } from 'react';
import { motion } from 'motion/react';
import { RESIZE_PRESETS, type ResizerConfig, type ResizeItem } from '@/features/img-resizer/types';
import { formatBytes } from '@/lib/imageUtils';

const EMPTY_GIF =
	'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==';

const ICON_BTN_BASE =
	'inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors sm:min-h-0 sm:min-w-0 sm:p-1.5';

function describeResolvedTarget(config: ResizerConfig): string {
	if (config.method === 'preset') {
		return RESIZE_PRESETS.find((p) => p.id === config.presetId)?.label ?? 'Preset';
	}
	if (config.method === 'percentage') return `${config.percentage}%`;
	if (config.method === 'pack') return `Pack: ${config.packId}`;
	if (config.method === 'carousel') return `${config.carouselSlides} slides`;
	return config.fit === 'cover'
		? 'Cover'
		: config.fit === 'stretch'
			? 'Stretch'
			: config.fit === 'contain'
				? 'Contain'
				: 'Smart fill';
}

function RowIcon({ d, filledCircle }: { d?: string; filledCircle?: boolean }) {
	return (
		<svg
			className="h-4 w-4"
			fill="none"
			viewBox="0 0 24 24"
			stroke="currentColor"
			strokeWidth={2}
			aria-hidden="true"
		>
			{filledCircle ? (
				<>
					<circle cx="12" cy="12" r="9" />
					<rect x="9" y="9" width="6" height="6" rx="0.5" fill="currentColor" />
				</>
			) : (
				<path strokeLinecap="round" strokeLinejoin="round" d={d} />
			)}
		</svg>
	);
}

export interface ResizeRowProps {
	item: ResizeItem;
	resolvedConfig: ResizerConfig;
	outputDims: { width: number; height: number };
	isSelected: boolean;
	hasOverride: boolean;
	onSelect: (id: string) => void;
	onOpenVisual?: ((id: string) => void) | undefined;
	onRemove: (id: string) => void;
	onDownload: (id: string) => void;
	onShare?: ((id: string) => void) | undefined;
	canShare?: boolean | undefined;
	onResize: (id: string) => void;
	onRetry: (id: string) => void;
	onCancel: (id: string) => void;
}

export const ResizeRow = memo(function ResizeRow({
	item,
	resolvedConfig,
	outputDims,
	isSelected,
	hasOverride,
	onSelect,
	onOpenVisual,
	onRemove,
	onDownload,
	onShare,
	canShare,
	onResize,
	onRetry,
	onCancel,
}: ResizeRowProps) {
	const result = item.result;
	const thumbnailSrc = result?.dataUrl || item.thumbnail || item.preview || EMPTY_GIF;
	const targetLabel = describeResolvedTarget(resolvedConfig);
	const compliance = result?.targetCompliance;

	return (
		<motion.div
			initial={{ opacity: 0, x: -16 }}
			animate={{ opacity: 1, x: 0 }}
			exit={{ opacity: 0, x: 16 }}
			transition={{ duration: 0.18 }}
			className={`group flex flex-col gap-2.5 rounded-xl border p-3 transition-colors sm:flex-row sm:items-center sm:gap-3 ${
				isSelected
					? 'border-accent bg-accent/5 ring-accent/35 ring-1'
					: 'bg-elevated border-border hover:border-border-light'
			}`}
			style={{ contentVisibility: 'auto', containIntrinsicSize: '0 84px' }}
		>
			<button
				type="button"
				onClick={() => onSelect(item.id)}
				aria-pressed={isSelected}
				aria-label={`Select ${item.file.name} to edit its settings`}
				className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-white/30 focus-visible:ring-offset-0"
			>
				<div className="checkerboard h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-white/5">
					<img
						src={thumbnailSrc}
						alt={item.file.name}
						className="h-full w-full object-cover"
						loading="lazy"
						decoding="async"
					/>
				</div>

				<div className="min-w-0 flex-1">
					<div className="flex min-w-0 items-center gap-1.5">
						<p className="text-foreground truncate text-sm font-medium">
							{item.file.name}
						</p>
						{hasOverride ? (
							<span className="bg-accent/15 text-accent-text border-accent/25 shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-medium">
								Custom ★
							</span>
						) : (
							<span className="text-muted hidden shrink-0 text-[10px] sm:inline">
								{targetLabel}
							</span>
						)}
					</div>

					{item.status === 'processing' && (
						<div className="mt-1">
							<div className="text-muted mb-1 flex items-center justify-between gap-2 text-xs">
								<span className="truncate">{item.stage}</span>
								<span className="shrink-0 font-mono tabular-nums">
									{item.progress}%
								</span>
							</div>
							<div className="h-1 w-full overflow-hidden rounded-full bg-white/5">
								<div
									className="bg-accent h-full rounded-full transition-[width] duration-200"
									style={{ width: `${item.progress}%` }}
								/>
							</div>
						</div>
					)}

					{item.status === 'done' && result && (
						<div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
							<span className="text-muted font-mono text-xs">
								{item.originalWidth}×{item.originalHeight}
							</span>
							<span className="text-accent-text text-xs" aria-hidden="true">
								→
							</span>
							<span className="text-accent-text font-mono text-xs font-medium">
								{outputDims.width}×{outputDims.height}
							</span>
							<span className="text-muted font-mono text-xs">
								{formatBytes(result.newSize)}
							</span>
							{compliance && (
								<span
									className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${
										compliance.withinBudget
											? 'bg-emerald-500/15 text-emerald-300'
											: 'bg-amber-500/15 text-amber-300'
									}`}
								>
									{compliance.targetMinBytes > 0
										? `${Math.round(compliance.targetMinBytes / 1024)}–`
										: '≤'}
									{Math.round(compliance.targetMaxBytes / 1024)} KB{' '}
									{compliance.withinBudget
										? 'OK'
										: compliance.exceededMax
											? 'OVER'
											: 'LOW'}
								</span>
							)}
						</div>
					)}

					{item.status === 'error' && (
						<p className="mt-0.5 text-xs wrap-break-word text-red-400">{item.error}</p>
					)}

					{item.status === 'pending' && (
						<p className="text-muted mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
							<span className="font-mono">
								{item.originalWidth}×{item.originalHeight}
							</span>
							<span className="text-accent-text font-mono">
								→ {outputDims.width}×{outputDims.height}
							</span>
							{hasOverride && <span className="text-secondary">{targetLabel}</span>}
						</p>
					)}
				</div>
			</button>

			<div className="flex shrink-0 items-center justify-end gap-1.5 border-t border-white/5 pt-2 sm:gap-1 sm:border-t-0 sm:pt-0">
				{onOpenVisual && item.originalWidth > 0 && (
					<button
						type="button"
						aria-label={`Visual resize ${item.file.name}`}
						onClick={(e) => {
							e.stopPropagation();
							onOpenVisual(item.id);
						}}
						className={`${ICON_BTN_BASE} text-secondary hover:text-accent-text hover:bg-accent/10`}
						title="Open in Visual Resizer"
					>
						<RowIcon d="M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15" />
					</button>
				)}

				{item.status === 'pending' && (
					<button
						type="button"
						aria-label={`Resize ${item.file.name}`}
						onClick={(e) => {
							e.stopPropagation();
							onResize(item.id);
						}}
						className={`${ICON_BTN_BASE} hover:bg-accent/10 text-accent-text`}
						title="Resize"
					>
						<RowIcon d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4" />
					</button>
				)}

				{item.status === 'processing' && (
					<button
						type="button"
						aria-label={`Cancel processing ${item.file.name}`}
						onClick={(e) => {
							e.stopPropagation();
							onCancel(item.id);
						}}
						className={`${ICON_BTN_BASE} text-red-400 hover:bg-red-500/10`}
						title="Cancel"
					>
						<RowIcon filledCircle />
					</button>
				)}

				{item.status === 'done' && (
					<>
						<button
							type="button"
							aria-label={`Re-resize ${item.file.name}`}
							onClick={(e) => {
								e.stopPropagation();
								onRetry(item.id);
							}}
							className={`${ICON_BTN_BASE} text-amber-400 hover:bg-amber-500/10`}
							title="Re-resize"
						>
							<RowIcon d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
						</button>
						<button
							type="button"
							aria-label={`Download ${item.file.name}`}
							onClick={(e) => {
								e.stopPropagation();
								onDownload(item.id);
							}}
							className={`${ICON_BTN_BASE} text-green-400 hover:bg-green-500/10`}
							title="Download"
						>
							<RowIcon d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
						</button>
						{onShare && (
							<button
								type="button"
								aria-label={`Share ${item.file.name}`}
								onClick={(e) => {
									e.stopPropagation();
									onShare(item.id);
								}}
								className={`${ICON_BTN_BASE} hover:bg-accent/10 text-accent-text`}
								title={canShare ? 'Share' : 'Share (mobile HTTPS)'}
							>
								<RowIcon d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z" />
							</button>
						)}
					</>
				)}

				{item.status === 'error' && (
					<button
						type="button"
						aria-label={`Retry ${item.file.name}`}
						onClick={(e) => {
							e.stopPropagation();
							onRetry(item.id);
						}}
						className={`${ICON_BTN_BASE} text-amber-400 hover:bg-amber-500/10`}
						title="Retry"
					>
						<RowIcon d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
					</button>
				)}

				<button
					type="button"
					aria-label={`Remove ${item.file.name}`}
					onClick={(e) => {
						e.stopPropagation();
						onRemove(item.id);
					}}
					className={`${ICON_BTN_BASE} text-muted opacity-100 hover:bg-red-500/10 hover:text-red-400 focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100`}
					title="Remove"
				>
					<RowIcon d="M6 18L18 6M6 6l12 12" />
				</button>
			</div>
		</motion.div>
	);
});
