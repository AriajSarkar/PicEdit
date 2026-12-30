'use client';

import dynamic from 'next/dynamic';
import { useState, useMemo, useEffect, useCallback } from 'react';
import {
	FeedbackBanner,
	FileUploader,
	StepGuide,
	SummaryStatsBar,
	ToolPageHero,
} from '@/components';
import {
	InlineActionBar,
	MobileStickyBar,
	PdfReadyFallbackBanner,
} from '@/features/img-converter/components/ConverterActionBars';
import { ConverterHeader } from '@/features/img-converter/components/ConverterHeader';
import { ConversionControls } from '@/features/img-converter/components/ConversionControls';
import { ConversionResults } from '@/features/img-converter/components/ConversionResults';
import { ConverterSettingsPanel } from '@/features/img-converter/components/ConverterSettingsPanel';
import { ExportSheet, type ExportSheetTab } from '@/features/img-converter/components/export-sheet';
import { TracerControls } from '@/features/img-converter/components/TracerControls';
import { TracerResults } from '@/features/img-converter/components/TracerResults';
import { useConversion } from '@/features/img-converter/hooks/useConversion';
import { useTracer } from '@/features/img-converter/hooks/useTracer';
import {
	CONVERTER_PAGE_MODE_STORAGE_KEY,
	FORMAT_INFO,
	type ConverterConfig,
} from '@/features/img-converter/types';
import {
	diffConverterConfig,
	formatBreakdownLabel,
	getQueueFormatBreakdown,
	hasConverterOverride,
	resolveItemConfig,
	resolvePrimaryAction,
} from '@/features/img-converter/lib/converterActionUtils';
import {
	CONVERT_FORMATS,
	CONVERT_STEPS,
	TRACE_FORMATS,
	TRACE_STEPS,
	countQueueItems,
	formatConverterSummary,
	formatDoneOutputSummary,
	formatTracerSummary,
} from '@/features/img-converter/lib/converterUiHelpers';
import { readPersistedValue, writePersistedValue } from '@/lib/storageUtils';

type PageMode = 'convert' | 'trace';

const DocScannerModal = dynamic(
	() => import('@/features/img-converter/components/scanner').then((mod) => mod.DocScannerModal),
	{ ssr: false },
);

