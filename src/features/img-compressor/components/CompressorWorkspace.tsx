'use client';

import { useMemo } from 'react';
import { motion } from 'motion/react';
import { CompressorHeader } from '@/features/img-compressor/components/CompressorHeader';
import { FileUploader } from '@/components/FileUploader';
import { CompressionControls } from '@/features/img-compressor/components/CompressionControls';
import { CompressionResults } from '@/features/img-compressor/components/CompressionResults';
import { SummaryStatsBar } from '@/components/StatsBar';
import { RetryButton } from '@/components/RetryButton';
import { CancelButton } from '@/components/CancelButton';
import { useCompression } from '@/features/img-compressor/hooks/useCompression';

export function CompressorWorkspace() {
	const {
		items,
		config,
		setConfig,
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
		isProcessing,
		processingIds,
		stats,
		getEstimate,
		estimatedStats,
	} = useCompression();

	const hasItems = items.length > 0;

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

			<main className="mx-auto max-w-6xl px-4 py-8">
				{/* Hero */}
				<motion.div
					initial={{ opacity: 0, y: 20 }}
					animate={{ opacity: 1, y: 0 }}
					className="mb-8 text-center"
				>
					<div className="border-accent/20 bg-accent/5 mb-4 inline-flex items-center gap-2 rounded-full border px-3 py-1">
						<div className="bg-accent badge-dot h-1.5 w-1.5 animate-pulse rounded-full [animation-iteration-count:3]" />
						<span className="text-accent text-xs font-medium tracking-wide">
							Rust WASM · Perceptual Optimization · Batch Processing
						</span>
					</div>
					<h1 className="mb-2 text-3xl font-bold sm:text-4xl">
						<span className="text-gradient">Image Compressor</span>
					</h1>
					<p className="text-muted mx-auto max-w-md text-sm">
						Compress images up to 90% smaller using production-grade algorithms.
						Everything runs locally — your images never leave your device.
					</p>
				</motion.div>

				{/* 3-Tap Steps */}
				{!hasItems && (
					<motion.div
						initial={{ opacity: 0 }}
						animate={{ opacity: 1 }}
						transition={{ delay: 0.2 }}
						className="mb-8 flex items-center justify-center gap-4"
					>
						{[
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
								label: 'Download',
								icon: 'M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3',
							},
						].map((s, i) => (
							<div key={s.step} className="flex items-center gap-4">
								<div className="flex flex-col items-center gap-1.5">
									<div className="bg-accent/10 flex h-10 w-10 items-center justify-center rounded-xl">
										<svg
											className="text-accent h-5 w-5"
											fill="none"
											viewBox="0 0 24 24"
											stroke="currentColor"
											strokeWidth={1.5}
											aria-hidden="true"
											focusable={false}
										>
											<path
												strokeLinecap="round"
												strokeLinejoin="round"
												d={s.icon}
											/>
										</svg>
									</div>
									<span className="text-muted text-xs">{s.label}</span>
								</div>
								{i < 2 && (
									<div className="from-accent/30 -mt-5 h-px w-8 bg-linear-to-r to-transparent" />
								)}
							</div>
						))}
					</motion.div>
				)}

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
							<div className="flex flex-wrap items-center justify-between gap-2">
								<div className="flex items-center gap-2">
									{pendingCount > 0 && (
										<button
											onClick={compressAll}
											disabled={isProcessing}
											className="btn-primary px-4 py-2 text-sm"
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
												`Compress All (${pendingCount})`
											)}
										</button>
									)}
									{isProcessing && (
										<CancelButton
											onClick={cancelAll}
											variant="all"
											count={processingIds.length}
											size="md"
										/>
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
										<button
											onClick={downloadAll}
											className="btn-secondary px-4 py-2 text-sm"
										>
											Download All ({doneCount})
										</button>
									)}
								</div>
								<button
									onClick={clearAll}
									disabled={isProcessing}
									className="text-muted text-sm transition-colors hover:text-red-400 disabled:opacity-50"
								>
									Clear All
								</button>
							</div>

							<CompressionResults
								items={items}
								onRemove={removeItem}
								onDownload={downloadOne}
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
									<div className="flex items-center gap-3 text-xs">
										<span className="text-accent font-medium">~Estimated</span>
										<span className="text-muted">
											{estimatedStats.formattedEstimated} output
										</span>
										{estimatedStats.estimatedSavedPercent > 0 && (
											<span className="font-medium text-green-400">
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

						{/* Settings panel */}
						<motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
							<div className="glass-panel p-5 lg:sticky lg:top-20">
								<h2 className="text-foreground mb-4 flex items-center gap-2 text-sm font-medium">
									<svg
										className="text-accent h-4 w-4"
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
								<CompressionControls
									config={config}
									onChange={setConfig}
									disabled={isProcessing}
								/>
							</div>
						</motion.div>
					</div>
				)}
			</main>
		</div>
	);
}
