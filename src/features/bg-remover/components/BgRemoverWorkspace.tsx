'use client';

import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { AnimatePresence } from 'motion/react';

import { Header } from '@/features/bg-remover/components/Header';
import { ModeBar } from '@/features/bg-remover/components/ModeBar';
import { ModePicker } from '@/features/bg-remover/components/ModePicker';
import { ImageUploader } from '@/features/bg-remover/components/ImageUploader';
import { CompareSlider } from '@/features/bg-remover/components/CompareSlider';
import { ProcessingOverlay } from '@/features/bg-remover/components/ProcessingOverlay';
import { ImageInfoBar } from '@/features/bg-remover/components/ImageInfoBar';
import { EdgeRefinementPanel } from '@/features/bg-remover/components/EdgeRefinementPanel';
import { EditorToolbar } from '@/features/bg-remover/components/EditorToolbar';
import { HistoryPanel } from '@/features/bg-remover/components/HistoryPanel';
import { CancelButton } from '@/components/CancelButton';
import { FeedbackBanner } from '@/components';

import { useBackgroundRemoval } from '@/features/bg-remover/hooks/useBackgroundRemoval';
import { useBgRefinement } from '@/features/bg-remover/hooks/useBgRefinement';
import { useImageEditor } from '@/features/bg-remover/hooks/useImageEditor';
import { useHistory } from '@/features/bg-remover/hooks/useHistory';
import { useSession } from '@/features/bg-remover/hooks/useSession';
import { usePersistedConfig } from '@/hooks/usePersistedConfig';
import { useCanShareFiles } from '@/hooks/useCanShareFiles';

import {
	BG_REMOVER_EXPORT_STORAGE_KEY,
	BG_REMOVER_MODE_STORAGE_KEY,
	BG_REMOVER_PROCESSING_STORAGE_KEY,
	DEFAULT_BG_EXPORT_PREFS,
	DEFAULT_BG_MODE_PREFS,
	DEFAULT_BG_PROCESSING_PREFS,
	DEFAULT_EDITOR_STATE,
	DEFAULT_IMAGE_INFO,
	sanitizeBgExportPrefs,
	type BgExportPrefs,
	type BgModePrefs,
	type BgProcessingPrefs,
	type DeviceType,
	type EditorState,
	type HistoryItem,
	type ImageInfo,
	type PreviewBackdrop,
	type RemovalMode,
	type RgbaBuffer,
} from '@/features/bg-remover/types';
import {
	migrateLegacyMode,
	sanitizeBgModePrefs,
	sanitizeBgProcessingPrefs,
} from '@/features/bg-remover/lib/bgRemoverUtils';
import {
	fileToDataUrl,
	loadImage,
	getImageInfo,
	generateId,
	estimateDataUrlSize,
} from '@/lib/imageUtils';
import { shareBlob, type ShareResult } from '@/lib/shareUtils';
import {
	applyEdits,
	downloadImage,
	prepareExportBlob,
} from '@/features/bg-remover/lib/editorCanvas';

const DESKTOP_SHARE_HINT =
	'Direct sharing works on mobile (Android/iOS) over HTTPS — use Download here on PC.';

