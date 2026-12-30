'use client';

import { useState, useMemo, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ConverterHeader } from '@/features/img-converter/components/ConverterHeader';
import { FileUploader } from '@/components/FileUploader';
import { ConversionControls } from '@/features/img-converter/components/ConversionControls';
import { ConversionResults } from '@/features/img-converter/components/ConversionResults';
import { SummaryStatsBar } from '@/components/StatsBar';
import { PdfMergePanel } from '@/features/img-converter/components/PdfMergePanel';
import { TracerControls } from '@/features/img-converter/components/TracerControls';
import { TracerResults } from '@/features/img-converter/components/TracerResults';
import { RetryButton } from '@/components/RetryButton';
import { CancelButton } from '@/components/CancelButton';
import { ShareButton } from '@/components/ShareButton';
import { useConversion } from '@/features/img-converter/hooks/useConversion';
import { useTracer } from '@/features/img-converter/hooks/useTracer';
import {
	CONVERTER_PAGE_MODE_STORAGE_KEY,
	FORMAT_INFO,
	type ConverterConfig,
	type TracerConfig,
} from '@/features/img-converter/types';
import { readPersistedValue, writePersistedValue } from '@/lib/storageUtils';
import { formatBytes } from '@/lib/imageUtils';

type PageMode = 'convert' | 'trace';

// Hoisted constants — prevent new array refs every render
const CONVERT_FORMATS: string[] = ['JPEG', 'PNG', 'WebP', 'AVIF', 'BMP', 'TIFF', 'SVG', 'GIF'];
const TRACE_FORMATS: string[] = ['JPEG', 'PNG', 'WebP', 'BMP', 'TIFF', 'GIF'];

function formatConverterSummary(config: ConverterConfig): string {
	const info = FORMAT_INFO[config.outputFormat];
	if (config.outputFormat === 'pdf') {
		const sizeLabel = config.pdfPageSize === 'fit' ? 'Fit' : config.pdfPageSize.toUpperCase();
		return `PDF · ${sizeLabel} · ${config.pdfDpi} DPI · ${Math.round(config.quality * 100)}%`;
	}
	if (config.outputFormat === 'ico') {
		return `ICO · ${config.icoSizes.length} ${config.icoSizes.length === 1 ? 'size' : 'sizes'}${config.grayscale ? ' · Gray' : ''}`;
	}
	const parts = [info.label];
	if (info.supportsQuality) {
		parts.push(`${Math.round(config.quality * 100)}%`);
	}
	if (config.grayscale) {
		parts.push('Gray');
	}
	return parts.join(' · ');
}

function formatTracerSummary(config: TracerConfig): string {
	const presetLabel =
		config.preset === 'bw'
			? 'B&W'
			: config.preset.charAt(0).toUpperCase() + config.preset.slice(1);
	const colorLabel = config.colorMode === 'color' ? 'Color' : 'B&W';
	const layerLabel = config.hierarchical === 'stacked' ? 'Stacked' : 'Cutout';
	return `${presetLabel} · ${colorLabel} · ${layerLabel}`;
}

