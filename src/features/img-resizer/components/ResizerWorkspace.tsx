'use client';

import { useCallback, useState, useMemo, useEffect, useRef } from 'react';
import { ResizerHeader } from '@/features/img-resizer/components/ResizerHeader';
import { ResizeControls } from '@/features/img-resizer/components/ResizeControls';
import { ResizeResults } from '@/features/img-resizer/components/ResizeResults';
import { ResizerSettingsSidebar } from '@/features/img-resizer/components/ResizerSettingsSidebar';
import { MultiPackPreview } from '@/features/img-resizer/components/MultiPackPreview';
import { CarouselSlicerPreview } from '@/features/img-resizer/components/CarouselSlicerPreview';
import { VisualResizerModal } from '@/features/img-resizer/components/visual-resizer/VisualResizerModal';
import type { ViewStateCache } from '@/features/img-resizer/components/visual-resizer/utils/types';
import {
	DESKTOP_SHARE_HINT,
	formatSettingsSummary,
	RESIZER_STEPS,
	SUPPORTED_FORMATS,
} from '@/features/img-resizer/lib/resizerUiHelpers';
import {
	hasItemOverride,
	resolveItemResizerConfig,
	shouldClearManualCrops,
} from '@/features/img-resizer/lib/resizeUtils';
import {
	ResizerDesktopActions,
	ResizerMobileBottomBar,
	ResizeSummary,
} from '@/features/img-resizer/components/ResizerActionBars';
import { FileUploader } from '@/components/FileUploader';
import { FeedbackBanner, StepGuide, ToolPageHero } from '@/components';
import { useResize } from '@/features/img-resizer/hooks/useResize';
import { usePackAndCarousel } from '@/features/img-resizer/hooks/usePackAndCarousel';
import type { CropRect, FocalPoint, ResizerConfig } from '@/features/img-resizer/types';
import type { ShareResult } from '@/lib/shareUtils';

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
		perImageDims,
		setPerImageDims,
		setFocalPoint,
		clearAllPerImageDims,
		itemOverrides,
		selectedItemId,
		setSelectedItemId,
		setItemOverride,
		resetItemOverride,
		clearAllOverrides,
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
	const itemOverridesRef = useRef(itemOverrides);
	const selectedItemIdRef = useRef(selectedItemId);

	useEffect(() => {
		itemsRef.current = items;
		configRef.current = config;
		perImageDimsRef.current = perImageDims;
		itemOverridesRef.current = itemOverrides;
		selectedItemIdRef.current = selectedItemId;
	}, [items, config, perImageDims, itemOverrides, selectedItemId]);
	useEffect(() => () => clearTimeout(feedbackTimerRef.current), []);

	const clampedIdx = hasItems ? Math.min(selectedVisualIdx, items.length - 1) : 0;
	const currentItem = items[clampedIdx];
	const selectedItem = selectedItemId
		? (items.find((i) => i.id === selectedItemId) ?? null)
		: null;
	const editingConfig = selectedItem
		? resolveItemResizerConfig(config, itemOverrides.get(selectedItem.id))
		: config;
	const isEditingCustom = selectedItem
		? hasItemOverride(itemOverrides.get(selectedItem.id))
		: false;
	const visualItemConfig = currentItem
		? resolveItemResizerConfig(config, itemOverrides.get(currentItem.id))
		: config;

	const sourceWidth = (selectedItem ?? currentItem)?.originalWidth || 0;
	const sourceHeight = (selectedItem ?? currentItem)?.originalHeight || 0;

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

	const handleToggleVisualAspectLock = useCallback(() => {
		const item = itemsRef.current[clampedIdx];
		if (!item) return;
		const resolved = resolveItemResizerConfig(
			configRef.current,
			itemOverridesRef.current.get(item.id),
		);
		setItemOverride(item.id, { lockAspectRatio: !resolved.lockAspectRatio });
	}, [clampedIdx, setItemOverride]);

	const handleSelectItem = useCallback(
		(id: string) => {
			const isDeselect = selectedItemIdRef.current === id;
			setSelectedItemId(isDeselect ? null : id);
			if (!isDeselect) {
				const idx = itemsRef.current.findIndex((i) => i.id === id);
				if (idx >= 0) setSelectedVisualIdx(idx);
			}
		},
		[setSelectedItemId],
	);

	const handleOpenVisual = useCallback((id: string) => {
		const idx = itemsRef.current.findIndex((i) => i.id === id);
		if (idx >= 0) setSelectedVisualIdx(idx);
		setModalOpen(true);
	}, []);

	const handleSidebarConfigChange = useCallback(
		(newConfig: ResizerConfig) => {
			const activeId = selectedItemIdRef.current;
			if (activeId) {
				const prevResolved = resolveItemResizerConfig(
					configRef.current,
					itemOverridesRef.current.get(activeId),
				);
				const patch: Partial<ResizerConfig> = {};
				for (const key of Object.keys(newConfig) as (keyof ResizerConfig)[]) {
					if (!Object.is(newConfig[key], prevResolved[key])) {
						(patch as Record<string, unknown>)[key] = newConfig[key];
					}
				}
				if (Object.keys(patch).length > 0) setItemOverride(activeId, patch);
				return;
			}
			const prev = configRef.current;
			setConfig(newConfig);
			if (shouldClearManualCrops(prev, newConfig)) {
				const skipIds = new Set<string>(itemOverridesRef.current.keys());
				clearAllPerImageDims(true, skipIds);
			}
		},
		[setConfig, setItemOverride, clearAllPerImageDims],
	);

	const handleResetConfig = useCallback(() => {
		resetConfig();
		clearAllOverrides();
		clearAllPerImageDims(false);
		pack.clearPack();
		pack.clearCarousel();
	}, [resetConfig, clearAllOverrides, clearAllPerImageDims, pack]);

	const settingsSummary = useMemo(
		() => formatSettingsSummary(editingConfig, selectedItem?.file.name),
		[editingConfig, selectedItem],
	);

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

				{!hasItems && <StepGuide steps={RESIZER_STEPS} className="mb-8" />}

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

						{hasItems && (currentItem?.originalWidth ?? 0) > 0 && (
							<button
								type="button"
								aria-label="Open Visual Resizer"
								onClick={() => setModalOpen(true)}
								className="border-border bg-surface hover:border-accent/30 hover:bg-elevated group flex min-h-11 w-full items-center gap-3 rounded-xl border px-4 py-3 text-left transition-colors"
							>
								<div className="bg-accent/10 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg">
									<svg
										className="text-accent-text h-4.5 w-4.5"
										fill="none"
										viewBox="0 0 24 24"
										stroke="currentColor"
										strokeWidth={2}
										aria-hidden="true"
									>
										<path
											strokeLinecap="round"
											strokeLinejoin="round"
											d="M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15"
										/>
									</svg>
								</div>
								<div className="min-w-0 flex-1">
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
							config={visualItemConfig}
							onResize={handleVisualResize}
							onFocalChange={handleFocalChange}
							onToggleAspectLock={handleToggleVisualAspectLock}
							disabled={isProcessing}
							perImageDims={perImageDims}
							viewStateCache={viewStateCache}
						/>
					</div>

					{hasItems && (
						<ResizerSettingsSidebar
							title={selectedItem ? 'File Settings' : 'Resize Settings'}
							summary={settingsSummary}
							isHydrated={isHydrated && !selectedItem}
							isOpen={mobileSettingsOpen}
							onToggle={() => setMobileSettingsOpen((prev) => !prev)}
						>
							<ResizeControls
								config={editingConfig}
								onChange={handleSidebarConfigChange}
								onReset={handleResetConfig}
								disabled={isProcessing}
								sourceWidth={sourceWidth}
								sourceHeight={sourceHeight}
								editingFileName={selectedItem?.file.name}
								isCustomOverride={isEditingCustom}
								onUseGlobal={() => setSelectedItemId(null)}
								onResetItem={
									selectedItem
										? () => resetItemOverride(selectedItem.id)
										: undefined
								}
							/>
						</ResizerSettingsSidebar>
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
										globalConfig={config}
										itemOverrides={itemOverrides}
										perImageDims={perImageDims}
										selectedItemId={selectedItemId}
										onSelectItem={handleSelectItem}
										onOpenVisual={handleOpenVisual}
										onRemove={removeItem}
										onDownload={downloadOne}
										onShare={handleShareOne}
										canShare={canShare}
										onResize={resizeOne}
										onRetry={retryOne}
										onCancel={cancelOne}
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
