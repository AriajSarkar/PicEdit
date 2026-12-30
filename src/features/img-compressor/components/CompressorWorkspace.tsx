'use client';

import { useCallback, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { CompressorHeader } from '@/features/img-compressor/components/CompressorHeader';
import { FileUploader } from '@/components/FileUploader';
import { CompressionCompareModal } from '@/features/img-compressor/components/CompressionCompareModal';
import { CompressionControls } from '@/features/img-compressor/components/CompressionControls';
import { CompressionResults } from '@/features/img-compressor/components/CompressionResults';
import { CompressorEditingBanner } from '@/features/img-compressor/components/CompressorEditingBanner';
import {
	CompressorDesktopActionBar,
	CompressorMobileStickyBar,
} from '@/features/img-compressor/components/CompressorActionBars';
import { SummaryStatsBar } from '@/components/StatsBar';
import { FeedbackBanner, StepGuide, ToolPageHero } from '@/components';
import { useCompression } from '@/features/img-compressor/hooks/useCompression';
import {
	COMPRESSOR_FORMAT_LABELS,
	diffCompressorConfig,
	formatCompressorSummary,
	hasCompressorOverride,
	resolveItemCompressorConfig,
} from '@/features/img-compressor/lib/compressorMeta';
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

const SLIDERS_ICON_PATH =
	'M10.5 6h9.75M10.5 6a1.5 1.5 0 11-3 0m3 0a1.5 1.5 0 10-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-9.75 0h9.75';

function SlidersIcon({ className }: { className: string }) {
	return (
		<svg
			className={className}
			fill="none"
			viewBox="0 0 24 24"
			stroke="currentColor"
			strokeWidth={2}
			aria-hidden="true"
			focusable={false}
		>
			<path strokeLinecap="round" strokeLinejoin="round" d={SLIDERS_ICON_PATH} />
		</svg>
	);
}

export function CompressorWorkspace() {
	const {
		items,
		config,
		setConfig,
		resetConfig,
		selectedItemId,
		setSelectedItemId,
		setItemOverride,
		resetItemOverride,
		clearAllOverrides,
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
	const [compareItemId, setCompareItemId] = useState<string | null>(null);

	const selectedItem = useMemo(
		() => (selectedItemId ? (items.find((i) => i.id === selectedItemId) ?? null) : null),
		[items, selectedItemId],
	);
	const selectedEffectiveConfig = useMemo(
		() => (selectedItem ? resolveItemCompressorConfig(config, selectedItem.override) : config),
		[selectedItem, config],
	);
	const isSelectedCustom = useMemo(
		() => (selectedItem ? hasCompressorOverride(config, selectedItem.override) : false),
		[selectedItem, config],
	);
	const compareItem = useMemo(
		() =>
			compareItemId
				? (items.find((i) => i.id === compareItemId && i.status === 'done' && i.result) ??
					null)
				: null,
		[items, compareItemId],
	);

	const handleSelectItem = useCallback(
		(id: string) => {
			const nextId = selectedItemId === id ? null : id;
			setSelectedItemId(nextId);
			if (nextId && window.matchMedia('(max-width: 1023px)').matches) {
				setMobileSettingsOpen(true);
			}
		},
		[selectedItemId, setSelectedItemId],
	);

	const handleUseGlobal = useCallback(() => setSelectedItemId(null), [setSelectedItemId]);

	const handleResetSelected = useCallback(() => {
		if (selectedItem) resetItemOverride(selectedItem.id);
	}, [selectedItem, resetItemOverride]);

	const handleSelectedConfigChange = useCallback(
		(next: CompressorConfig) => {
			if (!selectedItem) return;
			const patch = diffCompressorConfig(selectedEffectiveConfig, next);
			if (Object.keys(patch).length > 0) {
				setItemOverride(selectedItem.id, patch);
			}
		},
		[selectedItem, selectedEffectiveConfig, setItemOverride],
	);

	const handleCloseCompare = useCallback(() => setCompareItemId(null), []);

	const hasItems = items.length > 0;
	const formatLabel = COMPRESSOR_FORMAT_LABELS[config.format];
	const settingsSummary = useMemo(
		() => formatCompressorSummary(selectedEffectiveConfig),
		[selectedEffectiveConfig],
	);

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

	const summaryColumns = useMemo(
		() => [
			{ label: 'Original', value: stats.formattedOriginal },
			{ label: 'Compressed', value: stats.formattedCompressed },
			{
				label: stats.increased ? 'Increased' : 'Saved',
				value: `${stats.increased ? '+' : ''}${stats.formattedSaved}`,
				color: stats.increased ? 'text-warning' : 'text-success',
				suffix:
					stats.savedPercent !== 0
						? `(${stats.increased ? '+' : ''}${Math.abs(stats.savedPercent).toFixed(1)}%)`
						: undefined,
				suffixColor: stats.increased ? 'text-warning/80' : 'text-success/80',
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
				<ToolPageHero
					title="Image Compressor"
					subtitle="Compress images locally using native Rust WASM PNG encoding, perceptual optimization, and metadata stripping — zero uploads."
					metaLine="Rust WASM · Native PNG v2 · 5-Scale MS-SSIM · Zero Upload"
				/>

				{!hasItems && <StepGuide steps={STEPS} className="mb-8" />}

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
							<CompressorDesktopActionBar
								formatLabel={formatLabel}
								isProcessing={isProcessing}
								processingCount={processingIds.length}
								pendingCount={pendingCount}
								doneCount={doneCount}
								retryableCount={retryableCount}
								canShare={canShare}
								onCompressAll={compressAll}
								onCancelAll={cancelAll}
								onRetryAll={retryAll}
								onDownloadAll={downloadAll}
								onShareAll={shareAll}
								onClearAll={clearAll}
							/>

							<FeedbackBanner
								feedback={shareFeedback}
								onDismiss={clearShareFeedback}
							/>

							<CompressionResults
								items={items}
								globalConfig={config}
								selectedItemId={selectedItem?.id ?? null}
								onSelectItem={handleSelectItem}
								onClearOverrides={clearAllOverrides}
								onCompare={setCompareItemId}
								onRemove={removeItem}
								onDownload={downloadOne}
								onShare={shareOne}
								canShare={canShare}
								onCompress={compressOne}
								onRetry={retryOne}
								onCancel={cancelOne}
								getEstimate={getEstimate}
							/>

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
											<span className="text-success font-mono font-medium">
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
								<button
									type="button"
									aria-label="Toggle compression settings"
									onClick={() => setMobileSettingsOpen((prev) => !prev)}
									aria-expanded={mobileSettingsOpen}
									aria-controls="compression-settings-panel"
									className="flex min-h-11 w-full items-center justify-between gap-2 text-left lg:hidden"
								>
									<div className="flex min-w-0 items-center gap-2">
										<SlidersIcon className="text-accent-text h-4 w-4 shrink-0" />
										<div className="min-w-0">
											<div className="flex items-center gap-2">
												<span className="text-foreground truncate text-sm font-medium">
													{selectedItem
														? selectedItem.file.name
														: 'Settings'}
												</span>
												<span className="text-accent-text bg-accent-soft shrink-0 truncate rounded px-1.5 py-0.5 font-mono text-[11px]">
													{settingsSummary}
												</span>
											</div>
											{selectedItem ? (
												<span className="text-muted mt-0.5 inline-flex items-center gap-1 text-[11px]">
													{isSelectedCustom ? 'Custom' : 'Global'}
												</span>
											) : (
												isHydrated && (
													<span className="text-muted mt-0.5 inline-flex items-center gap-1 text-[11px]">
														Saved locally
													</span>
												)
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

								<div className="mb-4 hidden items-center justify-between gap-2 lg:flex">
									<h2 className="text-foreground flex items-center gap-2 text-sm font-medium">
										<SlidersIcon className="text-accent-text h-4 w-4" />
										{selectedItem ? 'File Settings' : 'Compression Settings'}
									</h2>
									{selectedItem ? (
										<span className="text-muted text-[11px]">Per-file</span>
									) : (
										isHydrated && (
											<span className="text-muted text-[11px]">
												Saved locally
											</span>
										)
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
									{selectedItem && (
										<CompressorEditingBanner
											filename={selectedItem.file.name}
											isCustom={isSelectedCustom}
											onUseGlobal={handleUseGlobal}
											onResetToGlobal={handleResetSelected}
										/>
									)}
									<CompressionControls
										key={selectedItem?.id ?? 'global'}
										config={selectedEffectiveConfig}
										onChange={
											selectedItem ? handleSelectedConfigChange : setConfig
										}
										{...(selectedItem ? {} : { onReset: resetConfig })}
										disabled={
											isProcessing || selectedItem?.status === 'processing'
										}
									/>
								</div>
							</div>
						</motion.div>
					</div>
				)}
			</main>

			{hasItems && (
				<CompressorMobileStickyBar
					formatLabel={formatLabel}
					isProcessing={isProcessing}
					processingCount={processingIds.length}
					pendingCount={pendingCount}
					doneCount={doneCount}
					retryableCount={retryableCount}
					canShare={canShare}
					onCompressAll={compressAll}
					onCancelAll={cancelAll}
					onRetryAll={retryAll}
					onDownloadAll={downloadAll}
					onShareAll={shareAll}
				/>
			)}

			<CompressionCompareModal item={compareItem} onClose={handleCloseCompare} />
		</div>
	);
}
