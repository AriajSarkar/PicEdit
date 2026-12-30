'use client';

import { memo } from 'react';
import { motion } from 'motion/react';
import type { ConversionItem } from '@/features/img-converter/hooks/useConversion';
import { FORMAT_INFO, type ConverterConfig } from '@/features/img-converter/types';
import { FormatOverrideChip } from '@/features/img-converter/components/FormatOverrideChip';
import { hasConverterOverride } from '@/features/img-converter/lib/converterActionUtils';
import { formatBytes } from '@/lib/imageUtils';

interface ConversionItemRowProps {
	item: ConversionItem;
	globalConfig: ConverterConfig;
	isSelected: boolean;
	onSelect: (id: string) => void;
	onRemove: (id: string) => void;
	onDownload: (id: string) => void;
	onConvert: (id: string) => void;
	onRetry: (id: string) => void;
	onCancel: (id: string) => void;
	onShare?: ((id: string) => void) | undefined;
	canShare?: boolean | undefined;
}

const EMPTY_PIXEL =
	'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==';

function toOutputFormat(
	raw: string | undefined,
	fallback: ConverterConfig['outputFormat'],
): ConverterConfig['outputFormat'] {
	if (raw && raw in FORMAT_INFO) return raw as ConverterConfig['outputFormat'];
	return fallback;
}

