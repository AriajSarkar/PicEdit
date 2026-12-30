'use client';

import { memo } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { RetryButton, ShareButton } from '@/components';
import type { BuiltPdf } from '@/features/img-converter/hooks/useConversion';
import type { PrimaryActionSpec } from '@/features/img-converter/lib/converterActionUtils';
import { ACTION_ICON_PATHS } from '@/features/img-converter/lib/converterUiHelpers';
import { formatBytes } from '@/lib/imageUtils';

interface InlineActionBarProps {
	primaryAction: PrimaryActionSpec;
	queueStatusText: string;
	isProcessing: boolean;
	pendingCount: number;
	doneCount: number;
	retryableCount: number;
	onPrimaryAction: () => void;
	onOpenExport: () => void;
	onRetryAll: () => void;
	onClearAll: () => void;
}

export const InlineActionBar = memo(function InlineActionBar({
	primaryAction,
	queueStatusText,
	isProcessing,
	pendingCount,
	doneCount,
	retryableCount,
	onPrimaryAction,
	onOpenExport,
	onRetryAll,
	onClearAll,
}: InlineActionBarProps) {
	return (
		<div className="flex flex-wrap items-center justify-between gap-2">
			<div className="hidden min-w-0 flex-1 flex-wrap items-center gap-2 lg:flex">
				<button
					type="button"
					onClick={onPrimaryAction}
					disabled={primaryAction.disabled}
					className="btn-primary inline-flex min-h-10 items-center justify-center gap-2 px-4 py-2 text-sm disabled:opacity-60"
				>
					<svg
						className={`h-4 w-4 shrink-0 ${primaryAction.kind === 'loading' ? 'animate-spin' : ''}`}
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
						strokeWidth={2}
						aria-hidden="true"
					>
						<path
							strokeLinecap="round"
							strokeLinejoin="round"
							d={ACTION_ICON_PATHS[primaryAction.icon]}
						/>
					</svg>
					<span>{primaryAction.label}</span>
				</button>
				{primaryAction.subLabel && (
					<span className="text-secondary font-mono text-xs">
						{primaryAction.subLabel}
					</span>
				)}
				{!isProcessing && pendingCount > 0 && doneCount > 0 && (
					<button
						type="button"
						onClick={onOpenExport}
						className="btn-secondary min-h-10 px-3.5 py-2 text-sm"
					>
						Export &amp; Share ({doneCount})
					</button>
				)}
				{!isProcessing && primaryAction.kind !== 'retry' && retryableCount > 0 && (
					<RetryButton
						onClick={onRetryAll}
						variant="all"
						count={retryableCount}
						size="md"
					/>
				)}
			</div>

			<span className="text-secondary min-w-0 flex-1 truncate text-xs lg:hidden">
				{queueStatusText}
			</span>

			<button
				type="button"
				onClick={onClearAll}
				disabled={isProcessing}
				className="text-muted min-h-10 shrink-0 px-2 py-2 text-sm transition-colors hover:text-red-400 disabled:opacity-50"
			>
				Clear All
			</button>
		</div>
	);
});

interface MobileStickyBarProps {
	primaryAction: PrimaryActionSpec;
	doneCount: number;
	onPrimaryAction: () => void;
	onDownloadAll: () => void;
}

export const MobileStickyBar = memo(function MobileStickyBar({
	primaryAction,
	doneCount,
	onPrimaryAction,
	onDownloadAll,
}: MobileStickyBarProps) {
	return (
		<div className="glass fixed inset-x-0 bottom-0 z-30 border-t border-white/8 px-3 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] lg:hidden">
			<div className="flex items-center gap-2">
				<button
					type="button"
					onClick={onPrimaryAction}
					disabled={primaryAction.disabled}
					className="btn-primary flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center px-3 py-1.5 text-sm leading-tight disabled:opacity-60"
				>
					<span className="flex items-center gap-1.5 truncate">
						<svg
							className={`h-4 w-4 shrink-0 ${primaryAction.kind === 'loading' ? 'animate-spin' : ''}`}
							fill="none"
							viewBox="0 0 24 24"
							stroke="currentColor"
							strokeWidth={2}
							aria-hidden="true"
						>
							<path
								strokeLinecap="round"
								strokeLinejoin="round"
								d={ACTION_ICON_PATHS[primaryAction.icon]}
							/>
						</svg>
						<span className="min-[380px]:hidden">{primaryAction.shortLabel}</span>
						<span className="hidden min-[380px]:inline">{primaryAction.label}</span>
					</span>
					{primaryAction.subLabel && (
						<span className="mt-0.5 truncate text-[10px] font-normal text-white/90">
							{primaryAction.subLabel}
						</span>
					)}
				</button>

				{primaryAction.kind === 'export' && (
					<button
						type="button"
						onClick={onDownloadAll}
						className="btn-secondary min-h-11 shrink-0 px-3 text-xs font-medium"
					>
						{doneCount > 1 ? 'ZIP' : 'Save'}
					</button>
				)}
			</div>
		</div>
	);
});

interface PdfReadyFallbackBannerProps {
	builtPdf: BuiltPdf | null;
	canShare: boolean;
	onShare: () => Promise<void>;
	onDownload: () => void;
	onDismiss: () => void;
}

export const PdfReadyFallbackBanner = memo(function PdfReadyFallbackBanner({
	builtPdf,
	canShare,
	onShare,
	onDownload,
	onDismiss,
}: PdfReadyFallbackBannerProps) {
	return (
		<AnimatePresence>
			{builtPdf && (
				<motion.div
					initial={{ opacity: 0, y: -6 }}
					animate={{ opacity: 1, y: 0 }}
					exit={{ opacity: 0, y: -6 }}
					className="border-accent/35 bg-accent-soft flex flex-col gap-3 rounded-xl border p-3.5 sm:flex-row sm:items-center"
				>
					<div className="min-w-0 flex-1">
						<p className="text-foreground text-sm font-semibold">
							PDF Ready · {builtPdf.pageCount}{' '}
							{builtPdf.pageCount === 1 ? 'page' : 'pages'} ·{' '}
							{formatBytes(builtPdf.size)}
						</p>
						<p className="text-secondary truncate text-xs">{builtPdf.filename}</p>
					</div>
					<div className="flex shrink-0 flex-wrap items-center gap-2">
						<ShareButton
							onClick={onShare}
							label="Share PDF"
							variant={canShare ? 'primary' : 'secondary'}
							size="sm"
						/>
						<button
							type="button"
							onClick={onDownload}
							className={`${canShare ? 'btn-secondary' : 'btn-primary'} min-h-10 px-3.5 text-xs`}
						>
							Download PDF
						</button>
						<button
							type="button"
							onClick={onDismiss}
							aria-label="Dismiss PDF ready banner"
							className="text-muted hover:text-foreground flex min-h-9 min-w-9 items-center justify-center rounded-lg hover:bg-white/10"
						>
							×
						</button>
					</div>
				</motion.div>
			)}
		</AnimatePresence>
	);
});
