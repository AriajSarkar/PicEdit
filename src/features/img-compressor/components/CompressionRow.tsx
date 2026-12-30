'use client';

import { memo } from 'react';
import { motion } from 'motion/react';
import type { CompressionItem } from '@/features/img-compressor/hooks/useCompression';
import {
	COMPRESSOR_FORMAT_LABELS,
	CONTENT_CLASS_LABELS,
	hasCompressorOverride,
	resolveItemCompressorConfig,
} from '@/features/img-compressor/lib/compressorMeta';
import type { CompressorConfig } from '@/features/img-compressor/types';
import { formatBytes } from '@/lib/imageUtils';

const EMPTY_GIF =
	'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==';

const ICON_BTN_BASE =
	'inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors sm:min-h-0 sm:min-w-0 sm:p-1.5';

export interface CompressionRowProps {
	item: CompressionItem;
	globalConfig: CompressorConfig;
	isSelected: boolean;
	onSelect: (id: string) => void;
	onCompare: (id: string) => void;
	onRemove: (id: string) => void;
	onDownload: (id: string) => void;
	onShare?: ((id: string) => void) | undefined;
	canShare?: boolean | undefined;
	onCompress: (id: string) => void;
	onRetry: (id: string) => void;
	onCancel: (id: string) => void;
	getEstimate?: ((item: CompressionItem) => number) | undefined;
}

function getBudgetBadge(item: CompressionItem): { text: string; className: string } | null {
	const result = item.result;
	const budget = result?.targetBudget;
	if (!budget || !result) return null;
	if (budget.withinBudget) {
		return { text: 'Within budget', className: 'bg-success-soft text-success' };
	}
	if (budget.exceededMax) {
		const delta = Math.max(0, result.compressedSize - budget.targetBytes);
		return {
			text: `Exceeded by ${formatBytes(delta)}`,
			className: 'bg-amber-500/15 text-warning',
		};
	}
	if (budget.belowMin) {
		const delta = Math.max(0, (budget.minBytes ?? 0) - result.compressedSize);
		return {
			text: `Below min by ${formatBytes(delta)}`,
			className: 'bg-amber-500/15 text-warning',
		};
	}
	return null;
}

function getMetricLabel(item: CompressionItem): string | null {
	const result = item.result;
	if (!result) return null;
	if (result.msSsim !== undefined && result.msSsim > 0) {
		return `MS-SSIM ${result.msSsim.toFixed(4)}`;
	}
	if (result.ssim !== undefined && result.ssim > 0) {
		return `SSIM ${result.ssim.toFixed(4)}`;
	}
	return null;
}