export const ConversionItemRow = memo(function ConversionItemRow({
	item,
	globalConfig,
	isSelected,
	onSelect,
	onRemove,
	onDownload,
	onConvert,
	onRetry,
	onCancel,
	onShare,
	canShare,
}: ConversionItemRowProps) {
	const convertPreviewUrl =
		item.result?.dataUrl && !item.result.dataUrl.startsWith('data:application/pdf')
			? item.result.dataUrl
			: undefined;

	const thumbnailSrc = convertPreviewUrl || item.thumbnail || item.preview || EMPTY_PIXEL;

	const targetFormat = item.override?.outputFormat ?? globalConfig.outputFormat;
	const displayFormat =
		item.status === 'done' && item.result
			? toOutputFormat(item.result.outputFormat, targetFormat)
			: targetFormat;
	const isOverridden = hasConverterOverride(item.override, globalConfig);

	const handleRowKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
		if (e.target !== e.currentTarget) return;
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			onSelect(item.id);
		}
	};

	return (
		<motion.div
			initial={{ opacity: 0, x: -16 }}
			animate={{ opacity: 1, x: 0 }}
			exit={{ opacity: 0, x: 16 }}
			transition={{ duration: 0.18 }}
			role="button"
			tabIndex={0}
			aria-pressed={isSelected}
			aria-label={`Select ${item.file.name} to edit settings${isOverridden ? ' (custom settings)' : ''}`}
			onClick={() => onSelect(item.id)}
			onKeyDown={handleRowKeyDown}
			className={`bg-elevated group focus-visible:ring-accent/60 flex cursor-pointer flex-col gap-2.5 rounded-xl border p-3 transition-colors outline-none focus-visible:ring-2 sm:flex-row sm:items-center sm:gap-3 ${
				isSelected
					? 'border-accent ring-accent/40 ring-1'
					: 'border-border hover:border-border-light'
			}`}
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
								<div
									className="bg-accent h-full rounded-full transition-[width] duration-200"
									style={{ width: `${item.progress}%` }}
								/>
							</div>
						</div>
					)}

					{item.status === 'done' && item.result && (
						<div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
							<span className="text-muted inline-flex items-center rounded bg-white/5 px-1.5 py-0.5 font-mono text-[10px] uppercase">
								{item.result.originalFormat}
							</span>
							<FormatOverrideChip
								displayFormat={displayFormat}
								isOverridden={isOverridden}
							/>
							<span className="text-muted text-xs tabular-nums">
								{formatBytes(item.result.originalSize)}
							</span>
							<span className="text-muted text-xs" aria-hidden="true">
								→
							</span>
							<span
								className={`text-xs font-medium tabular-nums ${
									item.result.compressionRatio >= 0
										? 'text-green-400'
										: 'text-amber-400'
								}`}
							>
								{formatBytes(item.result.convertedSize)}
							</span>
						</div>
					)}

					{item.status === 'error' && (
						<div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
							<p className="text-xs wrap-break-word text-red-400">{item.error}</p>
							<FormatOverrideChip
								displayFormat={displayFormat}
								isOverridden={isOverridden}
							/>
						</div>
					)}

					{item.status === 'pending' && (
						<div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
							<span className="text-muted tabular-nums">
								{formatBytes(item.file.size)}
							</span>
							<FormatOverrideChip
								displayFormat={displayFormat}
								isOverridden={isOverridden}
							/>
							{item.isStale && (
								<span className="text-accent-text text-[11px]">
									Settings changed — ready
								</span>
							)}
						</div>
					)}
				</div>
			</div>

			<div className="flex shrink-0 items-center justify-end gap-1.5 border-t border-white/5 pt-2 sm:gap-1 sm:border-t-0 sm:pt-0">
				{item.status === 'pending' && (
					<button
						type="button"
						aria-label={`Convert ${item.file.name}`}
						onClick={(e) => {
							e.stopPropagation();
							onConvert(item.id);
						}}
						className="hover:bg-accent/10 text-accent-text inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors sm:min-h-0 sm:min-w-0 sm:p-1.5"
						title="Convert"
					>
						<svg
							className="h-4 w-4"
							fill="none"
							viewBox="0 0 24 24"
							stroke="currentColor"
							strokeWidth={2}
							aria-hidden="true"
						>
							<path
								strokeLinecap="round"
								strokeLinejoin="round"
								d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4"
							/>
						</svg>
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
						className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 text-red-400 transition-colors hover:bg-red-500/10 sm:min-h-0 sm:min-w-0 sm:p-1.5"
						title="Cancel"
					>
						<svg
							className="h-4 w-4"
							fill="none"
							viewBox="0 0 24 24"
							stroke="currentColor"
							strokeWidth={2}
							aria-hidden="true"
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
							aria-label={`Retry ${item.file.name}`}
							onClick={(e) => {
								e.stopPropagation();
								onRetry(item.id);
							}}
							className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 text-amber-400 transition-colors hover:bg-amber-500/10 sm:min-h-0 sm:min-w-0 sm:p-1.5"
							title="Re-convert with current settings"
						>
							<svg
								className="h-4 w-4"
								fill="none"
								viewBox="0 0 24 24"
								stroke="currentColor"
								strokeWidth={2}
								aria-hidden="true"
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
							onClick={(e) => {
								e.stopPropagation();
								onDownload(item.id);
							}}
							className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 text-green-400 transition-colors hover:bg-green-500/10 sm:min-h-0 sm:min-w-0 sm:p-1.5"
							title="Download"
						>
							<svg
								className="h-4 w-4"
								fill="none"
								viewBox="0 0 24 24"
								stroke="currentColor"
								strokeWidth={2}
								aria-hidden="true"
							>
								<path
									strokeLinecap="round"
									strokeLinejoin="round"
									d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3"
								/>
							</svg>
						</button>
						{onShare && (
							<button
								type="button"
								aria-label={`Share ${item.file.name}`}
								onClick={(e) => {
									e.stopPropagation();
									onShare(item.id);
								}}
								className="hover:bg-accent/10 text-accent-text inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 transition-colors sm:min-h-0 sm:min-w-0 sm:p-1.5"
								title={canShare ? 'Share' : 'Share (mobile HTTPS)'}
							>
								<svg
									className="h-4 w-4"
									fill="none"
									viewBox="0 0 24 24"
									stroke="currentColor"
									strokeWidth={2}
									aria-hidden="true"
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
						onClick={(e) => {
							e.stopPropagation();
							onRetry(item.id);
						}}
						className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 text-amber-400 transition-colors hover:bg-amber-500/10 sm:min-h-0 sm:min-w-0 sm:p-1.5"
						title="Retry"
					>
						<svg
							className="h-4 w-4"
							fill="none"
							viewBox="0 0 24 24"
							stroke="currentColor"
							strokeWidth={2}
							aria-hidden="true"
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
					onClick={(e) => {
						e.stopPropagation();
						onRemove(item.id);
					}}
					className="text-muted inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg p-2 opacity-100 transition-colors hover:bg-red-500/10 hover:text-red-400 focus-visible:opacity-100 sm:min-h-0 sm:min-w-0 sm:p-1.5 sm:opacity-0 sm:group-hover:opacity-100"
					title="Remove"
				>
					<svg
						className="h-4 w-4"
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
				</button>
			</div>
		</motion.div>
	);
});
