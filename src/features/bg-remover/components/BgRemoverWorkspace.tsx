'use client';

import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { AnimatePresence } from 'motion/react';

// Components
import { Header } from '@/features/bg-remover/components/Header';
import { ImageUploader } from '@/features/bg-remover/components/ImageUploader';
import { CompareSlider } from '@/features/bg-remover/components/CompareSlider';
import { ProcessingOverlay } from '@/features/bg-remover/components/ProcessingOverlay';
import { ImageInfoBar } from '@/features/bg-remover/components/ImageInfoBar';
import { EditorToolbar } from '@/features/bg-remover/components/EditorToolbar';
import { HistoryPanel } from '@/features/bg-remover/components/HistoryPanel';
import { RetryButton } from '@/components/RetryButton';
import { CancelButton } from '@/components/CancelButton';
import { FeedbackBanner } from '@/components';

// Hooks
import { useBackgroundRemoval } from '@/features/bg-remover/hooks/useBackgroundRemoval';
import { useImageEditor } from '@/features/bg-remover/hooks/useImageEditor';
import { useHistory } from '@/features/bg-remover/hooks/useHistory';
import { useSession } from '@/features/bg-remover/hooks/useSession';
import { usePersistedConfig } from '@/hooks/usePersistedConfig';
import { useCanShareFiles } from '@/hooks/useCanShareFiles';

