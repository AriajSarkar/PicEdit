'use client';

import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { CompressorHeader } from '@/features/img-compressor/components/CompressorHeader';
import { FileUploader } from '@/components/FileUploader';
import { CompressionControls } from '@/features/img-compressor/components/CompressionControls';
import { CompressionResults } from '@/features/img-compressor/components/CompressionResults';
import { SummaryStatsBar } from '@/components/StatsBar';
import { RetryButton } from '@/components/RetryButton';
import { CancelButton } from '@/components/CancelButton';
import { ShareButton } from '@/components/ShareButton';
import { FeedbackBanner, StepGuide, ToolPageHero } from '@/components';
import { useCompression } from '@/features/img-compressor/hooks/useCompression';
import type { CompressorConfig } from '@/features/img-compressor/types';

const STEPS = [
	{
		step: '1',
		label: 'Upload',
		icon: 'M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5',
	},
	{
		step: '2',
		label: 'Adjust',
		icon: 'M10.5 6h9.75M10.5 6a1.5 1.5 0 11-3 0m3 0a1.5 1.5 0 10-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-9.75 0h9.75',
	},
	{
		step: '3',
		label: 'Share / Save',
		icon: 'M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3',
	},
] as const;

const FORMAT_LABELS: Record<CompressorConfig['format'], string> = {
	jpeg: 'JPEG',
	png: 'PNG',
	webp: 'WebP',
};

function formatSettingsSummary(config: CompressorConfig): string {
	const parts = [FORMAT_LABELS[config.format]];
	if (config.format === 'png') {
		parts.push(config.maxColors > 0 ? `${config.maxColors} colors` : 'Lossless');
	} else {
		parts.push(`${Math.round(config.quality * 100)}%`);
	}
	if (config.maxDimension > 0) {
		parts.push(`${config.maxDimension}px`);
	}
	return parts.join(' · ');
}