export function BgRemoverWorkspace() {
	const {
		config: modePrefs,
		setConfig: setModePrefs,
		isHydrated: modePrefsHydrated,
	} = usePersistedConfig<BgModePrefs>(
		BG_REMOVER_MODE_STORAGE_KEY,
		DEFAULT_BG_MODE_PREFS,
		sanitizeBgModePrefs,
	);
	const device = modePrefs.device;
	const model = modePrefs.mode;
	const setDevice = useCallback(
		(nextDevice: DeviceType) => setModePrefs((prev) => ({ ...prev, device: nextDevice })),
		[setModePrefs],
	);
	const setModel = useCallback(
		(nextMode: RemovalMode) => setModePrefs((prev) => ({ ...prev, mode: nextMode })),
		[setModePrefs],
	);

	const [originalImage, setOriginalImage] = useState<string | null>(null);
	const [processedImage, setProcessedImage] = useState<string | null>(null);
	const [finalImage, setFinalImage] = useState<string | null>(null);
	const [imageInfo, setImageInfo] = useState<ImageInfo>(DEFAULT_IMAGE_INFO);
	const [shareFeedback, setShareFeedback] = useState<{
		type: 'success' | 'error' | 'info';
		text: string;
	} | null>(null);
	const feedbackTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);

	useEffect(() => () => clearTimeout(feedbackTimerRef.current), []);

	const canShare = useCanShareFiles();
	const {
		config: exportPrefs,
		setConfig: setExportPrefs,
		resetConfig: resetExportPrefs,
		isHydrated: exportPrefsHydrated,
	} = usePersistedConfig<BgExportPrefs>(
		BG_REMOVER_EXPORT_STORAGE_KEY,
		DEFAULT_BG_EXPORT_PREFS,
		sanitizeBgExportPrefs,
	);
	const {
		config: processingPrefs,
		setConfig: setProcessingPrefs,
		resetConfig: resetProcessingPrefs,
	} = usePersistedConfig<BgProcessingPrefs>(
		BG_REMOVER_PROCESSING_STORAGE_KEY,
		DEFAULT_BG_PROCESSING_PREFS,
		sanitizeBgProcessingPrefs,
	);

	const {
		processImage,
		refineFromBase,
		recomputeClassic,
		recomputeSoftAlpha,
		runMagicWand,
		cachedModes,
		webGpuStatus,
		lastAutoDecision,
		lastResolvedMode,
		lastExecutionProvider,
		lastWebGpuError,
		lastError,
		clearAutoDecision,
		progressStore,
		isProcessing,
		cancel,
	} = useBackgroundRemoval();
	const refinement = useBgRefinement({
		model,
		resolvedMode: lastResolvedMode,
		processingPrefs,
		setProcessingPrefs,
		refineFromBase,
		recomputeClassic,
		recomputeSoftAlpha,
		runMagicWand,
		onRefinedImage: setProcessedImage,
	});
	const { state, updateState, initializeFromImage, setScale, resetState, currentScale } =
		useImageEditor();
	const {
		history,
		addToHistory,
		removeFromHistory,
		clearHistory,
		isLoaded: historyLoaded,
	} = useHistory();
	const { saveSession, isLoaded: sessionLoaded } = useSession();

	const hasImage = Boolean(originalImage && processedImage);
	const outputWidth = state.compressionEnabled
		? Math.round((state.width || state.originalWidth) * state.compressionScale)
		: state.width || state.originalWidth;
	const outputHeight = state.compressionEnabled
		? Math.round((state.height || state.originalHeight) * state.compressionScale)
		: state.height || state.originalHeight;
	const estimatedSize = useMemo(
		() => (finalImage ? estimateDataUrlSize(finalImage) : 0),
		[finalImage],
	);
	const handleBackdropChange = useCallback(
		(previewBackdrop: PreviewBackdrop) =>
			setProcessingPrefs((prev) => ({ ...prev, previewBackdrop })),
		[setProcessingPrefs],
	);

	const exportPrefsRestoredRef = useRef(false);
	useEffect(() => {
		if (!exportPrefsHydrated || exportPrefsRestoredRef.current) return;
		exportPrefsRestoredRef.current = true;
		if (!originalImage) updateState(exportPrefs);
	}, [exportPrefsHydrated, exportPrefs, originalImage, updateState]);

	const handleUpdateState = useCallback(
		(updates: Partial<EditorState>) => {
			updateState(updates);
			const prefPatch: Partial<BgExportPrefs> = {};
			if (updates.outputFormat !== undefined) prefPatch.outputFormat = updates.outputFormat;
			if (updates.outputQuality !== undefined)
				prefPatch.outputQuality = updates.outputQuality;
			if (updates.backgroundType !== undefined && updates.backgroundType !== 'image') {
				prefPatch.backgroundType = updates.backgroundType;
			}
			if (updates.backgroundColor !== undefined) {
				prefPatch.backgroundColor = updates.backgroundColor;
			}
			if (updates.backgroundBlur !== undefined)
				prefPatch.backgroundBlur = updates.backgroundBlur;
			if (Object.keys(prefPatch).length > 0)
				setExportPrefs((prev) => ({ ...prev, ...prefPatch }));
		},
		[setExportPrefs, updateState],
	);

	const handleBackgroundImageSelect = useCallback(
		async (file: File) => {
			const dataUrl = await fileToDataUrl(file);
			updateState({ backgroundType: 'image', backgroundImage: dataUrl });
		},
		[updateState],
	);

	const showShareFeedback = useCallback((result: ShareResult) => {
		clearTimeout(feedbackTimerRef.current);
		if (result.status === 'aborted') {
			setShareFeedback(null);
			return;
		}
		const text =
			result.status === 'shared'
				? 'Opened share sheet.'
				: result.status === 'blocked'
					? result.message || 'Tap Share again to open the share sheet.'
					: result.status === 'unsupported'
						? DESKTOP_SHARE_HINT
						: result.message || 'Could not share image.';
		setShareFeedback({
			type:
				result.status === 'shared'
					? 'success'
					: result.status === 'error'
						? 'error'
						: 'info',
			text,
		});
		feedbackTimerRef.current = setTimeout(() => setShareFeedback(null), 4000);
	}, []);

	const clearShareFeedback = useCallback(() => {
		clearTimeout(feedbackTimerRef.current);
		setShareFeedback(null);
	}, []);

	useEffect(() => {
		if (!processedImage || !originalImage || !state.width || !state.height) return;
		let cancelled = false;
		applyEdits(processedImage, originalImage, state).then((result) => {
			if (!cancelled) setFinalImage(result);
		});
		return () => {
			cancelled = true;
		};
	}, [processedImage, originalImage, state]);

	const commitRemovalResult = useCallback(
		async (
			sourceDataUrl: string,
			result: { dataUrl: string; baseMask: RgbaBuffer; originalRgba: RgbaBuffer },
			info: ImageInfo,
			editorState: EditorState,
			recordHistory: boolean,
		) => {
			refinement.attachBuffers(result.baseMask, result.originalRgba);
			setProcessedImage(result.dataUrl);
			setFinalImage(result.dataUrl);
			await saveSession({
				originalImage: sourceDataUrl,
				processedImage: result.dataUrl,
				finalImage: result.dataUrl,
				device,
				model,
				imageInfo: info,
				editorState,
			});
			if (recordHistory) {
				await addToHistory({
					id: generateId(),
					originalImage: sourceDataUrl,
					processedImage: result.dataUrl,
					model,
					device,
					timestamp: Date.now(),
					editorState,
					imageInfo: info,
				});
			}
		},
		[addToHistory, device, model, refinement, saveSession],
	);

	const prevDeviceRef = useRef<DeviceType | null>(null);
	const prevModelRef = useRef<RemovalMode | null>(null);
	useEffect(() => {
		if (!originalImage || !sessionLoaded || !modePrefsHydrated || isProcessing) return;
		if (prevDeviceRef.current === null || prevModelRef.current === null) {
			prevDeviceRef.current = device;
			prevModelRef.current = model;
			return;
		}
		if (prevDeviceRef.current !== device || prevModelRef.current !== model) {
			prevDeviceRef.current = device;
			prevModelRef.current = model;
			void processImage(originalImage, device, model, originalImage, {
				classic: processingPrefs.classic,
				softAlpha: processingPrefs.softAlpha,
				refinement: processingPrefs.refinement,
			}).then(async (result) => {
				if (result)
					await commitRemovalResult(originalImage, result, imageInfo, state, false);
			});
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [device, model, originalImage, sessionLoaded, modePrefsHydrated, isProcessing]);

	const handleImageSelect = useCallback(
		async (file: File) => {
			const dataUrl = await fileToDataUrl(file);
			const img = await loadImage(dataUrl);
			const info = { ...getImageInfo(file), width: img.width, height: img.height };
			const nextEditorState: EditorState = {
				...DEFAULT_EDITOR_STATE,
				...exportPrefs,
				width: img.width,
				height: img.height,
				originalWidth: img.width,
				originalHeight: img.height,
				cropWidth: img.width,
				cropHeight: img.height,
			};
			setOriginalImage(dataUrl);
			setImageInfo(info);
			refinement.setActiveTool('none');
			initializeFromImage(img.width, img.height, exportPrefs);
			prevDeviceRef.current = device;
			prevModelRef.current = model;

			const result = await processImage(dataUrl, device, model, dataUrl, {
				classic: processingPrefs.classic,
				softAlpha: processingPrefs.softAlpha,
				refinement: processingPrefs.refinement,
			});
			if (result) await commitRemovalResult(dataUrl, result, info, nextEditorState, true);
		},
		[
			commitRemovalResult,
			device,
			exportPrefs,
			initializeFromImage,
			model,
			processImage,
			processingPrefs,
			refinement,
		],
	);

	const handleDownload = useCallback(() => {
		if (!finalImage) return;
		downloadImage(finalImage, state.outputFormat, imageInfo.fileName);
	}, [finalImage, imageInfo.fileName, state.outputFormat]);

	const handleShare = useCallback(async () => {
		if (!finalImage) return;
		try {
			const { blob, fileName, mimeType } = prepareExportBlob(
				finalImage,
				state.outputFormat,
				imageInfo.fileName,
			);
			const result = await shareBlob(blob, fileName, mimeType, 'PicEdit Background Removed');
			showShareFeedback(result);
		} catch {
			showShareFeedback({ status: 'error', message: 'Could not prepare image for sharing.' });
		}
	}, [finalImage, imageInfo.fileName, showShareFeedback, state.outputFormat]);

	const handleResetDefaults = useCallback(() => {
		resetExportPrefs();
		resetProcessingPrefs();
		resetState();
	}, [resetExportPrefs, resetProcessingPrefs, resetState]);

	const handleHistorySelect = useCallback(
		(item: HistoryItem) => {
			refinement.clearBuffers();
			clearAutoDecision();
			setOriginalImage(item.originalImage);
			setProcessedImage(item.processedImage);
			setFinalImage(item.processedImage);
			const nextModel = migrateLegacyMode(item.model) ?? 'auto';
			setDevice(item.device);
			setModel(nextModel);
			setImageInfo(item.imageInfo);
			updateState(item.editorState);
			void saveSession({
				originalImage: item.originalImage,
				processedImage: item.processedImage,
				finalImage: item.processedImage,
				device: item.device,
				model: nextModel,
				imageInfo: item.imageInfo,
				editorState: item.editorState,
			});
		},
		[clearAutoDecision, refinement, saveSession, setDevice, setModel, updateState],
	);

	const handleNewImage = useCallback(() => {
		refinement.clearBuffers();
		clearAutoDecision();
		setOriginalImage(null);
		setProcessedImage(null);
		setFinalImage(null);
		setImageInfo(DEFAULT_IMAGE_INFO);
	}, [clearAutoDecision, refinement]);

	const handleRetry = useCallback(async () => {
		if (!originalImage || isProcessing) return;
		const result = await processImage(originalImage, device, model, originalImage, {
			classic: processingPrefs.classic,
			softAlpha: processingPrefs.softAlpha,
			refinement: processingPrefs.refinement,
		});
		if (result) await commitRemovalResult(originalImage, result, imageInfo, state, false);
	}, [
		commitRemovalResult,
		device,
		imageInfo,
		isProcessing,
		model,
		originalImage,
		processImage,
		processingPrefs,
		state,
	]);

	return (
		<div className="bg-background text-foreground min-h-screen">
			<Header />

			<main className="mx-auto max-w-7xl px-4 py-6">
				{!hasImage ? (
					<div className="mx-auto max-w-2xl space-y-4">
						<ModePicker
							mode={model}
							onModeChange={setModel}
							device={device}
							onDeviceChange={setDevice}
							cachedModes={cachedModes}
							webGpuStatus={webGpuStatus}
							disabled={isProcessing}
						/>
						<ImageUploader
							onImageSelect={handleImageSelect}
							onCancel={cancel}
							disabled={isProcessing}
							isProcessing={isProcessing}
							progressStore={progressStore}
						/>
						{historyLoaded && (
							<HistoryPanel
								history={history}
								onSelect={handleHistorySelect}
								onRemove={removeFromHistory}
								onClear={clearHistory}
							/>
						)}
					</div>
				) : (
					<div className="space-y-4">
						<FeedbackBanner
							feedback={
								shareFeedback ??
								(lastError ? { type: 'error', text: lastError } : null)
							}
							onDismiss={shareFeedback ? clearShareFeedback : clearAutoDecision}
						/>
						<ModeBar
							mode={model}
							onModeChange={setModel}
							device={device}
							onDeviceChange={setDevice}
							cachedModes={cachedModes}
							webGpuStatus={webGpuStatus}
							executionProvider={lastExecutionProvider}
							webGpuFallbackReason={lastWebGpuError}
							autoDecision={lastAutoDecision}
							disabled={isProcessing}
						/>
						<div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
							<div className="bg-surface border-border relative overflow-hidden rounded-2xl border lg:sticky lg:top-20">
								<AnimatePresence>
									{isProcessing && (
										<ProcessingOverlay
											progressStore={progressStore}
											executionProvider={lastExecutionProvider}
											onCancel={cancel}
										/>
									)}
								</AnimatePresence>

								<CompareSlider
									originalImage={originalImage!}
									processedImage={finalImage || processedImage!}
									backdrop={processingPrefs.previewBackdrop}
									onBackdropChange={handleBackdropChange}
									activeTool={refinement.activeTool}
									brushSize={refinement.brushSize}
									onBrushStart={refinement.startStroke}
									onBrushPoint={refinement.handleBrushPoint}
									onBrushEnd={refinement.handleBrushEnd}
									onWandClick={refinement.handleWandClick}
								/>

								<ImageInfoBar
									outputWidth={outputWidth}
									outputHeight={outputHeight}
									fileSize={imageInfo.fileSize}
									fileName={imageInfo.fileName}
									estimatedSize={estimatedSize}
									onNewImage={handleNewImage}
								/>

								{!isProcessing ? (
									<div className="bg-elevated border-border flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5">
										<button
											type="button"
											onClick={handleRetry}
											disabled={isProcessing}
											className="border-accent/30 bg-accent-soft text-accent-text hover:bg-accent/20 inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9"
										>
											<svg
												className="h-3.5 w-3.5 shrink-0"
												fill="none"
												stroke="currentColor"
												viewBox="0 0 24 24"
												aria-hidden="true"
											>
												<path
													strokeLinecap="round"
													strokeLinejoin="round"
													strokeWidth={2}
													d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
												/>
											</svg>
											<span>Re-process</span>
										</button>
										<span className="text-muted text-xs">
											Re-run with current mode & settings
										</span>
									</div>
								) : (
									<div className="bg-elevated border-border flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5">
										<CancelButton onClick={cancel} label="Cancel" size="md" />
										<span className="text-muted text-xs">
											Stop current processing
										</span>
									</div>
								)}
							</div>

							<div className="space-y-4 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto lg:pr-1">
								<EdgeRefinementPanel
									mode={model}
									resolvedMode={lastResolvedMode}
									hasRawBuffers={refinement.hasRawBuffers}
									isRefining={refinement.isRefining}
									disabled={isProcessing}
									classic={processingPrefs.classic}
									onClassicChange={refinement.handleClassicChange}
									softAlpha={processingPrefs.softAlpha}
									onSoftAlphaChange={refinement.handleSoftAlphaChange}
									refinement={processingPrefs.refinement}
									onRefinementChange={refinement.handleRefinementChange}
									wand={processingPrefs.wand}
									onWandChange={refinement.handleWandChange}
									activeTool={refinement.activeTool}
									onToolChange={refinement.setActiveTool}
									brushSize={refinement.brushSize}
									onBrushSizeChange={refinement.setBrushSize}
									canUndoLocks={refinement.canUndoLocks}
									hasLocks={refinement.hasLocks}
									onUndoLocks={refinement.handleUndoLocks}
									onResetLocks={refinement.handleResetLocks}
									onResetDefaults={refinement.handleResetDefaults}
								/>
								<EditorToolbar
									state={state}
									updateState={handleUpdateState}
									onBackgroundImageSelect={handleBackgroundImageSelect}
									setScale={setScale}
									currentScale={currentScale}
									estimatedSize={estimatedSize}
									onDownload={handleDownload}
									onShare={handleShare}
									canShare={canShare}
									onReset={handleResetDefaults}
									isHydrated={exportPrefsHydrated}
									isProcessing={isProcessing}
								/>
							</div>
						</div>
					</div>
				)}
			</main>
		</div>
	);
}
