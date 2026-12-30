'use client';

import { memo } from 'react';
import { motion } from 'motion/react';
import { CancelButton } from '@/components/CancelButton';
import { RetryButton } from '@/components/RetryButton';
import { ShareButton } from '@/components/ShareButton';
import { formatBytes } from '@/lib/imageUtils';

interface ActionBarProps {
	isProcessing: boolean;
	pendingCount: number;
	doneCount: number;
	retryableCount: number;
	processingCount: number;
	canShare: boolean;
	onResizeAll: () => void;
	onCancelAll: () => void;
	onRetryAll: () => void;
	onDownloadAll: () => void;
	onShareAll: () => void;
	onClearAll?: () => void;
}

export const ResizerDesktopActions = memo(function ResizerDesktopActions({
	isProcessing,
	pendingCount,
	doneCount,
	retryableCount,
	processingCount,
	canShare,
	onResizeAll,
	onCancelAll,
	onRetryAll,
	onDownloadAll,
	onShareAll,
	onClearAll,
}: ActionBarProps) {
	return (
		<div className="flex items-start justify-between gap-2">
			<div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
				{pendingCount > 0 && (
					<button
						type="button"
						onClick={onResizeAll}
						disabled={isProcessing}
						className="btn-primary hidden min-h-11 px-4 py-2 text-sm lg:inline-flex lg:items-center lg:gap-2"
					>
						{isProcessing ? 'Resizing...' : `Resize All (${pendingCount})`}
					</button>
				)}
				{isProcessing && (
					<span className="hidden lg:inline-flex">
						<CancelButton
							onClick={onCancelAll}
							variant="all"
							count={processingCount}
							size="md"
						/>
					</span>
				)}
				{!isProcessing && retryableCount > 0 && (
					<RetryButton
						onClick={onRetryAll}
						variant="all"
						count={retryableCount}
						size="md"
					/>
				)}
				{doneCount > 0 && (
					<>
						<button
							type="button"
							onClick={onDownloadAll}
							className={`${canShare || pendingCount > 0 ? 'btn-secondary' : 'btn-primary'} hidden min-h-11 px-4 py-2 text-sm lg:inline-flex`}
						>
							Download All ({doneCount})
						</button>
						<span className="hidden lg:inline-flex">
							<ShareButton
								onClick={onShareAll}
								label={doneCount === 1 ? 'Share' : `Share All (${doneCount})`}
								variant={canShare && pendingCount === 0 ? 'primary' : 'secondary'}
								fullWidth={false}
								size="md"
							/>
						</span>
					</>
				)}
			</div>
			{onClearAll && (
				<button
					type="button"
					onClick={onClearAll}
					disabled={isProcessing}
					className="text-muted min-h-11 shrink-0 px-2 py-2 text-sm transition-colors hover:text-red-400 disabled:opacity-50"
				>
					Clear All
				</button>
			)}
		</div>
	);
});

export const ResizerMobileBottomBar = memo(function ResizerMobileBottomBar({
	isProcessing,
	pendingCount,
	doneCount,
	retryableCount,
	processingCount,
	canShare,
	onResizeAll,
	onCancelAll,
	onRetryAll,
	onDownloadAll,
	onShareAll,
}: ActionBarProps) {
	return (
		<div className="glass fixed inset-x-0 bottom-0 z-30 border-t border-white/8 px-3 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] lg:hidden">
			<div className="mx-auto flex max-w-lg items-center gap-2">
				{isProcessing ? (
					<CancelButton
						onClick={onCancelAll}
						variant="all"
						count={processingCount}
						size="md"
					/>
				) : pendingCount > 0 ? (
					<button
						type="button"
						onClick={onResizeAll}
						disabled={isProcessing}
						className="btn-primary min-h-11 flex-1 rounded-xl px-4 py-2.5 text-sm font-medium"
					>
						Resize All ({pendingCount})
					</button>
				) : doneCount > 0 ? (
					<>
						<div className="flex-1">
							<ShareButton
								onClick={onShareAll}
								label={doneCount === 1 ? 'Share' : `Share (${doneCount})`}
								variant={canShare ? 'primary' : 'secondary'}
								fullWidth
								size="md"
							/>
						</div>
						<button
							type="button"
							onClick={onDownloadAll}
							className={`${canShare ? 'btn-secondary' : 'btn-primary'} min-h-11 flex-1 rounded-xl px-4 py-2.5 text-sm font-medium`}
						>
							{doneCount === 1 ? 'Download' : `Download (${doneCount})`}
						</button>
					</>
				) : (
					retryableCount > 0 && (
						<RetryButton
							onClick={onRetryAll}
							variant="all"
							count={retryableCount}
							size="md"
						/>
					)
				)}
			</div>
		</div>
	);
});

interface ResizeSummaryProps {
	stats: {
		totalOriginal: number;
		totalResized: number;
		doneCount: number;
		formattedOriginal: string;
		formattedResized: string;
	};
	totalCount: number;
}

export const ResizeSummary = memo(function ResizeSummary({
	stats,
	totalCount,
}: ResizeSummaryProps) {
	return (
		<motion.div
			initial={{ opacity: 0, y: 10 }}
			animate={{ opacity: 1, y: 0 }}
			className="glass border-l-accent/40 rounded-xl border-l-2 p-4"
		>
			<div className="mb-3 flex flex-wrap items-center justify-between gap-1.5">
				<span className="text-foreground text-sm font-medium">Resize Summary</span>
				<span className="text-muted font-mono text-xs">
					{stats.doneCount}/{totalCount} processed
				</span>
			</div>
			<div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
				<div>
					<p className="text-muted mb-0.5 text-xs">Original</p>
					<p className="text-foreground font-mono text-sm">{stats.formattedOriginal}</p>
				</div>
				<div>
					<p className="text-muted mb-0.5 text-xs">Resized</p>
					<p className="text-foreground font-mono text-sm">{stats.formattedResized}</p>
				</div>
				<div>
					<p className="text-muted mb-0.5 text-xs">Difference</p>
					<p
						className={`font-mono text-sm ${stats.totalResized <= stats.totalOriginal ? 'text-green-400' : 'text-amber-400'}`}
					>
						{stats.totalResized <= stats.totalOriginal ? '-' : '+'}
						{formatBytes(Math.abs(stats.totalOriginal - stats.totalResized))}
					</p>
				</div>
			</div>
		</motion.div>
	);
});