export function CompressorWorkspace() {
	const {
		items,
		config,
		setConfig,
		resetConfig,
		isHydrated,
		addFiles,
		removeItem,
		clearAll,
		compressAll,
		compressOne,
		retryOne,
		retryAll,
		cancelOne,
		cancelAll,
		downloadOne,
		downloadAll,
		canShare,
		shareOne,
		shareAll,
		shareFeedback,
		clearShareFeedback,
		isProcessing,
		processingIds,
		stats,
		getEstimate,
		estimatedStats,
	} = useCompression();

	const [mobileSettingsOpen, setMobileSettingsOpen] = useState(false);

	const hasItems = items.length > 0;
	const formatLabel = FORMAT_LABELS[config.format];
	const settingsSummary = useMemo(() => formatSettingsSummary(config), [config]);

	// Single-pass memoized counts — avoids 3 separate .filter() on every render
	const { doneCount, pendingCount, retryableCount } = useMemo(() => {
		let done = 0,
			pending = 0,
			retryable = 0;
		for (const i of items) {
			if (i.status === 'done') {
				done++;
				retryable++;
			}
			if (i.status === 'pending') pending++;
			if (i.status === 'error') {
				pending++;
				retryable++;
			}
		}
		return { doneCount: done, pendingCount: pending, retryableCount: retryable };
	}, [items]);

	// Memoize columns array to prevent SummaryStatsBar memo bypass
	const summaryColumns = useMemo(
		() => [
			{ label: 'Original', value: stats.formattedOriginal },
			{ label: 'Compressed', value: stats.formattedCompressed },
			{
				label: stats.increased ? 'Increased' : 'Saved',
				value: `${stats.increased ? '+' : ''}${stats.formattedSaved}`,
				color: stats.increased ? 'text-amber-400' : 'text-green-400',
				suffix:
					stats.savedPercent !== 0
						? `(${stats.increased ? '+' : ''}${Math.abs(stats.savedPercent).toFixed(1)}%)`
						: undefined,
				suffixColor: stats.increased ? 'text-amber-400/70' : 'text-green-400/70',
			},
		],
		[stats],
	);

	const summaryProgress = useMemo(
		() => ({ done: doneCount, total: items.length }),
		[doneCount, items.length],
	);

	return (
		<div className="bg-background text-foreground min-h-screen">
			<CompressorHeader />

			<main className="mx-auto max-w-6xl px-3 py-6 pb-24 sm:px-4 sm:py-8 lg:pb-8">
				{/* Hero */}
				<ToolPageHero
					title="Image Compressor"
					subtitle="Compress images up to 90% smaller using production-grade algorithms. Everything runs locally — your images never leave your device."
					metaLine="Rust WASM · Perceptual Optimization · Batch Processing"
				/>

				{/* 3-Tap Steps */}
				{!hasItems && <StepGuide steps={STEPS} className="mb-8" />}

				{/* Main Layout */}
				<FileUploader
					onFilesSelect={addFiles}
					disabled={isProcessing}
					multiple
					title="Drop images here or click to browse"
					subtitle="Supports JPEG, PNG, WebP — batch upload supported"
					formats={['JPEG', 'PNG', 'WebP']}
				/>

				{hasItems && (
					<div className="mt-5 flex flex-col gap-4 lg:grid lg:grid-cols-[1fr_320px] lg:gap-6">
						{/* Results & Stats */}
						<div className="min-w-0 space-y-4 lg:space-y-5">
							{/* Action bar */}
							<div className="flex items-start justify-between gap-2">
								<div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
									{pendingCount > 0 && (
										<button
											type="button"
											onClick={compressAll}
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
												onClick={cancelAll}
												variant="all"
												count={processingIds.length}
												size="md"
											/>
										</span>
									)}
									{!isProcessing && retryableCount > 0 && (
										<RetryButton
											onClick={retryAll}
											variant="all"
											count={retryableCount}
											size="md"
										/>
									)}
									{doneCount > 0 && (
										<>
											<button
												type="button"
												onClick={downloadAll}
												className={`${canShare || pendingCount > 0 ? 'btn-secondary' : 'btn-primary'} hidden min-h-11 px-4 py-2 text-sm sm:min-h-0 lg:inline-flex`}
											>
												Download All ({doneCount})
											</button>
											<span className="hidden lg:inline-flex">
												<ShareButton
													onClick={shareAll}
													label={
														doneCount === 1
															? 'Share'
															: `Share All (${doneCount})`
													}
													variant={
														canShare && pendingCount === 0
															? 'primary'
															: 'secondary'
													}
													size="md"
												/>
											</span>
										</>
									)}
								</div>
								<button
									type="button"
									onClick={clearAll}
									disabled={isProcessing}
									className="text-muted min-h-11 shrink-0 px-2 py-2 text-sm transition-colors hover:text-red-400 disabled:opacity-50 sm:min-h-0"
								>
									Clear All
								</button>
							</div>

							<FeedbackBanner
								feedback={shareFeedback}
								onDismiss={clearShareFeedback}
							/>

							<CompressionResults
								items={items}
								onRemove={removeItem}
								onDownload={downloadOne}
								onShare={shareOne}
								canShare={canShare}
								onCompress={compressOne}
								onRetry={retryOne}
								onCancel={cancelOne}
								getEstimate={getEstimate}
							/>

							{/* Estimated savings (shown when there are pending items) */}
							{pendingCount > 0 && (
								<motion.div
									initial={{ opacity: 0, y: 5 }}
									animate={{ opacity: 1, y: 0 }}
									className="bg-accent/5 border-accent/15 flex flex-col items-start justify-between gap-1 rounded-xl border px-4 py-2.5 sm:flex-row sm:items-center sm:gap-3"
								>
									<div className="flex flex-wrap items-center gap-3 text-xs">
										<span className="text-accent-text font-medium">
											~Estimated
										</span>
										<span className="text-muted font-mono">
											{estimatedStats.formattedEstimated} output
										</span>
										{estimatedStats.estimatedSavedPercent > 0 && (
											<span className="font-mono font-medium text-green-400">
												~{estimatedStats.estimatedSavedPercent.toFixed(0)}%
												savings
											</span>
										)}
									</div>
									<span className="text-muted text-xs">
										Based on current settings
									</span>
								</motion.div>
							)}

							<SummaryStatsBar
								title="Compression Summary"
								countLabel={`${doneCount}/${items.length} processed`}
								columns={summaryColumns}
								progress={summaryProgress}
							/>
						</div>

						{/* Settings panel — collapsible above results on mobile, sticky sidebar on lg+ */}
						<motion.div
							initial={{ opacity: 0, y: 10 }}
							animate={{ opacity: 1, y: 0 }}
							className="order-first min-w-0 lg:order-last"
						>
							<div className="glass-panel p-4 sm:p-5 lg:sticky lg:top-20">
								{/* Mobile collapsible header */}
								<button
									type="button"
									aria-label="Toggle compression settings"
									onClick={() => setMobileSettingsOpen((prev) => !prev)}
									aria-expanded={mobileSettingsOpen}
									aria-controls="compression-settings-panel"
									className="flex min-h-11 w-full items-center justify-between gap-2 text-left lg:hidden"
								>
									<div className="flex min-w-0 items-center gap-2">
										<svg
											className="text-accent-text h-4 w-4 shrink-0"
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
												d="M10.5 6h9.75M10.5 6a1.5 1.5 0 11-3 0m3 0a1.5 1.5 0 10-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-9.75 0h9.75"
											/>
										</svg>
										<div className="min-w-0">
											<div className="flex items-center gap-2">
												<span className="text-foreground text-sm font-medium">
													Settings
												</span>
												<span className="text-accent-text bg-accent-soft truncate rounded px-1.5 py-0.5 font-mono text-[11px]">
													{settingsSummary}
												</span>
											</div>
											{isHydrated && (
												<span className="text-muted mt-0.5 inline-flex items-center gap-1 text-[11px]">
													<svg
														className="h-3 w-3 shrink-0"
														fill="none"
														viewBox="0 0 24 24"
														stroke="currentColor"
														strokeWidth={2}
														aria-hidden="true"
													>
														<path
															strokeLinecap="round"
															strokeLinejoin="round"
															d="M5 13l4 4L19 7"
														/>
													</svg>
													Saved locally
												</span>
											)}
										</div>
									</div>
									<svg
										className={`text-muted h-4 w-4 shrink-0 transition-transform ${
											mobileSettingsOpen ? 'rotate-180' : ''
										}`}
										fill="none"
										viewBox="0 0 24 24"
										stroke="currentColor"
										strokeWidth={2}
										aria-hidden="true"
									>
										<path
											strokeLinecap="round"
											strokeLinejoin="round"
											d="M19 9l-7 7-7-7"
										/>
									</svg>
								</button>

								{/* Desktop header */}
								<div className="mb-4 hidden items-center justify-between gap-2 lg:flex">
									<h2 className="text-foreground flex items-center gap-2 text-sm font-medium">
										<svg
											className="text-accent-text h-4 w-4"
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
												d="M10.5 6h9.75M10.5 6a1.5 1.5 0 11-3 0m3 0a1.5 1.5 0 10-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-9.75 0h9.75"
											/>
										</svg>
										Compression Settings
									</h2>
									{isHydrated && (
										<span className="text-muted inline-flex items-center gap-1 text-[11px]">
											<svg
												className="h-3 w-3 shrink-0"
												fill="none"
												viewBox="0 0 24 24"
												stroke="currentColor"
												strokeWidth={2}
												aria-hidden="true"
											>
												<path
													strokeLinecap="round"
													strokeLinejoin="round"
													d="M5 13l4 4L19 7"
												/>
											</svg>
											Saved locally
										</span>
									)}
								</div>

								<div
									id="compression-settings-panel"
									className={`${
										mobileSettingsOpen
											? 'border-border mt-4 block border-t pt-4'
											: 'hidden'
									} lg:mt-0 lg:block lg:border-t-0 lg:pt-0`}
								>
									<CompressionControls
										config={config}
										onChange={setConfig}
										onReset={resetConfig}
										disabled={isProcessing}
									/>
								</div>
							</div>
						</motion.div>
					</div>
				)}
			</main>

			{/* Sticky mobile bottom thumb-zone bar */}
			{hasItems && (
				<div className="glass fixed inset-x-0 bottom-0 z-30 border-t border-white/8 px-3 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] lg:hidden">
					<div className="mx-auto flex max-w-lg items-center gap-2">
						{isProcessing ? (
							<CancelButton
								onClick={cancelAll}
								variant="all"
								count={processingIds.length}
								size="md"
							/>
						) : pendingCount > 0 ? (
							<button
								type="button"
								onClick={compressAll}
								disabled={isProcessing}
								className="btn-primary min-h-11 flex-1 rounded-xl px-4 py-2.5 text-sm font-medium"
							>
								Compress to {formatLabel} ({pendingCount})
							</button>
						) : doneCount > 0 ? (
							<>
								<div className="flex-1">
									<ShareButton
										onClick={shareAll}
										label={doneCount === 1 ? 'Share' : `Share (${doneCount})`}
										variant={canShare ? 'primary' : 'secondary'}
										fullWidth
										size="md"
									/>
								</div>
								<button
									type="button"
									onClick={downloadAll}
									className={`${canShare ? 'btn-secondary' : 'btn-primary'} min-h-11 flex-1 rounded-xl px-4 py-2.5 text-sm font-medium`}
								>
									{doneCount === 1 ? 'Download' : `Download (${doneCount})`}
								</button>
							</>
						) : (
							retryableCount > 0 && (
								<RetryButton
									onClick={retryAll}
									variant="all"
									count={retryableCount}
									size="md"
								/>
							)
						)}
					</div>
				</div>
			)}
		</div>
	);
}
