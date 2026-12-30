'use client';

import { useCallback, useState, useMemo, useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import { ResizerHeader } from '@/features/img-resizer/components/ResizerHeader';
import { ResizeControls } from '@/features/img-resizer/components/ResizeControls';
import { ResizeResults } from '@/features/img-resizer/components/ResizeResults';
import { MultiPackPreview } from '@/features/img-resizer/components/MultiPackPreview';
import { CarouselSlicerPreview } from '@/features/img-resizer/components/CarouselSlicerPreview';
import { VisualResizerModal } from '@/features/img-resizer/components/visual-resizer/VisualResizerModal';
import type { ViewStateCache } from '@/features/img-resizer/components/visual-resizer/utils/types';
import {
	RESIZE_PRESETS,
	type CropRect,
	type FocalPoint,
	type ResizerConfig,
} from '@/features/img-resizer/types';
import { shouldClearManualCrops } from '@/features/img-resizer/lib/resizeUtils';
import {
	ResizerDesktopActions,
	ResizerMobileBottomBar,
	ResizeSummary,
} from '@/features/img-resizer/components/ResizerActionBars';
import { FileUploader } from '@/components/FileUploader';
import { FeedbackBanner, StepGuide, ToolPageHero } from '@/components';
import { useResize } from '@/features/img-resizer/hooks/useResize';
import { usePackAndCarousel } from '@/features/img-resizer/hooks/usePackAndCarousel';
import type { ShareResult } from '@/lib/shareUtils';

const DESKTOP_SHARE_HINT =
	'Direct sharing works on mobile (Android/iOS) over HTTPS — use Download here on PC.';

const SUPPORTED_FORMATS: string[] = ['JPEG', 'PNG', 'WebP'];

const FORMAT_LABELS: Record<ResizerConfig['outputFormat'], string> = {
	preserve: 'Original',
	jpeg: 'JPEG',
	png: 'PNG',
	webp: 'WebP',
};

function formatSettingsSummary(config: ResizerConfig): string {
	let sizePart: string;
	if (config.method === 'percentage') sizePart = `${config.percentage}%`;
	else if (config.method === 'pack') sizePart = `Pack: ${config.packId}`;
	else if (config.method === 'carousel') sizePart = `${config.carouselSlides} slides`;
	else if (config.method === 'preset') {
		const preset = RESIZE_PRESETS.find((p) => p.id === config.presetId);
		sizePart = preset ? `${preset.width}×${preset.height}` : 'Preset';
	} else {
		sizePart = `${config.width}×${config.height}`;
	}
	const parts = [sizePart, FORMAT_LABELS[config.outputFormat]];
	if (config.outputFormat !== 'png') parts.push(`${Math.round(config.quality * 100)}%`);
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
		setFocalPoint,
		clearAllPerImageDims,
	} = useResize();

	const hasItems = items.length > 0;
	const [mobileSettingsOpen, setMobileSettingsOpen] = useState(false);
	const [shareFeedback, setShareFeedback] = useState<{
		type: 'success' | 'error' | 'info';
		text: string;
	} | null>(null);
	const [selectedVisualIdx, setSelectedVisualIdx] = useState(0);
	const [modalOpen, setModalOpen] = useState(false);
	const [viewStateCache] = useState<ViewStateCache>(() => new Map());

	const feedbackTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
	const itemsRef = useRef(items);
	const configRef = useRef(config);
	const perImageDimsRef = useRef(perImageDims);

	useEffect(() => {
		itemsRef.current = items;
		configRef.current = config;
		perImageDimsRef.current = perImageDims;
	}, [items, config, perImageDims]);
	useEffect(() => () => clearTimeout(feedbackTimerRef.current), []);

	const clampedIdx = hasItems ? Math.min(selectedVisualIdx, items.length - 1) : 0;
	const currentItem = items[clampedIdx];
	const sourceWidth = currentItem?.originalWidth || 0;
	const sourceHeight = currentItem?.originalHeight || 0;

	const getItemById = useCallback(
		(id?: string) => {
			const list = itemsRef.current;
			if (!id) return list[Math.min(selectedVisualIdx, Math.max(0, list.length - 1))];
			return list.find((i) => i.id === id);
		},
		[selectedVisualIdx],
	);
	const getFocalPoint = useCallback(
		(id: string) => perImageDimsRef.current.get(id)?.focalPoint,
		[],
	);

	const pack = usePackAndCarousel({ configRef, getItem: getItemById, getFocalPoint });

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
			setShareFeedback({ type: 'error', text: result.message || 'Could not share image.' });
		}
		feedbackTimerRef.current = setTimeout(() => setShareFeedback(null), 4000);
	}, []);

	const clearShareFeedback = useCallback(() => {
		clearTimeout(feedbackTimerRef.current);
		setShareFeedback(null);
	}, []);

	const handleShareOne = useCallback(
		async (id: string) => showShareFeedback(await shareOne(id)),
		[shareOne, showShareFeedback],
	);
	const handleShareAll = useCallback(
		async () => showShareFeedback(await shareAll()),
		[shareAll, showShareFeedback],
	);

	const handleVisualResize = useCallback(
		(width: number, height: number, crop?: CropRect, focalPoint?: FocalPoint) => {
			const item = itemsRef.current[clampedIdx];
			if (item) setPerImageDims(item.id, width, height, crop, focalPoint);
		},
		[clampedIdx, setPerImageDims],
	);

	const handleFocalChange = useCallback(
		(focal: FocalPoint | null) => {
			const item = itemsRef.current[clampedIdx];
			if (item) setFocalPoint(item.id, focal);
		},
		[clampedIdx, setFocalPoint],
	);

	// Fix #3: NEVER wipe manual crops on non-geometry sidebar tweaks
	// (quality, outputFormat, filter, autoSharpen, filenameTemplate, targetMin/MaxKB, fillColor).
	const handleSidebarConfigChange = useCallback(
		(newConfig: ResizerConfig) => {
			const prev = configRef.current;
			setConfig(newConfig);
			if (shouldClearManualCrops(prev, newConfig)) {
				clearAllPerImageDims(true);
			}
		},
		[setConfig, clearAllPerImageDims],
	);

	const handleResetConfig = useCallback(() => {
		resetConfig();
		clearAllPerImageDims(false);
		pack.clearPack();
		pack.clearCarousel();
	}, [resetConfig, clearAllPerImageDims, pack]);

	const settingsSummary = useMemo(() => formatSettingsSummary(config), [config]);

	const { doneCount, pendingCount, retryableCount } = useMemo(() => {
		let done = 0;
		let pending = 0;
		let retryable = 0;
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

	const isSpecialWorkflow = config.method === 'pack' || config.method === 'carousel';

	return (
		<div className="bg-background text-foreground min-h-screen">
			<ResizerHeader />

			<main className="mx-auto max-w-6xl px-3 py-6 pb-24 sm:px-4 sm:py-8 lg:pb-8">
				<ToolPageHero
					title="Image Resizer"
					subtitle="Resize with linear-light WASM kernels, 2026 social & ID/visa presets, smart auto-crop, seamless carousels, and multi-platform packs — 100% local."
					metaLine="Linear-Light WASM · Smart Auto-Crop · Target KB · Packs & Carousels"
				/>

				{!hasItems && <StepGuide steps={STEPS} className="mb-8" />}

				<div
					className={`flex flex-col gap-4 lg:gap-6 ${
						hasItems ? 'lg:grid lg:grid-cols-[1fr_328px] lg:grid-rows-[auto_1fr]' : ''
					}`}
				>
					<div className="min-w-0 space-y-4 lg:col-start-1 lg:row-start-1 lg:space-y-5">
						<FileUploader
							onFilesSelect={addFiles}
							disabled={isProcessing}
							multiple
							title="Drop images here or click to browse"
							subtitle="Supports JPEG, PNG, WebP — batch upload supported"
							formats={SUPPORTED_FORMATS}
						/>

						{hasItems && sourceWidth > 0 && (
							<button
								type="button"
								aria-label="Open Visual Resizer"
								onClick={() => setModalOpen(true)}
								className="border-border bg-surface hover:border-accent/30 hover:bg-elevated group flex min-h-11 w-full items-center gap-3 rounded-xl border px-4 py-3 transition-colors"
							>
								<div className="bg-accent/10 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg">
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
									<p className="text-muted mt-0.5 text-[11px]">
										Crop frame, safe-zone overlays, focal pin &amp; AI focus map
									</p>
								</div>
							</button>
						)}

						<VisualResizerModal
							open={modalOpen}
							onClose={() => setModalOpen(false)}
							items={items}
							selectedIndex={clampedIdx}
							onSelectIndex={setSelectedVisualIdx}
							config={config}
							onResize={handleVisualResize}
							onFocalChange={handleFocalChange}
							disabled={isProcessing}
							perImageDims={perImageDims}
							viewStateCache={viewStateCache}
						/>
					</div>

					{hasItems && (
						<motion.div
							initial={{ opacity: 0, y: 8 }}
							animate={{ opacity: 1, y: 0 }}
							className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-stretch"
						>
							<div className="glass-panel p-4 sm:p-5 lg:sticky lg:top-20">
								<button
									type="button"
									aria-label="Toggle resize settings"
									onClick={() => setMobileSettingsOpen((prev) => !prev)}
									aria-expanded={mobileSettingsOpen}
									aria-controls="resize-settings-panel"
									className="flex min-h-11 w-full items-center justify-between gap-2 text-left lg:hidden"
								>
									<div className="min-w-0">
										<span className="text-foreground block text-sm font-medium">
											Resize Settings
										</span>
										<span className="text-muted block truncate font-mono text-[11px]">
											{settingsSummary}
										</span>
									</div>
									<svg
										className={`text-muted h-4 w-4 shrink-0 transition-transform ${mobileSettingsOpen ? 'rotate-180' : ''}`}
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

								<div className="mb-4 hidden items-center justify-between gap-2 lg:flex">
									<h2 className="text-foreground text-sm font-medium">
										Resize Settings
									</h2>
									{isHydrated && (
										<span className="text-muted text-[11px]">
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

					{hasItems && (
						<div className="min-w-0 space-y-4 lg:col-start-1 lg:row-start-2 lg:space-y-5">
							<FeedbackBanner
								feedback={shareFeedback}
								onDismiss={clearShareFeedback}
							/>

							{config.method === 'pack' && currentItem && (
								<MultiPackPreview
									config={config}
									sourceFilename={currentItem.file.name}
									outputs={pack.packOutputs}
									busy={pack.packBusy}
									progress={pack.packProgress}
									error={pack.packError}
									canShare={canShare}
									onGenerate={() => void pack.generatePack(currentItem.id)}
									onDownloadZip={() => void pack.downloadPackZip()}
									onShare={() => void pack.sharePack().then(showShareFeedback)}
								/>
							)}

							{config.method === 'carousel' && currentItem && (
								<CarouselSlicerPreview
									config={config}
									sourceFilename={currentItem.file.name}
									outputs={pack.carouselOutputs}
									busy={pack.carouselBusy}
									progress={pack.carouselProgress}
									error={pack.carouselError}
									onGenerate={() => void pack.generateCarousel(currentItem.id)}
									onDownloadZip={() => void pack.downloadCarouselZip()}
									onShare={() =>
										void pack.shareCarousel().then(showShareFeedback)
									}
								/>
							)}

							{!isSpecialWorkflow && (
								<>
									<ResizerDesktopActions
										isProcessing={isProcessing}
										pendingCount={pendingCount}
										doneCount={doneCount}
										retryableCount={retryableCount}
										processingCount={processingIds.length}
										canShare={canShare}
										onResizeAll={resizeAll}
										onCancelAll={cancelAll}
										onRetryAll={retryAll}
										onDownloadAll={downloadAll}
										onShareAll={handleShareAll}
										onClearAll={() => {
											pack.clearPack();
											pack.clearCarousel();
											clearAll();
										}}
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

									{stats.doneCount > 0 && (
										<ResizeSummary stats={stats} totalCount={items.length} />
									)}
								</>
							)}
						</div>
					)}
				</div>
			</main>

			{hasItems && !isSpecialWorkflow && (
				<ResizerMobileBottomBar
					isProcessing={isProcessing}
					pendingCount={pendingCount}
					doneCount={doneCount}
					retryableCount={retryableCount}
					processingCount={processingIds.length}
					canShare={canShare}
					onResizeAll={resizeAll}
					onCancelAll={cancelAll}
					onRetryAll={retryAll}
					onDownloadAll={downloadAll}
					onShareAll={handleShareAll}
				/>
			)}
		</div>
	);
}
