'use client';
import { memo } from 'react';
import { motion } from 'motion/react';
import type {
	CompressionComparisonItem,
	ConversionComparisonItem,
	ResizeComparisonItem,
} from '@/types/comparison';
import { formatBytes } from '@/lib/imageUtils';
import type { GlobalCompressionResultsProps } from './index';

type ResultRowProps = {
	item: CompressionComparisonItem | ResizeComparisonItem | ConversionComparisonItem;
	props: GlobalCompressionResultsProps;
};

export const ResultRow = memo(function ResultRow({ item, props }: ResultRowProps) {
	const isResize = props.mode === 'resize';
	const isConvert = props.mode === 'convert';
	const resizeItem = isResize ? (item as ResizeComparisonItem) : null;
	const compressionItem = !isResize && !isConvert ? (item as CompressionComparisonItem) : null;
	const conversionItem = isConvert ? (item as ConversionComparisonItem) : null;

	const convertPreviewUrl =
		isConvert &&
		conversionItem?.result?.dataUrl &&
		!conversionItem.result.dataUrl.startsWith('data:application/pdf')
			? conversionItem.result.dataUrl
			: undefined;

	const thumbnailSrc =
		(isResize
			? resizeItem!.result?.dataUrl || resizeItem!.thumbnail || resizeItem!.preview
			: isConvert
				? convertPreviewUrl || conversionItem!.thumbnail || conversionItem!.preview
				: compressionItem!.result?.dataUrl ||
					compressionItem!.thumbnail ||
					compressionItem!.preview) ||
		'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==';

	const resizeDims = isResize ? props.getOutputDimensions(resizeItem!) : null;

	return (
		<motion.div
			initial={{ opacity: 0, x: -20 }}
			animate={{ opacity: 1, x: 0 }}
			exit={{ opacity: 0, x: 20 }}
			transition={{ duration: 0.2 }}
			className="bg-elevated border-border group flex flex-col gap-2.5 rounded-xl border p-3 sm:flex-row sm:items-center sm:gap-3"
			style={{ contentVisibility: 'auto', containIntrinsicSize: '0 84px' }}
		>
			<div className="flex min-w-0 flex-1 items-center gap-3">
				<div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-white/5">
					<img
						src={thumbnailSrc}
						alt={item.file.name}
						className="h-full w-full object-cover"
						loading="lazy"
						decoding="async"
					/>
				</div>

				<div className="min-w-0 flex-1">
					<p className="text-foreground truncate text-sm font-medium">{item.file.name}</p>

					{item.status === 'processing' && (
						<div className="mt-1">
							<div className="text-muted mb-1 flex items-center justify-between gap-2 text-xs">
								<span className="truncate">{item.stage}</span>
								<span className="shrink-0 tabular-nums">{item.progress}%</span>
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

					{!isResize &&
						!isConvert &&
						item.status === 'done' &&
						compressionItem?.result && (
							<div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
								<span className="text-muted text-xs">
									{formatBytes(compressionItem.result.originalSize)}
								</span>
								<svg
									className="text-accent-text h-3 w-3 shrink-0"
									fill="none"
									viewBox="0 0 24 24"
									stroke="currentColor"
								>
									<path
										strokeLinecap="round"
										strokeLinejoin="round"
										strokeWidth={2}
										d="M13 7l5 5m0 0l-5 5m5-5H6"
									/>
								</svg>
								<span
									className={`text-xs font-medium ${compressionItem.result.compressionRatio >= 0 ? 'text-green-400' : 'text-amber-400'}`}
								>
									{formatBytes(compressionItem.result.compressedSize)}
								</span>
								<span
									className={`text-xs ${compressionItem.result.compressionRatio >= 0 ? 'text-green-400/70' : 'text-amber-400/70'}`}
								>
									({compressionItem.result.compressionRatio >= 0 ? '-' : '+'}
									{Math.abs(compressionItem.result.compressionRatio).toFixed(1)}%)
								</span>
								{compressionItem.result.ssim !== undefined &&
									compressionItem.result.ssim > 0 && (
										<span className="text-muted text-xs">
											SSIM: {compressionItem.result.ssim.toFixed(4)}
										</span>
									)}
							</div>
						)}

					{isResize && item.status === 'done' && resizeItem?.result && resizeDims && (
						<div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
							<span className="text-muted text-xs">
								{resizeItem.originalWidth}x{resizeItem.originalHeight}
							</span>
							<svg
								className="text-accent-text h-3 w-3 shrink-0"
								fill="none"
								viewBox="0 0 24 24"
								stroke="currentColor"
							>
								<path
									strokeLinecap="round"
									strokeLinejoin="round"
									strokeWidth={2}
									d="M13 7l5 5m0 0l-5 5m5-5H6"
								/>
							</svg>
							<span className="text-accent-text text-xs font-medium">
								{resizeDims.width}x{resizeDims.height}
							</span>
							<span className="text-muted text-xs">
								{formatBytes(resizeItem.result.newSize)}
							</span>
						</div>
					)}

					{isConvert && item.status === 'done' && conversionItem?.result && (
						<div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1">
							<span className="text-muted inline-flex items-center rounded bg-white/5 px-1.5 py-0.5 font-mono text-[10px] uppercase">
								{conversionItem.result.originalFormat}
							</span>
							<svg
								className="text-accent-text h-3 w-3 shrink-0"
								fill="none"
								viewBox="0 0 24 24"
								stroke="currentColor"
							>
								<path
									strokeLinecap="round"
									strokeLinejoin="round"
									strokeWidth={2}
									d="M13 7l5 5m0 0l-5 5m5-5H6"
								/>
							</svg>
							<span className="bg-accent/10 text-accent-text inline-flex items-center rounded px-1.5 py-0.5 font-mono text-[10px] uppercase">
								{conversionItem.result.outputFormat}
							</span>
							<span className="text-muted text-xs">
								{formatBytes(conversionItem.result.originalSize)}
							</span>
							<span className="text-muted text-xs">→</span>
							<span
								className={`text-xs font-medium ${conversionItem.result.compressionRatio >= 0 ? 'text-green-400' : 'text-amber-400'}`}
							>
								{formatBytes(conversionItem.result.convertedSize)}
							</span>
						</div>
					)}

					{item.status === 'error' && (
						<p className="mt-0.5 text-xs wrap-break-word text-red-400">{item.error}</p>
					)}

					{!isResize && !isConvert && item.status === 'pending' && (
						<p className="text-muted mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
							<span>{formatBytes(item.file.size)}</span>
							{props.getEstimate && (
								<span className="text-accent-text">
									-&gt; ~{formatBytes(props.getEstimate(compressionItem!))}{' '}
									estimated
								</span>
							)}
							<span>- Ready to compress</span>
						</p>
					)}

					{isConvert && item.status === 'pending' && (
						<p className="text-muted mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
							<span>{formatBytes(item.file.size)}</span>
							<span>- Ready to convert</span>
						</p>
					)}

					{isResize && item.status === 'pending' && resizeDims && (
						<p className="text-muted mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
							<span>
								{resizeItem!.originalWidth}x{resizeItem!.originalHeight}
							</span>
							<span className="text-accent-text">
								-&gt; {resizeDims.width}x{resizeDims.height}
							</span>
							<span>- Ready to resize</span>
						</p>
					)}
				</div>
			</div>

			<div className="flex shrink-0 items-center justify-end gap-1.5 border-t border-white/5 pt-2 sm:gap-1 sm:border-t-0 sm:pt-0">
				{item.status === 'pending' && !isResize && !isConvert && (
					<button
						type="button"
						aria-label={`Compress ${item.file.name}`}
						onClick={() => props.onCompress(item.id)}
						className="hover:bg-accent/10 text-accent-text inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors sm:min-h-0 sm:min-w-0 sm:p-1.5"
						title="Compress"
					>
						<svg
							className="h-4 w-4"
							fill="none"
							viewBox="0 0 24 24"
							stroke="currentColor"
							strokeWidth={2}
						>
							<path
								strokeLinecap="round"
								strokeLinejoin="round"
								d="M19.5 13.5L12 21m0 0l-7.5-7.5M12 21V3"
							/>
						</svg>
					</button>
				)}

				{item.status === 'pending' && isConvert && (
					<button
						type="button"
						aria-label={`Convert ${item.file.name}`}
						onClick={() => props.onConvert(item.id)}
						className="hover:bg-accent/10 text-accent-text inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors sm:min-h-0 sm:min-w-0 sm:p-1.5"
						title="Convert"
					>
						<svg
							className="h-4 w-4"
							fill="none"
							viewBox="0 0 24 24"
							stroke="currentColor"
							strokeWidth={2}
						>
							<path
								strokeLinecap="round"
								strokeLinejoin="round"
								d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4"
							/>
						</svg>
					</button>
				)}

				{item.status === 'pending' && isResize && (
					<button
						type="button"
						aria-label={`Resize ${item.file.name}`}
						onClick={() => props.onResize(item.id)}
						className="hover:bg-accent/10 text-accent-text inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors sm:min-h-0 sm:min-w-0 sm:p-1.5"
						title="Resize"
					>
						<svg
							className="h-4 w-4"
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
					</button>
				)}

				{item.status === 'processing' && (
					<button
						type="button"
						aria-label={`Cancel processing ${item.file.name}`}
						onClick={() => props.onCancel(item.id)}
						className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 text-red-400 transition-colors hover:bg-red-500/10 sm:min-h-0 sm:min-w-0 sm:p-1.5"
						title="Cancel"
					>
						<svg
							className="h-4 w-4"
							fill="none"
							viewBox="0 0 24 24"
							stroke="currentColor"
							strokeWidth={2}
						>
							<circle cx="12" cy="12" r="9" />
							<rect x="9" y="9" width="6" height="6" rx="0.5" fill="currentColor" />
						</svg>
					</button>
				)}

				{item.status === 'done' && (
					<>
						<button
							type="button"
							aria-label={`${isResize ? 'Re-resize' : 'Retry'} ${item.file.name}`}
							onClick={() => props.onRetry(item.id)}
							className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 text-amber-400 transition-colors hover:bg-amber-500/10 sm:min-h-0 sm:min-w-0 sm:p-1.5"
							title={isResize ? 'Re-resize' : 'Retry with current settings'}
						>
							<svg
								className="h-4 w-4"
								fill="none"
								viewBox="0 0 24 24"
								stroke="currentColor"
								strokeWidth={2}
							>
								<path
									strokeLinecap="round"
									strokeLinejoin="round"
									d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
								/>
							</svg>
						</button>
						<button
							type="button"
							aria-label={`Download ${item.file.name}`}
							onClick={() => props.onDownload(item.id)}
							className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 text-green-400 transition-colors hover:bg-green-500/10 sm:min-h-0 sm:min-w-0 sm:p-1.5"
							title="Download"
						>
							<svg
								className="h-4 w-4"
								fill="none"
								viewBox="0 0 24 24"
								stroke="currentColor"
								strokeWidth={2}
							>
								<path
									strokeLinecap="round"
									strokeLinejoin="round"
									d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3"
								/>
							</svg>
						</button>
						{props.onShare && (
							<button
								type="button"
								aria-label={`Share ${item.file.name}`}
								onClick={() => props.onShare!(item.id)}
								className="hover:bg-accent/10 text-accent-text inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors sm:min-h-0 sm:min-w-0 sm:p-1.5"
								title={props.canShare ? 'Share' : 'Share (mobile HTTPS)'}
							>
								<svg
									className="h-4 w-4"
									fill="none"
									viewBox="0 0 24 24"
									stroke="currentColor"
									strokeWidth={2}
								>
									<path
										strokeLinecap="round"
										strokeLinejoin="round"
										d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z"
									/>
								</svg>
							</button>
						)}
					</>
				)}

				{item.status === 'error' && (
					<button
						type="button"
						aria-label={`Retry ${item.file.name}`}
						onClick={() => props.onRetry(item.id)}
						className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 text-amber-400 transition-colors hover:bg-amber-500/10 sm:min-h-0 sm:min-w-0 sm:p-1.5"
						title="Retry"
					>
						<svg
							className="h-4 w-4"
							fill="none"
							viewBox="0 0 24 24"
							stroke="currentColor"
							strokeWidth={2}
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
					onClick={() => props.onRemove(item.id)}
					className="text-muted inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 opacity-100 transition-colors hover:bg-red-500/10 hover:text-red-400 focus-visible:opacity-100 sm:min-h-0 sm:min-w-0 sm:p-1.5 sm:opacity-0 sm:group-hover:opacity-100"
					title="Remove"
				>
					<svg
						className="h-4 w-4"
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
						strokeWidth={2}
					>
						<path
							strokeLinecap="round"
							strokeLinejoin="round"
							d="M6 18L18 6M6 6l12 12"
						/>
					</svg>
				</button>
			</div>
		</motion.div>
	);
});