export function ConverterWorkspace() {
	const [mode, setMode] = useState<PageMode>('convert');
	const [isSettingsOpen, setIsSettingsOpen] = useState(false);
	const [isExportSheetOpen, setIsExportSheetOpen] = useState(false);
	const [exportTab, setExportTab] = useState<ExportSheetTab>('pdf');
	const [isScannerOpen, setIsScannerOpen] = useState(false);
	const [scannerMounted, setScannerMounted] = useState(false);

	const conv = useConversion();
	const tracer = useTracer();
	const { setShortcutFormatOverride, setSelectedItemId, setItemOverride, resetItemOverride } =
		conv;

	const selectedItem = useMemo(
		() =>
			mode === 'convert' && conv.selectedItemId
				? (conv.items.find((i) => i.id === conv.selectedItemId) ?? null)
				: null,
		[mode, conv.items, conv.selectedItemId],
	);
	const selectedEffectiveConfig = useMemo(
		() => (selectedItem ? resolveItemConfig(selectedItem, conv.config) : conv.config),
		[selectedItem, conv.config],
	);
	const isSelectedCustom = useMemo(
		() => (selectedItem ? hasConverterOverride(selectedItem.override, conv.config) : false),
		[selectedItem, conv.config],
	);

	const handleSelectItem = useCallback(
		(id: string) => {
			const nextId = conv.selectedItemId === id ? null : id;
			setSelectedItemId(nextId);
			if (nextId && window.matchMedia('(max-width: 1023px)').matches) {
				setIsSettingsOpen(true);
			}
		},
		[conv.selectedItemId, setSelectedItemId],
	);

	const handleUseGlobal = useCallback(() => setSelectedItemId(null), [setSelectedItemId]);

	const handleResetSelected = useCallback(() => {
		if (selectedItem) resetItemOverride(selectedItem.id);
	}, [selectedItem, resetItemOverride]);

	const handleSelectedConfigChange = useCallback(
		(next: ConverterConfig) => {
			if (!selectedItem) return;
			const patch = diffConverterConfig(selectedEffectiveConfig, next);
			if (Object.keys(patch).length > 0) {
				setItemOverride(selectedItem.id, patch);
			}
		},
		[selectedItem, selectedEffectiveConfig, setItemOverride],
	);

	// Hydrate persisted mode; ?mode=pdf / ?mode=scan set session-only overrides
	useEffect(() => {
		const params = new URLSearchParams(window.location.search);
		const urlMode = params.get('mode');
		if (urlMode === 'pdf' || urlMode === 'scan') {
			// eslint-disable-next-line react-hooks/set-state-in-effect
			setMode('convert');
			writePersistedValue(CONVERTER_PAGE_MODE_STORAGE_KEY, 'convert');
			setShortcutFormatOverride('pdf');
			if (urlMode === 'scan') {
				setScannerMounted(true);
				setIsScannerOpen(true);
			}
			return;
		}
		const saved = readPersistedValue<string>(CONVERTER_PAGE_MODE_STORAGE_KEY, 'convert');
		if (saved === 'convert' || saved === 'trace') setMode(saved);
	}, [setShortcutFormatOverride]);

	const handleOpenScanner = useCallback((e: React.MouseEvent<HTMLButtonElement>) => {
		e.stopPropagation();
		setScannerMounted(true);
		setIsScannerOpen(true);
	}, []);

	const handleScanComplete = useCallback(
		(files: File[], openPdfAfter: boolean) => {
			if (files.length === 0) return;
			conv.addFiles(files);
			if (openPdfAfter) {
				setShortcutFormatOverride('pdf');
				setExportTab('pdf');
				setIsExportSheetOpen(true);
			}
		},
		[conv, setShortcutFormatOverride],
	);

	const handleModeChange = useCallback((nextMode: PageMode) => {
		setMode(nextMode);
		writePersistedValue(CONVERTER_PAGE_MODE_STORAGE_KEY, nextMode);
	}, []);

	const activeItems = mode === 'convert' ? conv.items : tracer.items;
	const activeIsProcessing = mode === 'convert' ? conv.isProcessing : tracer.isProcessing;
	const activeIsHydrated = mode === 'convert' ? conv.isHydrated : tracer.isHydrated;
	const activeCanShare = mode === 'convert' ? conv.canShare : tracer.canShare;
	const activeFeedback = mode === 'convert' ? conv.shareFeedback : tracer.shareFeedback;
	const clearActiveFeedback =
		mode === 'convert' ? conv.clearShareFeedback : tracer.clearShareFeedback;
	const hasItems = activeItems.length > 0;

	const convCounts = useMemo(() => countQueueItems(conv.items), [conv.items]);
	const tracerCounts = useMemo(() => countQueueItems(tracer.items), [tracer.items]);
	const counts = mode === 'convert' ? convCounts : tracerCounts;

	const pendingBreakdown = useMemo(
		() => getQueueFormatBreakdown(conv.items, conv.config, true),
		[conv.items, conv.config],
	);

	const doneSummary = useMemo(
		() =>
			mode === 'trace'
				? tracerCounts.doneCount > 0
					? `${tracerCounts.doneCount} SVG`
					: undefined
				: formatDoneOutputSummary(conv.items),
		[mode, conv.items, tracerCounts.doneCount],
	);

	const primaryAction = useMemo(
		() =>
			resolvePrimaryAction({
				mode,
				isHydrated: activeIsHydrated,
				isProcessing: activeIsProcessing,
				isBuildingPdf: mode === 'convert' && conv.isBuildingPdf,
				pdfProgressPercent: conv.pdfProgress?.percent ?? 0,
				convConfig: conv.config,
				convItems: conv.items,
				counts,
			}),
		[
			mode,
			activeIsHydrated,
			activeIsProcessing,
			conv.isBuildingPdf,
			conv.pdfProgress,
			conv.config,
			conv.items,
			counts,
		],
	);

	const openExportSheet = useCallback(
		(tab?: ExportSheetTab) => {
			if (tab) {
				setExportTab(tab);
			} else if (mode === 'convert' && conv.items.length >= 1) {
				setExportTab(
					conv.items.length > 1 || conv.config.outputFormat === 'pdf'
						? 'pdf'
						: activeCanShare
							? 'share-files'
							: 'download',
				);
			} else {
				setExportTab(activeCanShare ? 'share-files' : 'download');
			}
			setIsExportSheetOpen(true);
		},
		[mode, conv.items.length, conv.config.outputFormat, activeCanShare],
	);

	const handlePrimaryAction = useCallback(() => {
		switch (primaryAction.kind) {
			case 'cancel':
				if (mode === 'convert') conv.cancelAll();
				else tracer.cancelAll();
				break;
			case 'convert':
				void conv.convertAll();
				break;
			case 'create-pdf':
				openExportSheet('pdf');
				break;
			case 'trace':
				void tracer.traceAll();
				break;
			case 'export':
				openExportSheet();
				break;
			case 'retry':
				if (mode === 'convert') void conv.retryAll();
				else void tracer.retryAll();
				break;
			case 'loading':
				break;
		}
	}, [primaryAction.kind, mode, conv, tracer, openExportSheet]);

	const settingsSummary = useMemo(
		() =>
			mode === 'convert'
				? formatConverterSummary(selectedEffectiveConfig)
				: formatTracerSummary(tracer.config),
		[mode, selectedEffectiveConfig, tracer.config],
	);

	const queueStatusText = useMemo(() => {
		if (activeIsProcessing) return `${counts.processingCount} processing`;
		if (counts.pendingCount > 0) {
			if (mode === 'convert' && pendingBreakdown.isMixed) {
				return `${counts.pendingCount} queued · ${formatBreakdownLabel(pendingBreakdown)}`;
			}
			const label =
				mode === 'convert'
					? FORMAT_INFO[pendingBreakdown.uniqueFormats[0] ?? conv.config.outputFormat]
							.label
					: 'SVG';
			return `${counts.pendingCount} queued · ${label}`;
		}
		if (counts.doneCount > 0) {
			return doneSummary
				? `${counts.doneCount} ready · ${doneSummary}`
				: `${counts.doneCount} ready`;
		}
		return `${activeItems.length} in queue`;
	}, [
		activeIsProcessing,
		counts.processingCount,
		counts.pendingCount,
		counts.doneCount,
		mode,
		pendingBreakdown,
		conv.config.outputFormat,
		doneSummary,
		activeItems.length,
	]);

	const convSummaryColumns = useMemo(
		() => [
			{ label: 'Original', value: conv.stats.formattedOriginal },
			{ label: 'Converted', value: conv.stats.formattedConverted },
			{
				label: conv.stats.increased ? 'Increase' : 'Saved',
				value: `${conv.stats.increased ? '+' : ''}${conv.stats.formattedDiff}`,
				color: conv.stats.increased ? 'text-amber-400' : 'text-green-400',
				suffix:
					conv.stats.diffPercent !== 0
						? `(${conv.stats.increased ? '+' : ''}${Math.abs(conv.stats.diffPercent).toFixed(1)}%)`
						: undefined,
				suffixColor: conv.stats.increased ? 'text-amber-400/70' : 'text-green-400/70',
			},
		],
		[conv.stats],
	);
	const convSummaryProgress = useMemo(
		() => ({ done: convCounts.doneCount, total: conv.items.length }),
		[convCounts.doneCount, conv.items.length],
	);
	const tracerSummaryColumns = useMemo(
		() => [
			{ label: 'Original', value: tracer.stats.formattedOriginal },
			{ label: 'SVG Output', value: tracer.stats.formattedSvg, color: 'text-accent-text' },
		],
		[tracer.stats],
	);
	const tracerSummaryProgress = useMemo(
		() => ({ done: tracer.stats.doneCount, total: tracer.items.length }),
		[tracer.stats.doneCount, tracer.items.length],
	);

	return (
		<div className="bg-background text-foreground min-h-screen">
			<ConverterHeader />

			<main className="mx-auto max-w-6xl px-3 pt-5 pb-24 sm:px-4 sm:pt-8 lg:pb-8">
				<ToolPageHero
					title={mode === 'convert' ? 'Format Converter' : 'SVG Tracer'}
					subtitle={
						mode === 'convert'
							? 'Convert formats, mix targets per file, or merge images into shareable PDFs — all on your device.'
							: 'Convert raster images to scalable vector graphics locally using Rust WASM.'
					}
					metaLine={
						mode === 'convert'
							? '100% local · Batch · JPEG, PNG, WebP, AVIF, BMP, TIFF, ICO, PDF'
							: '100% local · Rust WASM · vtracer SVG output'
					}
				/>

				{/* Mode toggle */}
				<div className="mb-5 flex flex-col items-center gap-2 sm:mb-7">
					<div className="bg-elevated inline-flex items-center gap-1 rounded-xl border border-white/6 p-1 shadow-lg shadow-black/20">
						{(['convert', 'trace'] as const).map((tab) => (
							<button
								key={tab}
								type="button"
								aria-pressed={mode === tab}
								onClick={() => handleModeChange(tab)}
								className={`flex min-h-11 items-center rounded-lg px-4 py-2 text-sm font-medium transition-all ${
									mode === tab
										? 'bg-accent shadow-accent/25 text-white shadow-lg'
										: 'text-muted hover:text-foreground'
								}`}
							>
								{tab === 'convert' ? 'Convert' : 'Vectorize'}
							</button>
						))}
					</div>

					{mode === 'convert' && conv.shortcutFormatOverride && (
						<p className="text-muted text-center text-xs">
							Opened in {FORMAT_INFO[conv.shortcutFormatOverride].label} mode &middot;{' '}
							<button
								type="button"
								onClick={conv.dismissShortcutOverride}
								className="text-accent-text hover:text-foreground underline underline-offset-4 transition-colors"
							>
								Use saved default: {FORMAT_INFO[conv.savedOutputFormat].label}
							</button>
						</p>
					)}
				</div>

				{!hasItems && (
					<StepGuide
						steps={mode === 'convert' ? CONVERT_STEPS : TRACE_STEPS}
						className="mb-5 sm:mb-7"
					/>
				)}

				<FileUploader
					onFilesSelect={mode === 'convert' ? conv.addFiles : tracer.addFiles}
					disabled={activeIsProcessing}
					multiple
					title="Tap or drop images here"
					subtitle={
						mode === 'convert'
							? 'JPEG, PNG, WebP, AVIF, BMP, TIFF, SVG, GIF — convert or merge into PDF'
							: 'Raster images to SVG — JPEG, PNG, WebP, BMP, TIFF, GIF'
					}
					formats={mode === 'convert' ? CONVERT_FORMATS : TRACE_FORMATS}
				/>

				{mode === 'convert' && (
					<div className="mt-3 flex justify-center">
						<button
							type="button"
							onClick={handleOpenScanner}
							disabled={conv.isProcessing}
							className="border-border bg-elevated hover:border-accent/45 hover:bg-surface-hover text-foreground inline-flex min-h-11 items-center gap-2 rounded-xl border px-4 py-2 text-sm font-medium transition-colors disabled:opacity-50"
						>
							<svg
								className="text-accent-text h-4 w-4 shrink-0"
								fill="none"
								viewBox="0 0 24 24"
								stroke="currentColor"
								strokeWidth={1.9}
								aria-hidden="true"
							>
								<path
									strokeLinecap="round"
									strokeLinejoin="round"
									d="M6.827 6.175A2.31 2.31 0 015.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 00-1.134-.175 2.31 2.31 0 01-1.64-1.055l-.822-1.316a2.192 2.192 0 00-1.736-1.039 48.774 48.774 0 00-5.232 0 2.192 2.192 0 00-1.736 1.039l-.821 1.316z"
								/>
								<path
									strokeLinecap="round"
									strokeLinejoin="round"
									d="M16.5 12.75a4.5 4.5 0 11-9 0 4.5 4.5 0 019 0z"
								/>
							</svg>
							<span>Scan Document</span>
						</button>
					</div>
				)}

				{hasItems && (
					<div className="mt-5 flex flex-col gap-4 lg:grid lg:grid-cols-[1fr_320px] lg:gap-6">
						<div className="order-last min-w-0 space-y-4 lg:order-first lg:space-y-5">
							<InlineActionBar
								primaryAction={primaryAction}
								queueStatusText={queueStatusText}
								isProcessing={activeIsProcessing}
								pendingCount={counts.pendingCount}
								doneCount={counts.doneCount}
								retryableCount={counts.retryableCount}
								onPrimaryAction={handlePrimaryAction}
								onOpenExport={() => openExportSheet()}
								onRetryAll={() =>
									void (mode === 'convert' ? conv.retryAll() : tracer.retryAll())
								}
								onClearAll={mode === 'convert' ? conv.clearAll : tracer.clearAll}
							/>

							<FeedbackBanner
								feedback={activeFeedback}
								onDismiss={clearActiveFeedback}
							/>

							{mode === 'convert' && !isExportSheetOpen && (
								<PdfReadyFallbackBanner
									builtPdf={conv.lastBuiltPdf}
									canShare={conv.canShare}
									onShare={conv.shareBuiltPdf}
									onDownload={conv.downloadBuiltPdf}
									onDismiss={conv.clearBuiltPdf}
								/>
							)}

							{mode === 'convert' ? (
								<>
									<ConversionResults
										items={conv.items}
										globalConfig={conv.config}
										selectedItemId={selectedItem?.id ?? null}
										onSelectItem={handleSelectItem}
										onClearOverrides={conv.clearAllOverrides}
										onRemove={conv.removeItem}
										onDownload={conv.downloadOne}
										onConvert={conv.convertOne}
										onRetry={conv.retryOne}
										onCancel={conv.cancelOne}
										onShare={conv.shareOne}
										canShare={conv.canShare}
									/>
									<SummaryStatsBar
										title="Conversion Summary"
										countLabel={`${convCounts.doneCount}/${conv.items.length} converted`}
										columns={convSummaryColumns}
										progress={convSummaryProgress}
									/>
								</>
							) : (
								<>
									<TracerResults
										items={tracer.items}
										onRemove={tracer.removeItem}
										onDownload={tracer.downloadOne}
										onTrace={tracer.traceOne}
										onRetry={tracer.retryOne}
										onCancel={tracer.cancelOne}
										onShare={tracer.shareOne}
										canShare={tracer.canShare}
									/>
									<SummaryStatsBar
										title="Trace Summary"
										countLabel={`${tracer.stats.doneCount} of ${tracer.items.length} traced`}
										columns={tracerSummaryColumns}
										progress={tracerSummaryProgress}
									/>
								</>
							)}
						</div>

						<ConverterSettingsPanel
							title={
								mode === 'convert'
									? selectedItem
										? 'File Settings'
										: 'Conversion Settings'
									: 'Tracer Settings'
							}
							mobileTitle={
								mode === 'convert'
									? (selectedItem?.file.name ?? 'Settings')
									: 'Tracer Settings'
							}
							summary={settingsSummary}
							isHydrated={activeIsHydrated}
							isOpen={isSettingsOpen}
							onToggle={() => setIsSettingsOpen((prev) => !prev)}
							editingBanner={
								selectedItem
									? {
											filename: selectedItem.file.name,
											isCustom: isSelectedCustom,
											onUseGlobal: handleUseGlobal,
											onResetToGlobal: handleResetSelected,
										}
									: undefined
							}
						>
							{mode === 'convert' ? (
								<ConversionControls
									key={selectedItem?.id ?? 'global'}
									config={selectedEffectiveConfig}
									onChange={
										selectedItem ? handleSelectedConfigChange : conv.setConfig
									}
									{...(selectedItem ? {} : { onReset: conv.resetConfig })}
									disabled={
										conv.isProcessing || selectedItem?.status === 'processing'
									}
								/>
							) : (
								<TracerControls
									config={tracer.config}
									onChange={tracer.setConfig}
									onReset={tracer.resetConfig}
									disabled={tracer.isProcessing}
								/>
							)}
						</ConverterSettingsPanel>
					</div>
				)}
			</main>

			{hasItems && (
				<MobileStickyBar
					primaryAction={primaryAction}
					doneCount={counts.doneCount}
					onPrimaryAction={handlePrimaryAction}
					onDownloadAll={() =>
						void (mode === 'convert' ? conv.downloadAll() : tracer.downloadAll())
					}
				/>
			)}

			<ExportSheet
				open={isExportSheetOpen}
				onOpenChange={setIsExportSheetOpen}
				activeTab={exportTab}
				onTabChange={setExportTab}
				mode={mode}
				items={activeItems}
				doneCount={counts.doneCount}
				doneSummary={doneSummary}
				canShare={activeCanShare}
				config={conv.config}
				onConfigChange={conv.setConfig}
				isBuildingPdf={conv.isBuildingPdf}
				pdfProgress={conv.pdfProgress}
				lastBuiltPdf={conv.lastBuiltPdf}
				onBuildPdf={conv.createPdf}
				onShareBuiltPdf={conv.shareBuiltPdf}
				onDownloadBuiltPdf={conv.downloadBuiltPdf}
				onShareSeparate={mode === 'convert' ? conv.shareAll : tracer.shareAll}
				onDownloadSeparate={mode === 'convert' ? conv.downloadAll : tracer.downloadAll}
				showSeparatePdfOption={
					mode === 'convert' && pendingBreakdown.allPdf && counts.pendingCount >= 2
				}
				onConvertSeparatePdfs={conv.convertAll}
				feedback={activeFeedback}
				onDismissFeedback={clearActiveFeedback}
			/>

			{scannerMounted && (
				<DocScannerModal
					open={isScannerOpen}
					onOpenChange={setIsScannerOpen}
					onComplete={handleScanComplete}
				/>
			)}
		</div>
	);
}