// Types & Utils
import {
	type DeviceType,
	type ModelType,
	type HistoryItem,
	type EditorState,
	DEFAULT_EDITOR_STATE,
	DEFAULT_IMAGE_INFO,
	type ImageInfo,
} from '@/types';
import {
	BG_REMOVER_EXPORT_STORAGE_KEY,
	DEFAULT_BG_EXPORT_PREFS,
	sanitizeBgExportPrefs,
	type BgExportPrefs,
} from '@/features/bg-remover/types';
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
	// State
	const [device, setDevice] = useState<DeviceType>('gpu');
	const [model, setModel] = useState<ModelType>('isnet_quint8');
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

	// Hooks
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
	const { processImage, progress, isProcessing, cancel } = useBackgroundRemoval();
	const { state, updateState, initializeFromImage, setScale, resetState, currentScale } =
		useImageEditor();
	const {
		history,
		addToHistory,
		removeFromHistory,
		clearHistory,
		isLoaded: historyLoaded,
	} = useHistory();
	const { session, saveSession, isLoaded: sessionLoaded } = useSession();

	// Derived
	const hasImage = Boolean(originalImage && processedImage);
	const estimatedSize = useMemo(() => {
		if (!finalImage) return 0;
		return estimateDataUrlSize(finalImage);
	}, [finalImage]);

	// Restore session - DON'T auto-open, just sync settings
	const sessionRestoredRef = useRef(false);
	useEffect(() => {
		if (!sessionLoaded || sessionRestoredRef.current) return;
		sessionRestoredRef.current = true;
		// Only restore device/model preferences, not the image
		if (session.device) setDevice(session.device);
		if (session.model) setModel(session.model);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [sessionLoaded]);

	// Sync persisted export/background prefs into editor once hydrated (without clobbering active edits)
	const exportPrefsRestoredRef = useRef(false);
	useEffect(() => {
		if (!exportPrefsHydrated || exportPrefsRestoredRef.current) return;
		exportPrefsRestoredRef.current = true;
		if (!originalImage) {
			updateState(exportPrefs);
		}
	}, [exportPrefsHydrated, exportPrefs, originalImage, updateState]);

	// Wrapper persists export/background pref changes to localStorage
	const handleUpdateState = useCallback(
		(updates: Partial<EditorState>) => {
			updateState(updates);
			const prefPatch: Partial<BgExportPrefs> = {};
			let hasPrefUpdate = false;
			if (updates.outputFormat !== undefined) {
				prefPatch.outputFormat = updates.outputFormat;
				hasPrefUpdate = true;
			}
			if (updates.outputQuality !== undefined) {
				prefPatch.outputQuality = updates.outputQuality;
				hasPrefUpdate = true;
			}
			if (updates.backgroundType !== undefined && updates.backgroundType !== 'image') {
				prefPatch.backgroundType = updates.backgroundType;
				hasPrefUpdate = true;
			}
			if (updates.backgroundColor !== undefined) {
				prefPatch.backgroundColor = updates.backgroundColor;
				hasPrefUpdate = true;
			}
			if (updates.backgroundBlur !== undefined) {
				prefPatch.backgroundBlur = updates.backgroundBlur;
				hasPrefUpdate = true;
			}
			if (hasPrefUpdate) {
				setExportPrefs((prev) => ({ ...prev, ...prefPatch }));
			}
		},
		[updateState, setExportPrefs],
	);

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
			setShareFeedback({ type: 'info', text: DESKTOP_SHARE_HINT });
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

	// Apply edits when state changes (cancelled flag prevents stale results)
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

	// Handle device/model change
	const prevDeviceRef = useRef<DeviceType | null>(null);
	const prevModelRef = useRef<ModelType | null>(null);
	useEffect(() => {
		if (!originalImage || !sessionLoaded || isProcessing) return;

		if (prevDeviceRef.current === null || prevModelRef.current === null) {
			prevDeviceRef.current = device;
			prevModelRef.current = model;
			return;
		}

		if (prevDeviceRef.current !== device || prevModelRef.current !== model) {
			prevDeviceRef.current = device;
			prevModelRef.current = model;

			processImage(originalImage, device, model, originalImage).then(async (result) => {
				if (result) {
					setProcessedImage(result);
					const applied = await applyEdits(result, originalImage, state);
					setFinalImage(applied);
					saveSession({ device, model, processedImage: result, finalImage: applied });
				}
			});
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [device, model, originalImage, sessionLoaded, isProcessing]);

	// Handlers
	const handleImageSelect = useCallback(
		async (file: File) => {
			const dataUrl = await fileToDataUrl(file);
			const img = await loadImage(dataUrl);
			const info = getImageInfo(file);
			info.width = img.width;
			info.height = img.height;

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
			initializeFromImage(img.width, img.height, exportPrefs);

			const result = await processImage(dataUrl, device, model, dataUrl);
			if (result) {
				setProcessedImage(result);
				setFinalImage(result);

				saveSession({
					originalImage: dataUrl,
					processedImage: result,
					finalImage: result,
					device,
					model,
					imageInfo: info,
					editorState: nextEditorState,
				});

				addToHistory({
					id: generateId(),
					originalImage: dataUrl,
					processedImage: result,
					model,
					device,
					timestamp: Date.now(),
					editorState: nextEditorState,
					imageInfo: info,
				});
			}
		},
		[device, model, processImage, initializeFromImage, exportPrefs, saveSession, addToHistory],
	);

	const handleDownload = useCallback(() => {
		if (!finalImage) return;
		downloadImage(finalImage, state.outputFormat, imageInfo.fileName);
	}, [finalImage, state.outputFormat, imageInfo.fileName]);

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
	}, [finalImage, state.outputFormat, imageInfo.fileName, showShareFeedback]);

	const handleResetDefaults = useCallback(() => {
		resetExportPrefs();
		resetState();
	}, [resetExportPrefs, resetState]);

	const handleHistorySelect = useCallback(
		(item: HistoryItem) => {
			setOriginalImage(item.originalImage);
			setProcessedImage(item.processedImage);
			setFinalImage(item.processedImage);
			setDevice(item.device);
			setModel(item.model);
			setImageInfo(item.imageInfo);

			Object.entries(item.editorState).forEach(([key, value]) => {
				updateState({ [key]: value });
			});

			saveSession({
				originalImage: item.originalImage,
				processedImage: item.processedImage,
				finalImage: item.processedImage,
				device: item.device,
				model: item.model,
				imageInfo: item.imageInfo,
				editorState: item.editorState,
			});
		},
		[updateState, saveSession],
	);

	const handleNewImage = useCallback(() => {
		setOriginalImage(null);
		setProcessedImage(null);
		setFinalImage(null);
		setImageInfo(DEFAULT_IMAGE_INFO);
	}, []);

	// Retry: re-process same image with current device/model/settings
	const handleRetry = useCallback(async () => {
		if (!originalImage || isProcessing) return;
		const result = await processImage(originalImage, device, model, originalImage);
		if (result) {
			setProcessedImage(result);
			const applied = await applyEdits(result, originalImage, state);
			setFinalImage(applied);
			saveSession({
				originalImage,
				processedImage: result,
				finalImage: applied,
				device,
				model,
				imageInfo,
				editorState: state,
			});
		}
	}, [originalImage, device, model, processImage, state, saveSession, imageInfo, isProcessing]);

	return (
		<div className="bg-background text-foreground min-h-screen">
			<Header device={device} setDevice={setDevice} model={model} setModel={setModel} />

			<main className="mx-auto max-w-7xl px-4 py-6">
				{!hasImage ? (
					// Upload View
					<div className="mx-auto max-w-2xl">
						<ImageUploader
							onImageSelect={handleImageSelect}
							disabled={isProcessing}
							isProcessing={isProcessing}
							progress={progress}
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
					// Editor View
					<div className="space-y-4">
						<FeedbackBanner feedback={shareFeedback} onDismiss={clearShareFeedback} />
						<div className="grid gap-6 lg:grid-cols-[1fr_340px]">
							{/* Preview */}
							<div className="bg-surface border-border relative overflow-hidden rounded-2xl border">
								<AnimatePresence>
									{isProcessing && (
										<ProcessingOverlay progress={progress} onCancel={cancel} />
									)}
								</AnimatePresence>

								<CompareSlider
									originalImage={originalImage!}
									processedImage={finalImage || processedImage!}
								/>

								<ImageInfoBar
									imageInfo={imageInfo}
									state={state}
									estimatedSize={estimatedSize}
									onNewImage={handleNewImage}
								/>

								{/* Retry / Cancel bar */}
								{!isProcessing && hasImage && (
									<div className="bg-elevated border-border flex items-center gap-2 border-t px-4 py-2">
										<RetryButton
											onClick={handleRetry}
											label="Re-process"
											disabled={isProcessing}
											size="md"
										/>
										<span className="text-muted ml-auto text-xs">
											Retry with current settings
										</span>
									</div>
								)}
								{isProcessing && (
									<div className="bg-elevated border-border flex items-center gap-2 border-t px-4 py-2">
										<CancelButton onClick={cancel} label="Cancel" size="md" />
										<span className="text-muted ml-auto text-xs">
											Stop current processing
										</span>
									</div>
								)}
							</div>

							{/* Toolbar */}
							<EditorToolbar
								state={state}
								updateState={handleUpdateState}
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
				)}
			</main>
		</div>
	);
}
