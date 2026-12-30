'use client';

import { memo, useCallback, useState, useMemo, useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import { ResizerHeader } from '@/features/img-resizer/components/ResizerHeader';
import { ResizeControls } from '@/features/img-resizer/components/ResizeControls';
import { ResizeResults } from '@/features/img-resizer/components/ResizeResults';
import { VisualResizerModal } from '@/features/img-resizer/components/visual-resizer/VisualResizerModal';
import type { ViewStateCache } from '@/features/img-resizer/components/visual-resizer/utils/types';
import { RESIZE_PRESETS, type ResizerConfig } from '@/features/img-resizer/types';
import { FileUploader } from '@/components/FileUploader';
import { RetryButton } from '@/components/RetryButton';
import { CancelButton } from '@/components/CancelButton';
import { ShareButton } from '@/components/ShareButton';
import { FeedbackBanner, StepGuide, ToolPageHero } from '@/components';
import { useResize } from '@/features/img-resizer/hooks/useResize';
import { formatBytes } from '@/lib/imageUtils';
import type { ShareResult } from '@/lib/shareUtils';

const DESKTOP_SHARE_HINT =
	'Direct sharing works on mobile (Android/iOS) over HTTPS — use Download here on PC.';

// Hoisted constants — prevent new array/object refs every render
const SUPPORTED_FORMATS: string[] = ['JPEG', 'PNG', 'WebP'];

const FORMAT_LABELS: Record<ResizerConfig['outputFormat'], string> = {
	preserve: 'Original',
	jpeg: 'JPEG',
	png: 'PNG',
	webp: 'WebP',
};

function formatSettingsSummary(config: ResizerConfig): string {
	let sizePart: string;
	if (config.method === 'percentage') {
		sizePart = `${config.percentage}%`;
	} else if (config.method === 'preset') {
		const preset = RESIZE_PRESETS.find((p) => p.id === config.presetId);
		sizePart = preset ? `${preset.width}×${preset.height}` : 'Preset';
	} else {
		sizePart = `${config.width}×${config.height}`;
	}
	const parts = [sizePart, FORMAT_LABELS[config.outputFormat]];
	if (config.outputFormat !== 'png') {
		parts.push(`${Math.round(config.quality * 100)}%`);
	}
	return parts.join(' · ');
}

const STEPS = [
	{
		step: '1',
		label: 'Upload',
		icon: 'M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5',
	},
	{
		step: '2',
		label: 'Configure',
		icon: 'M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4',
	},
	{
		step: '3',
		label: 'Share / Save',
		icon: 'M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3',
	},
] as const;

export function ResizerWorkspace() {
	const {
		items,
		config,
		setConfig,
		resetConfig,
		isHydrated,
		addFiles,
		removeItem,
		clearAll,
		resizeAll,
		resizeOne,
		retryOne,
		retryAll,
		cancelOne,
		cancelAll,
		downloadOne,
		downloadAll,
		canShare,
		shareOne,
		shareAll,
		isProcessing,
		processingIds,
		stats,
		getOutputDimensions,
		perImageDims,
		setPerImageDims,
		clearAllPerImageDims,
	} = useResize();

	const hasItems = items.length > 0;
	const [mobileSettingsOpen, setMobileSettingsOpen] = useState(false);
	const [shareFeedback, setShareFeedback] = useState<{
		type: 'success' | 'error' | 'info';
		text: string;
	} | null>(null);
	const feedbackTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);

	useEffect(() => () => clearTimeout(feedbackTimerRef.current), []);

	const showShareFeedback = useCallback((result: ShareResult) => {
		clearTimeout(feedbackTimerRef.current);
		if (result.status === 'aborted') {
			setShareFeedback(null);
			return;
		}
		if (result.status === 'shared') {
			setShareFeedback({ type: 'success', text: 'Opened share sheet.' });
		} else if (result.status === 'blocked') {
			setShareFeedback({
				type: 'info',
				text: result.message || 'Tap Share again to open the share sheet.',
			});
		} else if (result.status === 'unsupported') {
			setShareFeedback({
				type: 'info',
				text:
					result.message === 'Sharing files is not supported on this browser.' ||
					!result.message
						? DESKTOP_SHARE_HINT
						: result.message,
			});
		} else {
			setShareFeedback({
				type: 'error',
				text: result.message || 'Could not share image.',
			});
		}
		feedbackTimerRef.current = setTimeout(() => setShareFeedback(null), 4000);
	}, []);

	const clearShareFeedback = useCallback(() => {
		clearTimeout(feedbackTimerRef.current);
		setShareFeedback(null);
	}, []);

	const handleShareOne = useCallback(
		async (id: string) => {
			const result = await shareOne(id);
			showShareFeedback(result);
		},
		[shareOne, showShareFeedback],
	);

	const handleShareAll = useCallback(async () => {
		const result = await shareAll();
		showShareFeedback(result);
	}, [shareAll, showShareFeedback]);

	const settingsSummary = useMemo(() => formatSettingsSummary(config), [config]);

	// Memoize derived counts to avoid recalculating on every render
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

	// Stable source dimensions from selected item (for controls sidebar)
	const [selectedVisualIdx, setSelectedVisualIdx] = useState(0);
	const [modalOpen, setModalOpen] = useState(false);

	// Per-image visual editor view state (zoom, pan, frame offset) persists across modal/image switches
	const [viewStateCache] = useState<ViewStateCache>(() => new Map());

	const itemsRef = useRef(items);
	useEffect(() => {
		itemsRef.current = items;
	}, [items]);

	const configRef = useRef(config);
	useEffect(() => {
		configRef.current = config;
	}, [config]);

	// Derive clamped index directly — never sync back to state (avoids cascading renders)
	const clampedIdx = hasItems ? Math.min(selectedVisualIdx, items.length - 1) : 0;
	const currentItem = items[clampedIdx];
	const currentItemId = currentItem?.id;
	const currentItemOriginalWidth = currentItem?.originalWidth || 0;

	const sourceWidth = currentItem?.originalWidth || 0;
	const sourceHeight = currentItem?.originalHeight || 0;

	// ── Auto-persist per-image dims when viewing in visual resizer ──────
	// Ensures "what you see in the visual resizer = what Resize All uses"
	// Without this, images only get perImageDims when the user explicitly drags.
	// If the user views an image (sees its output dimensions) but doesn't drag,
	// the displayed dimensions must still be saved so Resize All respects them.
	useEffect(() => {
		if (!modalOpen) return;
		const item = itemsRef.current[clampedIdx];
		if (!item || item.originalWidth === 0) return;
		if (perImageDims.has(item.id)) return; // already set by user drag
		const { width, height } = getOutputDimensions(item);
		if (width > 0 && height > 0) {
			setPerImageDims(item.id, width, height);
		}
	}, [
		modalOpen,
		clampedIdx,
		currentItemId,
		currentItemOriginalWidth,
		perImageDims,
		getOutputDimensions,
		setPerImageDims,
	]);

	// When switching images, restore per-image dimensions into the global config sidebar
	const handleSelectImage = useCallback(
		(idx: number) => {
			setSelectedVisualIdx(idx);
			const item = items[idx];
			if (!item) return;
			const dims = perImageDims.get(item.id);
			if (dims) {
				setConfig({
					...configRef.current,
					method: 'dimensions' as const,
					width: dims.width,
					height: dims.height,
				});
			}
		},
		[items, setConfig, perImageDims],
	);

	const handleVisualResize = useCallback(
		(width: number, height: number, cropX: number, cropY: number) => {
			setConfig({ ...configRef.current, method: 'dimensions' as const, width, height });
			// Persist per-image dimensions + crop so switching images preserves adjustments
			const item = itemsRef.current[clampedIdx];
			if (item) setPerImageDims(item.id, width, height, cropX, cropY);
		},
		[setConfig, clampedIdx, setPerImageDims],
	);

	// When user changes config from the sidebar (presets, method, etc.),
	// clear all per-image overrides so the new config takes effect.
	const handleSidebarConfigChange = useCallback(
		(newConfig: typeof config) => {
			setConfig(newConfig);
			clearAllPerImageDims();
		},
		[setConfig, clearAllPerImageDims],
	);

	const handleResetConfig = useCallback(() => {
		resetConfig();
		clearAllPerImageDims();
	}, [resetConfig, clearAllPerImageDims]);

	return (
		<div className="bg-background text-foreground min-h-screen">
			<ResizerHeader />

			<main className="mx-auto max-w-6xl px-3 py-6 pb-24 sm:px-4 sm:py-8 lg:pb-8">
				{/* Hero */}
				<ToolPageHero
					title="Image Resizer"
					subtitle="Resize images to exact dimensions, percentages, or social media presets. Everything runs locally — your images never leave your device."
					metaLine="Social Presets · Batch Resize · High Quality"
				/>

				{/* 3-Step Guide */}
				{!hasItems && <StepGuide steps={STEPS} className="mb-8" />}

				{/* Main Layout: on mobile Upload -> Settings (collapsible) -> Results; on lg+ Upload/Results left, sticky Settings right */}
				<div
					className={`flex flex-col gap-4 lg:gap-6 ${
						hasItems ? 'lg:grid lg:grid-cols-[1fr_320px] lg:grid-rows-[auto_1fr]' : ''
					}`}
				>
					{/* Upload + Visual Resizer trigger */}
					<div className="min-w-0 space-y-4 lg:col-start-1 lg:row-start-1 lg:space-y-5">
						<FileUploader
							onFilesSelect={addFiles}
							disabled={isProcessing}
							multiple
							title="Drop images here or click to browse"
							subtitle="Supports JPEG, PNG, WebP — batch upload supported"
							formats={SUPPORTED_FORMATS}
						/>

						{/* Visual resize — available via Expand overlay */}
						{hasItems && sourceWidth > 0 && (
							<motion.button
								type="button"
								initial={{ opacity: 0, y: 8 }}
								animate={{ opacity: 1, y: 0 }}
								onClick={() => setModalOpen(true)}
								className="border-border bg-surface hover:border-accent/30 hover:bg-elevated group flex min-h-11 w-full items-center gap-3 rounded-xl border px-4 py-3 transition-all"
							>
								<div className="bg-accent/10 group-hover:bg-accent/15 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors">
									<svg
										className="text-accent-text h-4.5 w-4.5"
										fill="none"
										viewBox="0 0 24 24"
										stroke="currentColor"
										strokeWidth={2}
									>
										<path
											strokeLinecap="round"
											strokeLinejoin="round"
											d="M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15"
										/>
									</svg>
								</div>
								<div className="min-w-0 flex-1 text-left">
									<span className="text-foreground group-hover:text-accent-text text-sm font-medium transition-colors">
										Open Visual Resizer
									</span>
									<p className="text-muted mt-0.5 text-[10px]">
										Drag handles, zoom, pan &mdash; interactive resize with
										preview
									</p>
								</div>
								<svg
									className="text-muted group-hover:text-accent-text h-4 w-4 shrink-0 transition-colors"
									fill="none"
									viewBox="0 0 24 24"
									stroke="currentColor"
									strokeWidth={2}
								>
									<path
										strokeLinecap="round"
										strokeLinejoin="round"
										d="M13.5 4.5L21 12m0 0l-7.5 7.5M21 12H3"
									/>
								</svg>
							</motion.button>
						)}

						{/* Fullscreen overlay modal */}
						<VisualResizerModal
							open={modalOpen}
							onClose={() => setModalOpen(false)}
							items={items}
							selectedIndex={clampedIdx}
							onSelectIndex={handleSelectImage}
							config={config}
							onResize={handleVisualResize}
							disabled={isProcessing}
							perImageDims={perImageDims}
							viewStateCache={viewStateCache}
						/>
					</div>

					{/* Settings panel — collapsible card above results on mobile, sticky sidebar on lg+ */}
					{hasItems && (
						<motion.div
							initial={{ opacity: 0, y: 10 }}
							animate={{ opacity: 1, y: 0 }}
							className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-stretch"
						>
							<div className="glass-panel p-4 sm:p-5 lg:sticky lg:top-20">
								{/* Mobile collapsible header */}
								<button
									type="button"
									aria-label="Toggle resize settings"
									onClick={() => setMobileSettingsOpen((prev) => !prev)}
									aria-expanded={mobileSettingsOpen}
									aria-controls="resize-settings-panel"
									className="flex min-h-11 w-full items-center justify-between gap-2 text-left lg:hidden"
								>
									<div className="flex min-w-0 items-center gap-2">
										<svg
											className="text-accent-text h-4 w-4 shrink-0"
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
										<div className="min-w-0">
											<span className="text-foreground block text-sm font-medium">
												Resize Settings
											</span>
											<span className="text-muted block truncate font-mono text-[11px]">
												{settingsSummary}
											</span>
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
										>
											<path
												strokeLinecap="round"
												strokeLinejoin="round"
												d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4"
											/>
										</svg>
										Resize Settings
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
									id="resize-settings-panel"
									className={`${
										mobileSettingsOpen
											? 'border-border mt-4 block border-t pt-4'
											: 'hidden'
									} lg:mt-0 lg:block lg:border-t-0 lg:pt-0`}
								>
									<ResizeControls
										config={config}
										onChange={handleSidebarConfigChange}
										onReset={handleResetConfig}
										disabled={isProcessing}
										sourceWidth={sourceWidth}
										sourceHeight={sourceHeight}
									/>
								</div>
							</div>
						</motion.div>
					)}

					{/* Action bar + Results + Summary */}
					{hasItems && (
						<div className="min-w-0 space-y-4 lg:col-start-1 lg:row-start-2 lg:space-y-5">
							{/* Action bar */}
							<div className="flex items-start justify-between gap-2">
								<div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
									{pendingCount > 0 && (
										<button
											type="button"
											onClick={resizeAll}
											disabled={isProcessing}
											className="btn-primary hidden min-h-11 px-4 py-2 text-sm sm:min-h-0 lg:inline-flex lg:items-center lg:gap-2"
										>
											{isProcessing ? (
												<span className="flex items-center gap-2">
													<svg
														className="h-4 w-4 animate-spin"
														fill="none"
														viewBox="0 0 24 24"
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
													Resizing...
												</span>
											) : (
												`Resize All (${pendingCount})`
											)}
										</button>
									)}
									{pendingCount > 0 && (
										<span className="text-muted text-xs lg:hidden">
											{pendingCount} queued &middot;{' '}
											{FORMAT_LABELS[config.outputFormat]}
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
													onClick={handleShareAll}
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
													fullWidth={false}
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

							{/* Share feedback banner */}
							<FeedbackBanner
								feedback={shareFeedback}
								onDismiss={clearShareFeedback}
							/>

							<ResizeResults
								items={items}
								onRemove={removeItem}
								onDownload={downloadOne}
								onShare={handleShareOne}
								canShare={canShare}
								onResize={resizeOne}
								onRetry={retryOne}
								onCancel={cancelOne}
								getOutputDimensions={getOutputDimensions}
							/>

							{/* Resize Summary Stats */}
							{stats.doneCount > 0 && (
								<ResizeSummary stats={stats} totalCount={items.length} />
							)}
						</div>
					)}
				</div>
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
								onClick={resizeAll}
								disabled={isProcessing}
								className="btn-primary min-h-11 flex-1 rounded-xl px-4 py-2.5 text-sm font-medium"
							>
								Resize All ({pendingCount})
							</button>
						) : doneCount > 0 ? (
							<>
								<div className="flex-1">
									<ShareButton
										onClick={handleShareAll}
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

// ── Extracted memoized sub-components ─────────────────────────────────────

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

const ResizeSummary = memo(function ResizeSummary({ stats, totalCount }: ResizeSummaryProps) {
	return (
		<motion.div
			initial={{ opacity: 0, y: 10 }}
			animate={{ opacity: 1, y: 0 }}
			className="glass border-l-accent/40 rounded-xl border-l-2 p-4"
		>
			<div className="mb-3 flex flex-wrap items-center justify-between gap-1.5">
				<span className="text-foreground flex items-center gap-2 text-sm font-medium">
					<svg
						className="text-accent-text h-3.5 w-3.5 shrink-0"
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
						strokeWidth={2}
					>
						<path
							strokeLinecap="round"
							strokeLinejoin="round"
							d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z"
						/>
					</svg>
					Resize Summary
				</span>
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

			{stats.doneCount > 0 && (
				<div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/5">
					<motion.div
						className="from-accent h-full rounded-full bg-linear-to-r to-green-400"
						initial={{ width: 0 }}
						animate={{ width: `${(stats.doneCount / totalCount) * 100}%` }}
						transition={{ duration: 0.5 }}
					/>
				</div>
			)}
		</motion.div>
	);
});