export function ConverterWorkspace() {
	const [mode, setMode] = useState<PageMode>('convert');
	const [isSettingsOpen, setIsSettingsOpen] = useState(false);
	const [isPdfSheetOpen, setIsPdfSheetOpen] = useState(false);

	// ── Converter hook ────────────────────────────────────────────
	const conv = useConversion();

	// ── Tracer hook ───────────────────────────────────────────────
	const tracer = useTracer();

	const { setConfig: setConvConfig, createPdf: createConvPdf } = conv;

	// Hydrate persisted mode and handle ?mode=pdf shortcut safely for static export
	useEffect(() => {
		const params = new URLSearchParams(window.location.search);
		if (params.get('mode') === 'pdf') {
			// Intentional post-mount query-param / localStorage sync for static export.
			// eslint-disable-next-line react-hooks/set-state-in-effect
			setMode('convert');
			writePersistedValue(CONVERTER_PAGE_MODE_STORAGE_KEY, 'convert');
			setConvConfig((prev) => ({ ...prev, outputFormat: 'pdf' }));
			return;
		}
		const saved = readPersistedValue<string>(CONVERTER_PAGE_MODE_STORAGE_KEY, 'convert');
		if (saved === 'convert' || saved === 'trace') {
			setMode(saved);
		}
	}, [setConvConfig]);

	const handleModeChange = useCallback((nextMode: PageMode) => {
		setMode(nextMode);
		writePersistedValue(CONVERTER_PAGE_MODE_STORAGE_KEY, nextMode);
	}, []);

	// Active state derived from the current mode
	const activeItems = mode === 'convert' ? conv.items : tracer.items;
	const activeIsProcessing = mode === 'convert' ? conv.isProcessing : tracer.isProcessing;
	const activeIsHydrated = mode === 'convert' ? conv.isHydrated : tracer.isHydrated;
	const activeCanShare = mode === 'convert' ? conv.canShare : tracer.canShare;
	const activeFeedback = mode === 'convert' ? conv.shareFeedback : tracer.shareFeedback;
	const clearActiveFeedback =
		mode === 'convert' ? conv.clearShareFeedback : tracer.clearShareFeedback;
	const hasItems = activeItems.length > 0;

	const convCounts = useMemo(() => {
		let done = 0,
			pending = 0,
			retryable = 0,
			processing = 0;
		for (const i of conv.items) {
			if (i.status === 'done') {
				done++;
				retryable++;
			}
			if (i.status === 'pending') pending++;
			if (i.status === 'error') {
				pending++;
				retryable++;
			}
			if (i.status === 'processing') processing++;
		}
		return {
			doneCount: done,
			pendingCount: pending,
			retryableCount: retryable,
			processingCount: processing,
		};
	}, [conv.items]);

	const tracerCounts = useMemo(() => {
		let done = 0,
			pending = 0,
			retryable = 0,
			processing = 0;
		for (const i of tracer.items) {
			if (i.status === 'done') {
				done++;
				retryable++;
			}
			if (i.status === 'pending') pending++;
			if (i.status === 'error') {
				pending++;
				retryable++;
			}
			if (i.status === 'processing') processing++;
		}
		return {
			doneCount: done,
			pendingCount: pending,
			retryableCount: retryable,
			processingCount: processing,
		};
	}, [tracer.items]);

	const counts = mode === 'convert' ? convCounts : tracerCounts;

	const settingsSummary = useMemo(
		() =>
			mode === 'convert'
				? formatConverterSummary(conv.config)
				: formatTracerSummary(tracer.config),
		[mode, conv.config, tracer.config],
	);

	// Memoize SummaryStatsBar columns to prevent memo bypass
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
			{ label: 'SVG Output', value: tracer.stats.formattedSvg, color: 'text-accent' },
		],
		[tracer.stats],
	);
	const tracerSummaryProgress = useMemo(
		() => ({ done: tracer.stats.doneCount, total: tracer.items.length }),
		[tracer.stats.doneCount, tracer.items.length],
	);

	const handlePdfCreate = useCallback(
		(selectedIds: string[], action: 'download' | 'share') => {
			void createConvPdf(selectedIds, action);
		},
		[createConvPdf],
	);

	return (
		<div className="bg-background text-foreground min-h-screen">
			<ConverterHeader />

			<main className="mx-auto max-w-6xl px-3 pt-5 pb-24 sm:px-4 sm:pt-8 lg:pb-8">
				{/* Hero */}
				<motion.div
					initial={{ opacity: 0, y: 20 }}
					animate={{ opacity: 1, y: 0 }}
					className="mb-5 px-1 text-center sm:mb-8"
				>
					<div className="border-accent/20 bg-accent/5 mb-2.5 inline-flex max-w-full items-center justify-center gap-2 rounded-full border px-2.5 py-1 text-center sm:mb-4 sm:px-3">
						<div className="bg-accent badge-dot h-1.5 w-1.5 shrink-0 animate-pulse rounded-full [animation-iteration-count:3]" />
						<span className="text-accent text-[11px] font-medium tracking-wide sm:text-xs">
							{mode === 'convert'
								? '100% Local · Batch · PDF & Share'
								: '100% Local · Rust WASM · SVG'}
						</span>
					</div>
					<h1 className="mb-2 text-2xl leading-tight font-bold min-[380px]:text-3xl sm:text-4xl">
						<span className="text-gradient">
							{mode === 'convert' ? 'Format Converter' : 'SVG Tracer'}
						</span>
					</h1>
					<p className="text-muted mx-auto max-w-lg text-xs leading-relaxed sm:text-sm">
						{mode === 'convert'
							? 'Convert between JPEG, PNG, WebP, AVIF, BMP, TIFF, ICO, and PDF — merge and reorder photos into PDFs and share straight to WhatsApp or other apps. Everything stays on your device.'
							: 'Convert raster images to scalable vector graphics using Rust WASM. Powered by vtracer — fast, precise, and fully local.'}
					</p>
				</motion.div>

				{/* Mode toggle */}
				<div className="mb-5 flex items-center justify-center sm:mb-8">
					<div className="bg-elevated inline-flex items-center gap-1 rounded-xl border border-white/6 p-1 shadow-lg shadow-black/20">
						<button
							type="button"
							aria-pressed={mode === 'convert'}
							onClick={() => handleModeChange('convert')}
							className={`flex min-h-11 items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-all ${
								mode === 'convert'
									? 'bg-accent shadow-accent/25 text-white shadow-lg'
									: 'text-muted hover:text-foreground'
							} `}
						>
							<svg
								className="h-4 w-4 shrink-0"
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
									d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4"
								/>
							</svg>
							Convert
						</button>
						<button
							type="button"
							aria-pressed={mode === 'trace'}
							onClick={() => handleModeChange('trace')}
							className={`flex min-h-11 items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-all ${
								mode === 'trace'
									? 'bg-accent shadow-accent/25 text-white shadow-lg'
									: 'text-muted hover:text-foreground'
							} `}
						>
							<svg
								className="h-4 w-4 shrink-0"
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
									d="M9.53 16.122a3 3 0 00-5.78 1.128 2.25 2.25 0 01-2.4 2.245 4.5 4.5 0 008.4-2.245c0-.399-.078-.78-.22-1.128zm0 0a15.998 15.998 0 003.388-1.62m-5.043-.025a15.994 15.994 0 011.622-3.395m3.42 3.42a15.995 15.995 0 004.764-4.648l3.876-5.814a1.151 1.151 0 00-1.597-1.597L14.146 6.32a15.996 15.996 0 00-4.649 4.763m3.42 3.42a6.776 6.776 0 00-3.42-3.42"
								/>
							</svg>
							Vectorize
						</button>
					</div>
				</div>

				{/* 3-Tap Steps */}
				{!hasItems && (
					<motion.div
						initial={{ opacity: 0 }}
						animate={{ opacity: 1 }}
						transition={{ delay: 0.15 }}
						className="mb-5 flex items-center justify-center gap-2 min-[380px]:gap-4 sm:mb-8"
					>
						{(mode === 'convert'
							? [
									{
										step: '1',
										label: 'Upload',
										icon: 'M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5',
									},
									{
										step: '2',
										label: 'Format / PDF',
										icon: 'M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4',
									},
									{
										step: '3',
										label: 'Share / Save',
										icon: 'M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3',
									},
								]
							: [
									{
										step: '1',
										label: 'Upload',
										icon: 'M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5',
									},
									{
										step: '2',
										label: 'Tune',
										icon: 'M10.5 6h9.75M10.5 6a1.5 1.5 0 11-3 0m3 0a1.5 1.5 0 10-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-9.75 0h9.75',
									},
									{
										step: '3',
										label: 'Share / SVG',
										icon: 'M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3',
									},
								]
						).map((s, i) => (
							<div key={s.step} className="flex items-center gap-2 min-[380px]:gap-4">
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
									<span className="text-muted text-[11px] whitespace-nowrap sm:text-xs">
										{s.label}
									</span>
								</div>
								{i < 2 && (
									<div className="from-accent/30 -mt-5 h-px w-4 shrink-0 bg-linear-to-r to-transparent min-[380px]:w-8" />
								)}
							</div>
						))}
					</motion.div>
				)}

				{/* Main Layout */}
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

				{hasItems && (
					<div className="mt-5 flex flex-col gap-4 lg:grid lg:grid-cols-[1fr_320px] lg:gap-6">
						{/* Results & Stats */}
						<div className="order-last min-w-0 space-y-4 lg:order-first lg:space-y-5">
							{/* Action bar */}
							<div className="flex items-start justify-between gap-2">
								<div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
									{counts.pendingCount > 0 && (
										<button
											type="button"
											onClick={
												mode === 'convert'
													? conv.convertAll
													: tracer.traceAll
											}
											disabled={activeIsProcessing}
											className="btn-primary min-h-11 px-4 py-2 text-sm sm:min-h-0"
										>
											{activeIsProcessing ? (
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
													{mode === 'convert'
														? 'Converting...'
														: 'Tracing...'}
												</span>
											) : mode === 'convert' ? (
												`Convert All (${counts.pendingCount})`
											) : (
												`Trace All (${counts.pendingCount})`
											)}
										</button>
									)}
									{activeIsProcessing && (
										<CancelButton
											onClick={
												mode === 'convert'
													? conv.cancelAll
													: tracer.cancelAll
											}
											variant="all"
											count={counts.processingCount}
											size="md"
										/>
									)}
									{!activeIsProcessing && counts.retryableCount > 0 && (
										<RetryButton
											onClick={
												mode === 'convert' ? conv.retryAll : tracer.retryAll
											}
											variant="all"
											count={counts.retryableCount}
											size="md"
										/>
									)}
									{counts.doneCount > 0 && (
										<button
											type="button"
											onClick={
												mode === 'convert'
													? conv.downloadAll
													: tracer.downloadAll
											}
											className="btn-secondary min-h-11 px-4 py-2 text-sm sm:min-h-0"
										>
											Download All ({counts.doneCount})
										</button>
									)}
									{counts.doneCount > 0 && (
										<ShareButton
											onClick={
												mode === 'convert' ? conv.shareAll : tracer.shareAll
											}
											label={
												counts.doneCount === 1
													? 'Share'
													: `Share All (${counts.doneCount})`
											}
											variant="secondary"
											fullWidth={false}
											size="md"
										/>
									)}
									{mode === 'convert' && conv.items.length >= 1 && (
										<PdfMergePanel
											items={conv.items}
											config={conv.config}
											onConfigChange={conv.setConfig}
											canShare={conv.canShare}
											isBuildingPdf={conv.isBuildingPdf}
											pdfProgress={conv.pdfProgress}
											onCreatePdf={handlePdfCreate}
											open={isPdfSheetOpen}
											onOpenChange={setIsPdfSheetOpen}
										/>
									)}
								</div>
								<button
									type="button"
									onClick={mode === 'convert' ? conv.clearAll : tracer.clearAll}
									disabled={activeIsProcessing}
									className="text-muted min-h-11 shrink-0 px-2 py-2 text-sm transition-colors hover:text-red-400 disabled:opacity-50 sm:min-h-0"
								>
									Clear All
								</button>
							</div>

							{/* Feedback banner */}
							<AnimatePresence>
								{activeFeedback && (
									<motion.div
										role="status"
										aria-live="polite"
										initial={{ opacity: 0, y: -6 }}
										animate={{ opacity: 1, y: 0 }}
										exit={{ opacity: 0, y: -6 }}
										className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs sm:text-sm ${
											activeFeedback.type === 'success'
												? 'border-green-500/30 bg-green-500/10 text-green-300'
												: activeFeedback.type === 'error'
													? 'border-red-500/30 bg-red-500/10 text-red-300'
													: 'bg-accent/10 border-accent/30 text-foreground'
										}`}
									>
										<span>{activeFeedback.text}</span>
										<button
											type="button"
											onClick={clearActiveFeedback}
											aria-label="Dismiss notification"
											className="flex min-h-8 min-w-8 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-white/10"
										>
											<svg
												className="h-4 w-4"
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
													d="M6 18L18 6M6 6l12 12"
												/>
											</svg>
										</button>
									</motion.div>
								)}
							</AnimatePresence>

							{/* Prominent PDF Ready banner (guarantees fresh tap gesture for Android Chrome Share) */}
							<AnimatePresence>
								{mode === 'convert' && conv.lastBuiltPdf && (
									<motion.div
										initial={{ opacity: 0, y: -8, scale: 0.99 }}
										animate={{ opacity: 1, y: 0, scale: 1 }}
										exit={{ opacity: 0, y: -8, scale: 0.99 }}
										className="border-accent/35 bg-accent/10 shadow-accent/10 rounded-2xl border p-3.5 shadow-lg sm:p-4"
									>
										<div className="flex flex-col gap-3 sm:flex-row sm:items-center">
											<div className="flex min-w-0 flex-1 items-start gap-3">
												<div className="bg-accent/20 text-accent flex h-10 w-10 shrink-0 items-center justify-center rounded-xl">
													<svg
														className="h-5 w-5"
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
															d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
														/>
													</svg>
												</div>
												<div className="min-w-0 flex-1">
													<p className="text-foreground text-sm font-semibold">
														PDF Ready
													</p>
													<p className="text-secondary truncate text-xs">
														{conv.lastBuiltPdf.filename}
													</p>
													<p className="text-muted mt-0.5 text-xs tabular-nums">
														{conv.lastBuiltPdf.pageCount}{' '}
														{conv.lastBuiltPdf.pageCount === 1
															? 'page'
															: 'pages'}{' '}
														· {formatBytes(conv.lastBuiltPdf.size)}
													</p>
												</div>
												<button
													type="button"
													onClick={conv.clearBuiltPdf}
													aria-label="Dismiss PDF ready banner"
													className="text-muted hover:text-foreground flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-white/10 sm:hidden"
												>
													<svg
														className="h-4 w-4"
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
															d="M6 18L18 6M6 6l12 12"
														/>
													</svg>
												</button>
											</div>

											<div className="flex shrink-0 flex-wrap items-center gap-2">
												<ShareButton
													onClick={conv.shareBuiltPdf}
													label="Share PDF"
													variant={
														conv.canShare ? 'primary' : 'secondary'
													}
													fullWidth={false}
													size="md"
												/>
												<button
													type="button"
													onClick={conv.downloadBuiltPdf}
													className={`${
														conv.canShare
															? 'btn-secondary'
															: 'btn-primary'
													} inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 px-4 py-2 text-sm sm:flex-initial`}
												>
													<svg
														className="h-4 w-4 shrink-0"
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
															d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3"
														/>
													</svg>
													Download PDF
												</button>
												<button
													type="button"
													onClick={conv.clearBuiltPdf}
													aria-label="Dismiss PDF ready banner"
													className="text-muted hover:text-foreground hidden min-h-10 min-w-10 items-center justify-center rounded-lg transition-colors hover:bg-white/10 sm:flex"
												>
													<svg
														className="h-4 w-4"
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
															d="M6 18L18 6M6 6l12 12"
														/>
													</svg>
												</button>
											</div>
										</div>
									</motion.div>
								)}
							</AnimatePresence>

							{/* Results */}
							{mode === 'convert' ? (
								<>
									<ConversionResults
										items={conv.items}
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

						{/* Settings panel — collapsible card above results on mobile, sticky sidebar on lg+ */}
						<motion.div
							initial={{ opacity: 0, y: 10 }}
							animate={{ opacity: 1, y: 0 }}
							className="order-first lg:order-last"
						>
							<div className="glass-panel overflow-hidden lg:sticky lg:top-20">
								{/* Mobile collapsible header */}
								<button
									type="button"
									aria-label={
										mode === 'convert'
											? 'Toggle conversion settings'
											: 'Toggle tracer settings'
									}
									aria-expanded={isSettingsOpen}
									onClick={() => setIsSettingsOpen((prev) => !prev)}
									className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-3 text-left lg:hidden"
								>
									<div className="min-w-0 flex-1">
										<div className="flex flex-wrap items-center gap-2">
											<svg
												className="text-accent h-4 w-4 shrink-0"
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
													d={
														mode === 'convert'
															? 'M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4'
															: 'M10.5 6h9.75M10.5 6a1.5 1.5 0 11-3 0m3 0a1.5 1.5 0 10-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-9.75 0h9.75'
													}
												/>
											</svg>
											<span className="text-foreground text-sm font-medium">
												{mode === 'convert'
													? 'Settings'
													: 'Tracer Settings'}
											</span>
											{activeIsHydrated && (
												<span className="inline-flex items-center gap-1 rounded-full border border-green-500/20 bg-green-500/10 px-1.5 py-0.5 text-[10px] font-medium text-green-400">
													Saved locally
												</span>
											)}
										</div>
										<p className="text-muted mt-1 truncate font-mono text-xs">
											{settingsSummary}
										</p>
									</div>
									<svg
										className={`text-muted h-4 w-4 shrink-0 transition-transform ${
											isSettingsOpen ? 'rotate-180' : ''
										}`}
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
											d="M19 9l-7 7-7-7"
										/>
									</svg>
								</button>

								{/* Desktop static header */}
								<div className="hidden items-center justify-between gap-2 px-5 pt-5 pb-4 lg:flex">
									<h2 className="text-foreground flex items-center gap-2 text-sm font-medium">
										<svg
											className="text-accent h-4 w-4 shrink-0"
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
												d={
													mode === 'convert'
														? 'M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4'
														: 'M10.5 6h9.75M10.5 6a1.5 1.5 0 11-3 0m3 0a1.5 1.5 0 10-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-9.75 0h9.75'
												}
											/>
										</svg>
										{mode === 'convert'
											? 'Conversion Settings'
											: 'Tracer Settings'}
									</h2>
									{activeIsHydrated && (
										<span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-green-500/20 bg-green-500/10 px-2 py-0.5 text-[10px] font-medium text-green-400">
											Saved locally
										</span>
									)}
								</div>

								{/* Controls body */}
								<div
									className={`${
										isSettingsOpen
											? 'border-border/60 block border-t'
											: 'hidden'
									} px-4 py-4 lg:block lg:border-t-0 lg:px-5 lg:pt-0 lg:pb-5`}
								>
									{mode === 'convert' ? (
										<ConversionControls
											config={conv.config}
											onChange={conv.setConfig}
											onReset={conv.resetConfig}
											disabled={conv.isProcessing}
										/>
									) : (
										<TracerControls
											config={tracer.config}
											onChange={tracer.setConfig}
											onReset={tracer.resetConfig}
											disabled={tracer.isProcessing}
										/>
									)}
								</div>
							</div>
						</motion.div>
					</div>
				)}
			</main>

			{/* Sticky mobile bottom thumb-zone action bar */}
			{hasItems && (
				<div className="glass fixed inset-x-0 bottom-0 z-30 border-t border-white/8 px-3 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] lg:hidden">
					<div className="flex items-center gap-2">
						{activeIsProcessing ? (
							<CancelButton
								onClick={mode === 'convert' ? conv.cancelAll : tracer.cancelAll}
								variant="all"
								count={counts.processingCount}
								size="md"
								className="min-h-11 flex-1"
							/>
						) : counts.pendingCount > 0 ? (
							<button
								type="button"
								onClick={mode === 'convert' ? conv.convertAll : tracer.traceAll}
								className="btn-primary min-h-11 min-w-0 flex-1 truncate px-3 text-sm"
							>
								{mode === 'convert'
									? `Convert All (${counts.pendingCount})`
									: `Trace All (${counts.pendingCount})`}
							</button>
						) : counts.doneCount > 0 ? (
							<>
								<ShareButton
									onClick={mode === 'convert' ? conv.shareAll : tracer.shareAll}
									label={counts.doneCount === 1 ? 'Share' : 'Share All'}
									variant={activeCanShare ? 'primary' : 'secondary'}
									fullWidth={false}
									size="sm"
								/>
								<button
									type="button"
									onClick={
										mode === 'convert' ? conv.downloadAll : tracer.downloadAll
									}
									className={`${
										activeCanShare ? 'btn-secondary' : 'btn-primary'
									} min-h-11 min-w-0 flex-1 truncate px-2.5 text-xs min-[380px]:text-sm`}
								>
									<span className="min-[380px]:hidden">
										Save{counts.doneCount > 1 ? ` (${counts.doneCount})` : ''}
									</span>
									<span className="hidden min-[380px]:inline">
										Download
										{counts.doneCount > 1 ? ` (${counts.doneCount})` : ''}
									</span>
								</button>
							</>
						) : (
							<RetryButton
								onClick={mode === 'convert' ? conv.retryAll : tracer.retryAll}
								variant="all"
								count={counts.retryableCount}
								size="md"
								className="min-h-11 flex-1"
							/>
						)}

						{mode === 'convert' && conv.items.length >= 1 && (
							<button
								type="button"
								onClick={() => setIsPdfSheetOpen(true)}
								disabled={conv.isBuildingPdf}
								className="btn-secondary inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 px-3 text-xs disabled:opacity-60 min-[380px]:text-sm"
							>
								{conv.isBuildingPdf ? (
									<span className="tabular-nums">
										PDF {conv.pdfProgress?.percent ?? 0}%
									</span>
								) : (
									<>
										<svg
											className="text-accent h-4 w-4 shrink-0"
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
												d="M19 20H5a2 2 0 01-2-2V6a2 2 0 012-2h10a2 2 0 012 2v1m2 13a2 2 0 01-2-2V9a2 2 0 012-2h2a2 2 0 012 2v9a2 2 0 01-2 2h-2z"
											/>
										</svg>
										<span className="min-[400px]:hidden">PDF</span>
										<span className="hidden min-[400px]:inline">
											Create PDF
										</span>
									</>
								)}
							</button>
						)}
					</div>
				</div>
			)}
		</div>
	);
}