function ActionIcon({ d, filledCircle }: { d?: string; filledCircle?: boolean }) {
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

export const CompressionRow = memo(function CompressionRow({
	item,
	globalConfig,
	isSelected,
	onSelect,
	onCompare,
	onRemove,
	onDownload,
	onShare,
	canShare,
	onCompress,
	onRetry,
	onCancel,
	getEstimate,
}: CompressionRowProps) {
	const result = item.result;
	const thumbnailSrc = result?.dataUrl || item.thumbnail || item.preview || EMPTY_GIF;
	const isCustom = hasCompressorOverride(globalConfig, item.override);
	const effectiveConfig = resolveItemCompressorConfig(globalConfig, item.override);
	const contentLabel = result?.contentClass
		? CONTENT_CLASS_LABELS[result.contentClass]
		: undefined;
	const budgetBadge = getBudgetBadge(item);
	const metricLabel = getMetricLabel(item);
	const hasChips = Boolean(
		isCustom ||
		contentLabel ||
		budgetBadge ||
		result?.keptOriginal ||
		result?.usedNativePng ||
		result?.metadataStripped,
	);
	const canCompare = item.status === 'done' && Boolean(result);

	const handleRowKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
		if (e.target !== e.currentTarget) return;
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			onSelect(item.id);
		}
	};

	return (
		<motion.div
			initial={{ opacity: 0, x: -20 }}
			animate={{ opacity: 1, x: 0 }}
			exit={{ opacity: 0, x: 20 }}
			transition={{ duration: 0.2 }}
			role="button"
			tabIndex={0}
			aria-pressed={isSelected}
			aria-label={`Select ${item.file.name} to edit settings${isCustom ? ' (custom settings)' : ''}`}
			onClick={() => onSelect(item.id)}
			onKeyDown={handleRowKeyDown}
			className={`bg-elevated group focus-visible:ring-accent/60 flex cursor-pointer flex-col gap-2.5 rounded-xl border p-3 transition-colors outline-none focus-visible:ring-2 sm:flex-row sm:items-center sm:gap-3 ${
				isSelected
					? 'border-accent ring-accent/40 ring-1'
					: 'border-border hover:border-border-light'
			}`}
			style={{ contentVisibility: 'auto', containIntrinsicSize: '0 88px' }}
		>
			<div className="flex min-w-0 flex-1 items-center gap-3">
				{canCompare ? (
					<button
						type="button"
						aria-label="Compare before and after"
						title="Compare before and after"
						onClick={(e) => {
							e.stopPropagation();
							onCompare(item.id);
						}}
						className="checkerboard focus-visible:ring-accent relative h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-white/5 focus-visible:ring-2 focus-visible:outline-none"
					>
						<img
							src={thumbnailSrc}
							alt={item.file.name}
							className="h-full w-full object-cover"
							loading="lazy"
							decoding="async"
						/>
						<span
							aria-hidden="true"
							className="absolute inset-x-0 bottom-0 flex items-center justify-center bg-black/65 py-0.5 text-white transition-colors hover:bg-black/80"
						>
							<svg
								className="h-3.5 w-3.5"
								fill="none"
								viewBox="0 0 24 24"
								stroke="currentColor"
								strokeWidth={2}
							>
								<path
									strokeLinecap="round"
									strokeLinejoin="round"
									d="M12 3v18M8 8l-4 4 4 4m8-8l4 4-4 4"
								/>
							</svg>
						</span>
					</button>
				) : (
					<div className="checkerboard h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-white/5">
						<img
							src={thumbnailSrc}
							alt={item.file.name}
							className="h-full w-full object-cover"
							loading="lazy"
							decoding="async"
						/>
					</div>
				)}

				<div className="min-w-0 flex-1">
					<div className="flex min-w-0 items-center gap-2">
						<p className="text-foreground min-w-0 truncate text-sm font-medium">
							{item.file.name}
						</p>
						{isCustom && item.status !== 'done' && (
							<span className="bg-accent-soft text-accent-text border-accent/40 shrink-0 rounded border px-1.5 py-0.5 font-mono text-[11px] font-medium">
								Custom · {COMPRESSOR_FORMAT_LABELS[effectiveConfig.format]} ★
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
								<motion.div
									className="bg-accent h-full rounded-full"
									initial={{ width: 0 }}
									animate={{ width: `${item.progress}%` }}
								/>
							</div>
						</div>
					)}

					{item.status === 'done' && result && (
						<div className="mt-0.5 space-y-1">
							<div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
								<span className="text-muted font-mono text-xs">
									{formatBytes(result.originalSize)}
								</span>
								<span className="text-accent-text text-xs" aria-hidden="true">
									→
								</span>
								<span
									className={`font-mono text-xs font-medium ${result.compressionRatio >= 0 ? 'text-success' : 'text-warning'}`}
								>
									{formatBytes(result.compressedSize)}
								</span>
								<span
									className={`font-mono text-xs ${result.compressionRatio >= 0 ? 'text-success/80' : 'text-warning/80'}`}
								>
									({result.compressionRatio >= 0 ? '-' : '+'}
									{Math.abs(result.compressionRatio).toFixed(1)}%)
								</span>
								{metricLabel && (
									<span className="text-secondary font-mono text-[11px]">
										{metricLabel}
									</span>
								)}
							</div>

							{hasChips && (
								<div className="flex flex-wrap items-center gap-1.5">
									{isCustom && (
										<span className="bg-accent-soft text-accent-text border-accent/40 rounded border px-1.5 py-0.5 font-mono text-[11px] font-medium">
											Custom ·{' '}
											{COMPRESSOR_FORMAT_LABELS[effectiveConfig.format]} ★
										</span>
									)}
									{contentLabel && (
										<span className="bg-accent-soft text-accent-text rounded px-1.5 py-0.5 text-[11px] font-medium">
											{contentLabel}
										</span>
									)}
									{budgetBadge && (
										<span
											className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-medium ${budgetBadge.className}`}
										>
											{budgetBadge.text}
										</span>
									)}
									{result.keptOriginal && (
										<span className="text-secondary rounded bg-white/5 px-1.5 py-0.5 text-[11px]">
											Kept original
										</span>
									)}
									{result.usedNativePng && (
										<span className="text-secondary rounded bg-white/5 px-1.5 py-0.5 text-[11px]">
											Native PNG
										</span>
									)}
									{result.metadataStripped && (
										<span className="text-muted rounded bg-white/5 px-1.5 py-0.5 text-[11px]">
											Metadata stripped
										</span>
									)}
								</div>
							)}
						</div>
					)}

					{item.status === 'error' && (
						<p className="text-error mt-0.5 text-xs wrap-break-word">{item.error}</p>
					)}

					{item.status === 'pending' && (
						<p className="text-muted mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
							<span className="font-mono">{formatBytes(item.file.size)}</span>
							{getEstimate && (
								<span className="text-accent-text font-mono">
									→ ~{formatBytes(getEstimate(item))} est.
								</span>
							)}
							<span>Ready to compress</span>
						</p>
					)}
				</div>
			</div>

			<div className="flex shrink-0 items-center justify-end gap-1.5 border-t border-white/5 pt-2 sm:gap-1 sm:border-t-0 sm:pt-0">
				{item.status === 'pending' && (
					<button
						type="button"
						aria-label={`Compress ${item.file.name}`}
						onClick={(e) => {
							e.stopPropagation();
							onCompress(item.id);
						}}
						className={`${ICON_BTN_BASE} hover:bg-accent/10 text-accent-text`}
						title="Compress"
					>
						<ActionIcon d="M19.5 13.5L12 21m0 0l-7.5-7.5M12 21V3" />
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
						className={`${ICON_BTN_BASE} text-error hover:bg-red-500/10`}
						title="Cancel"
					>
						<ActionIcon filledCircle />
					</button>
				)}

				{item.status === 'done' && (
					<>
						<button
							type="button"
							aria-label={`Retry ${item.file.name}`}
							onClick={(e) => {
								e.stopPropagation();
								onRetry(item.id);
							}}
							className={`${ICON_BTN_BASE} text-warning hover:bg-amber-500/10`}
							title="Retry with current settings"
						>
							<ActionIcon d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
						</button>
						<button
							type="button"
							aria-label={`Download ${item.file.name}`}
							onClick={(e) => {
								e.stopPropagation();
								onDownload(item.id);
							}}
							className={`${ICON_BTN_BASE} text-success hover:bg-green-500/10`}
							title="Download"
						>
							<ActionIcon d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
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
								<ActionIcon d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z" />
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
						className={`${ICON_BTN_BASE} text-warning hover:bg-amber-500/10`}
						title="Retry"
					>
						<ActionIcon d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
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
					<ActionIcon d="M6 18L18 6M6 6l12 12" />
				</button>
			</div>
		</motion.div>
	);
});
