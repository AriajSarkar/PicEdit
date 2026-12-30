'use client';

import { memo } from 'react';
import { RetryButton } from '@/components/RetryButton';
import { CancelButton } from '@/components/CancelButton';
import { ShareButton } from '@/components/ShareButton';

interface ActionBarProps {
	formatLabel: string;
	isProcessing: boolean;
	processingCount: number;
	pendingCount: number;
	doneCount: number;
	retryableCount: number;
	canShare: boolean;
	onCompressAll: () => void;
	onCancelAll: () => void;
	onRetryAll: () => void;
	onDownloadAll: () => void;
	onShareAll: () => void;
	onClearAll: () => void;
}

export const CompressorDesktopActionBar = memo(function CompressorDesktopActionBar({
	formatLabel,
	isProcessing,
	processingCount,
	pendingCount,
	doneCount,
	retryableCount,
	canShare,
	onCompressAll,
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
						onClick={onCompressAll}
						disabled={isProcessing}
						className="btn-primary hidden min-h-11 px-4 py-2 text-sm sm:min-h-0 lg:inline-flex lg:items-center lg:gap-2"
					>
						{isProcessing ? (
							<span className="flex items-center gap-2">
								<svg
									className="h-4 w-4 animate-spin"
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
								Compressing...
							</span>
						) : (
							`Compress to ${formatLabel} (${pendingCount})`
						)}
					</button>
				)}
				{pendingCount > 0 && (
					<span className="text-muted text-xs lg:hidden">
						{pendingCount} queued &middot; {formatLabel}
					</span>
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
							className={`${canShare || pendingCount > 0 ? 'btn-secondary' : 'btn-primary'} hidden min-h-11 px-4 py-2 text-sm sm:min-h-0 lg:inline-flex`}
						>
							Download All ({doneCount})
						</button>
						<span className="hidden lg:inline-flex">
							<ShareButton
								onClick={onShareAll}
								label={doneCount === 1 ? 'Share' : `Share All (${doneCount})`}
								variant={canShare && pendingCount === 0 ? 'primary' : 'secondary'}
								size="md"
							/>
						</span>
					</>
				)}
			</div>
			<button
				type="button"
				onClick={onClearAll}
				disabled={isProcessing}
				className="text-muted min-h-11 shrink-0 px-2 py-2 text-sm transition-colors hover:text-red-400 disabled:opacity-50 sm:min-h-0"
			>
				Clear All
			</button>
		</div>
	);
});

type MobileBarProps = Omit<ActionBarProps, 'onClearAll'>;

export const CompressorMobileStickyBar = memo(function CompressorMobileStickyBar({
	formatLabel,
	isProcessing,
	processingCount,
	pendingCount,
	doneCount,
	retryableCount,
	canShare,
	onCompressAll,
	onCancelAll,
	onRetryAll,
	onDownloadAll,
	onShareAll,
}: MobileBarProps) {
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
						onClick={onCompressAll}
						disabled={isProcessing}
						className="btn-primary min-h-11 flex-1 rounded-xl px-4 py-2.5 text-sm font-medium"
					>
						Compress to {formatLabel} ({pendingCount})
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
