'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePersistedConfig } from '@/hooks/usePersistedConfig';
import {
	useScannerCamera,
	type CameraStatus,
} from '@/features/img-converter/hooks/useScannerCamera';
import {
	captureVideoFrameBlob,
	decodeBlobToRgba,
	decodeFileToBoundedBlob,
	rotateImageBlobCW,
} from '@/features/img-converter/lib/scannerCanvasUtils';
import {
	PREVIEW_MAX_EDGE,
	exportPageToJpegFile,
	renderEnhancedPreviewUrls,
	warpPreviewRgba,
	type WarpedPreviewBuffer,
} from '@/features/img-converter/lib/scannerPageOps';
import {
	DEFAULT_SCANNER_CONFIG,
	FULL_QUAD,
	SCANNER_CONFIG_STORAGE_KEY,
	sanitizeScannerConfig,
	type DetectionResult,
	type Quad,
	type ScanPage,
	type ScanPresetId,
	type ScannerConfig,
	type ScannerStep,
} from '@/features/img-converter/lib/scannerTypes';
import {
	detectDocumentInWorker,
	initScannerWorker,
	terminateScannerWorker,
} from '@/features/img-converter/lib/scannerWorkerBridge';

export type { CameraStatus };

export interface DraftSource {
	editingPageId: string | null;
	blob: Blob;
	url: string;
	width: number;
	height: number;
	corners: Quad;
	detectionScore: number;
	detectionValid: boolean;
}

interface WarpedPreviewCache extends WarpedPreviewBuffer {
	pageKey: string;
}

function revokeUrl(url: string | null | undefined): void {
	if (url && url.startsWith('blob:')) URL.revokeObjectURL(url);
}

function revokePageUrls(page: ScanPage): void {
	revokeUrl(page.previewUrl);
	revokeUrl(page.thumbUrl);
}

interface UseDocScannerOptions {
	open: boolean;
	onComplete: (files: File[], openPdfAfter: boolean) => void;
	onClose: () => void;
}

export function useDocScanner({ open, onComplete, onClose }: UseDocScannerOptions) {
	const { config, setConfig } = usePersistedConfig<ScannerConfig>(
		SCANNER_CONFIG_STORAGE_KEY,
		DEFAULT_SCANNER_CONFIG,
		sanitizeScannerConfig,
	);

	const [step, setStep] = useState<ScannerStep>('capture');
	const [pages, setPages] = useState<ScanPage[]>([]);
	const [draft, setDraft] = useState<DraftSource | null>(null);
	const [activePage, setActivePage] = useState<ScanPage | null>(null);
	const [isBusy, setIsBusy] = useState(false);
	const [isEnhancing, setIsEnhancing] = useState(false);
	const [busyMessage, setBusyMessage] = useState('');
	const [error, setError] = useState<string | null>(null);
	const handleCameraError = useCallback((message: string) => setError(message), []);
	const { cameraStatus, torchSupported, torchOn, startCamera, stopCamera, toggleTorch } =
		useScannerCamera(handleCameraError);

	const idCounterRef = useRef(0);
	const pagesRef = useRef<ScanPage[]>(pages);
	const draftRef = useRef<DraftSource | null>(draft);
	const activePageRef = useRef<ScanPage | null>(activePage);
	const warpedCacheRef = useRef<WarpedPreviewCache | null>(null);
	const abortRef = useRef<AbortController | null>(null);
	const enhanceSeqRef = useRef(0);
	const enhanceTimerRef = useRef<number | null>(null);

	useEffect(() => {
		pagesRef.current = pages;
		draftRef.current = draft;
		activePageRef.current = activePage;
	}, [pages, draft, activePage]);

	const resetSession = useCallback(() => {
		if (enhanceTimerRef.current !== null) {
			window.clearTimeout(enhanceTimerRef.current);
			enhanceTimerRef.current = null;
		}
		enhanceSeqRef.current += 1;
		abortRef.current?.abort();
		abortRef.current = null;
		stopCamera();
		for (const p of pagesRef.current) revokePageUrls(p);
		if (draftRef.current) revokeUrl(draftRef.current.url);
		if (
			activePageRef.current &&
			!pagesRef.current.some((p) => p.id === activePageRef.current?.id)
		) {
			revokePageUrls(activePageRef.current);
		}
		warpedCacheRef.current = null;
		setPages([]);
		setDraft(null);
		setActivePage(null);
		setStep('capture');
		setIsBusy(false);
		setIsEnhancing(false);
		setBusyMessage('');
		setError(null);
	}, [stopCamera]);

	useEffect(() => {
		if (open) {
			void initScannerWorker();
			return;
		}
		resetSession();
		terminateScannerWorker();
	}, [open, resetSession]);

	useEffect(
		() => () => {
			resetSession();
			terminateScannerWorker();
		},
		[resetSession],
	);

	const openDraftForBlob = useCallback(
		async (
			blob: Blob,
			width: number,
			height: number,
			prefillQuad?: Quad | null,
			prefillScore?: number,
			prefillValid?: boolean,
		) => {
			stopCamera();
			setError(null);
			if (draftRef.current) revokeUrl(draftRef.current.url);
			const url = URL.createObjectURL(blob);

			let corners: Quad = prefillQuad ?? FULL_QUAD;
			let detectionScore = prefillScore ?? 0;
			let detectionValid = prefillValid ?? false;

			if (!prefillQuad) {
				setIsBusy(true);
				setBusyMessage('Detecting document edges…');
				try {
					const frame = await decodeBlobToRgba(blob, 800);
					const det: DetectionResult = await detectDocumentInWorker(
						frame.rgba,
						frame.width,
						frame.height,
						true,
					);
					if (det.found && det.quad) {
						corners = det.quad;
						detectionScore = det.score;
						detectionValid = det.isValid;
					}
				} catch {
					// Keep FULL_QUAD so the user can adjust manually.
				} finally {
					setIsBusy(false);
					setBusyMessage('');
				}
			}

			setDraft({
				editingPageId: null,
				blob,
				url,
				width,
				height,
				corners,
				detectionScore,
				detectionValid,
			});
			setActivePage(null);
			warpedCacheRef.current = null;
			setStep('adjust');
		},
		[stopCamera],
	);

	const captureFromVideo = useCallback(
		async (video: HTMLVideoElement, liveQuad?: Quad | null, score = 0, valid = false) => {
			setIsBusy(true);
			setBusyMessage('Capturing frame…');
			try {
				const frame = await captureVideoFrameBlob(video, config.maxEdge);
				await openDraftForBlob(
					frame.blob,
					frame.width,
					frame.height,
					valid ? liveQuad : null,
					score,
					valid,
				);
			} catch (err) {
				setError(err instanceof Error ? err.message : 'Capture failed.');
			} finally {
				setIsBusy(false);
				setBusyMessage('');
			}
		},
		[config.maxEdge, openDraftForBlob],
	);

	const importFile = useCallback(
		async (file: File) => {
			setIsBusy(true);
			setBusyMessage('Preparing photo…');
			setError(null);
			try {
				const bounded = await decodeFileToBoundedBlob(file, config.maxEdge);
				await openDraftForBlob(bounded.blob, bounded.width, bounded.height);
			} catch (err) {
				setError(err instanceof Error ? err.message : 'Could not open image file.');
			} finally {
				setIsBusy(false);
				setBusyMessage('');
			}
		},
		[config.maxEdge, openDraftForBlob],
	);

	const updateDraftCorners = useCallback((corners: Quad) => {
		setDraft((prev) => (prev ? { ...prev, corners } : prev));
	}, []);

	const redetectDraft = useCallback(async () => {
		const cur = draftRef.current;
		if (!cur) return;
		setIsBusy(true);
		setBusyMessage('Detecting edges…');
		setError(null);
		try {
			const frame = await decodeBlobToRgba(cur.blob, 800);
			const det = await detectDocumentInWorker(frame.rgba, frame.width, frame.height, true);
			if (det.found && det.quad) {
				setDraft((prev) =>
					prev
						? {
								...prev,
								corners: det.quad!,
								detectionScore: det.score,
								detectionValid: det.isValid,
							}
						: prev,
				);
			} else {
				setError('No clear document border found — drag the corners manually.');
			}
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Detection failed.');
		} finally {
			setIsBusy(false);
			setBusyMessage('');
		}
	}, []);

	const rotateDraftCW = useCallback(async (rotatedCorners: Quad) => {
		const cur = draftRef.current;
		if (!cur) return;
		setIsBusy(true);
		setBusyMessage('Rotating…');
		try {
			const rotated = await rotateImageBlobCW(cur.blob);
			revokeUrl(cur.url);
			const nextUrl = URL.createObjectURL(rotated.blob);
			warpedCacheRef.current = null;
			setDraft({
				...cur,
				blob: rotated.blob,
				url: nextUrl,
				width: rotated.width,
				height: rotated.height,
				corners: rotatedCorners,
			});
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Rotation failed.');
		} finally {
			setIsBusy(false);
			setBusyMessage('');
		}
	}, []);

	const confirmCorners = useCallback(async () => {
		const cur = draftRef.current;
		if (!cur) return;
		setIsBusy(true);
		setBusyMessage('Rectifying page…');
		setError(null);
		try {
			const warped = await warpPreviewRgba(cur.blob, cur.corners, true);
			const pageId = cur.editingPageId ?? `scan-${++idCounterRef.current}`;
			warpedCacheRef.current = { pageKey: pageId, ...warped };

			const { previewUrl, thumbUrl } = await renderEnhancedPreviewUrls(
				warped.rgba,
				warped.width,
				warped.height,
				config.preset,
				config.strength,
			);

			const estScale = Math.max(1, Math.max(cur.width, cur.height) / PREVIEW_MAX_EDGE);
			const nextPage: ScanPage = {
				id: pageId,
				sourceBlob: cur.blob,
				sourceWidth: cur.width,
				sourceHeight: cur.height,
				corners: cur.corners,
				detectionScore: cur.detectionScore,
				detectionValid: cur.detectionValid,
				preset: config.preset,
				strength: config.strength,
				previewUrl,
				thumbUrl,
				estimatedWidth: Math.min(config.maxEdge, Math.round(warped.width * estScale)),
				estimatedHeight: Math.min(config.maxEdge, Math.round(warped.height * estScale)),
				quality: warped.quality,
			};

			setPages((prev) => {
				const existingIdx = prev.findIndex((p) => p.id === pageId);
				if (existingIdx >= 0) {
					const old = prev[existingIdx];
					if (old) revokePageUrls(old);
					const copy = [...prev];
					copy[existingIdx] = nextPage;
					return copy;
				}
				return [...prev, nextPage];
			});
			setActivePage(nextPage);
			setStep('enhance');
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Could not rectify page.');
		} finally {
			setIsBusy(false);
			setBusyMessage('');
		}
	}, [config.maxEdge, config.preset, config.strength]);

	const runEnhanceRender = useCallback(
		async (pageId: string, preset: ScanPresetId, strength: number, seq: number) => {
			setIsEnhancing(true);
			try {
				const currentPage =
					pagesRef.current.find((p) => p.id === pageId) ?? activePageRef.current;
				if (!currentPage) return;

				let cache = warpedCacheRef.current;
				if (!cache || cache.pageKey !== pageId) {
					const warped = await warpPreviewRgba(
						currentPage.sourceBlob,
						currentPage.corners,
						false,
					);
					if (seq !== enhanceSeqRef.current) return;
					cache = { pageKey: pageId, ...warped };
					warpedCacheRef.current = cache;
				}

				const { previewUrl: nextPreviewUrl, thumbUrl: nextThumbUrl } =
					await renderEnhancedPreviewUrls(
						cache.rgba,
						cache.width,
						cache.height,
						preset,
						strength,
					);
				if (seq !== enhanceSeqRef.current) {
					revokeUrl(nextPreviewUrl);
					revokeUrl(nextThumbUrl);
					return;
				}

				const prevUrls = pagesRef.current.find((p) => p.id === pageId);
				const oldPreview = prevUrls?.previewUrl;
				const oldThumb = prevUrls?.thumbUrl;

				setPages((prev) =>
					prev.map((p) =>
						p.id === pageId
							? {
									...p,
									preset,
									strength,
									previewUrl: nextPreviewUrl,
									thumbUrl: nextThumbUrl,
								}
							: p,
					),
				);
				setActivePage((prev) =>
					prev && prev.id === pageId
						? {
								...prev,
								preset,
								strength,
								previewUrl: nextPreviewUrl,
								thumbUrl: nextThumbUrl,
							}
						: prev,
				);
				// Delay revoking previous blob URLs slightly so the swapped <img> never flashes blank.
				if (oldPreview && oldPreview !== nextPreviewUrl) {
					window.setTimeout(() => revokeUrl(oldPreview), 300);
				}
				if (oldThumb && oldThumb !== nextThumbUrl) {
					window.setTimeout(() => revokeUrl(oldThumb), 300);
				}
			} catch (err) {
				if (seq === enhanceSeqRef.current) {
					setError(err instanceof Error ? err.message : 'Filter preview failed.');
				}
			} finally {
				if (seq === enhanceSeqRef.current) setIsEnhancing(false);
			}
		},
		[],
	);

	const rerenderActiveEnhance = useCallback(
		(preset: ScanPresetId, strength: number, debounceMs = 0) => {
			const page = activePageRef.current;
			if (!page) return;
			const seq = ++enhanceSeqRef.current;
			if (enhanceTimerRef.current !== null) {
				window.clearTimeout(enhanceTimerRef.current);
				enhanceTimerRef.current = null;
			}
			// Optimistic UI update: chips and slider respond immediately at 60 fps.
			setConfig((prev) => ({ ...prev, preset, strength }));
			setActivePage((prev) =>
				prev && prev.id === page.id ? { ...prev, preset, strength } : prev,
			);
			setPages((prev) =>
				prev.map((p) => (p.id === page.id ? { ...p, preset, strength } : p)),
			);

			if (debounceMs > 0) {
				setIsEnhancing(true);
				enhanceTimerRef.current = window.setTimeout(() => {
					enhanceTimerRef.current = null;
					void runEnhanceRender(page.id, preset, strength, seq);
				}, debounceMs);
				return;
			}
			void runEnhanceRender(page.id, preset, strength, seq);
		},
		[setConfig, runEnhanceRender],
	);

	const applyFilterToAll = useCallback(async () => {
		const active = activePageRef.current;
		if (!active || pagesRef.current.length <= 1) return;
		setIsBusy(true);
		setBusyMessage('Updating all pages…');
		try {
			const targets = [...pagesRef.current];
			const updatedList: ScanPage[] = [];
			for (let i = 0; i < targets.length; i++) {
				const p = targets[i]!;
				if (p.id === active.id) {
					updatedList.push(active);
					continue;
				}
				setBusyMessage(`Updating page ${i + 1}/${targets.length}…`);
				const warped = await warpPreviewRgba(p.sourceBlob, p.corners, false);
				const { previewUrl: nextPreviewUrl, thumbUrl: nextThumbUrl } =
					await renderEnhancedPreviewUrls(
						warped.rgba,
						warped.width,
						warped.height,
						active.preset,
						active.strength,
					);
				revokePageUrls(p);
				updatedList.push({
					...p,
					preset: active.preset,
					strength: active.strength,
					previewUrl: nextPreviewUrl,
					thumbUrl: nextThumbUrl,
				});
			}
			setPages(updatedList);
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Could not update all pages.');
		} finally {
			setIsBusy(false);
			setBusyMessage('');
		}
	}, []);

	const selectPage = useCallback(
		(id: string, targetStep: ScannerStep = 'enhance') => {
			const found = pagesRef.current.find((p) => p.id === id);
			if (!found) return;
			stopCamera();
			if (draftRef.current) revokeUrl(draftRef.current.url);
			setDraft({
				editingPageId: found.id,
				blob: found.sourceBlob,
				url: URL.createObjectURL(found.sourceBlob),
				width: found.sourceWidth,
				height: found.sourceHeight,
				corners: found.corners,
				detectionScore: found.detectionScore,
				detectionValid: found.detectionValid,
			});
			setActivePage(found);
			setStep(targetStep);
			setError(null);
		},
		[stopCamera],
	);

	const removePage = useCallback((id: string) => {
		setPages((prev) => {
			const target = prev.find((p) => p.id === id);
			if (target) revokePageUrls(target);
			const next = prev.filter((p) => p.id !== id);
			if (activePageRef.current?.id === id) {
				const fallback = next[next.length - 1] ?? null;
				setActivePage(fallback);
				if (!fallback) {
					setStep('capture');
				}
			}
			return next;
		});
	}, []);

	const scanNextPage = useCallback(() => {
		if (draftRef.current) revokeUrl(draftRef.current.url);
		setDraft(null);
		warpedCacheRef.current = null;
		setError(null);
		setStep('capture');
	}, []);

	const finishScan = useCallback(
		async (openPdfAfter: boolean) => {
			const snapshot = [...pagesRef.current];
			if (snapshot.length === 0) return;
			setIsBusy(true);
			setError(null);
			const controller = new AbortController();
			abortRef.current = controller;
			try {
				const files: File[] = [];
				for (let i = 0; i < snapshot.length; i++) {
					const page = snapshot[i]!;
					setBusyMessage(`Enhancing page ${i + 1}/${snapshot.length}…`);
					const file = await exportPageToJpegFile(
						page.sourceBlob,
						page.corners,
						page.preset,
						page.strength,
						config.maxEdge,
						i + 1,
						controller.signal,
					);
					files.push(file);
				}
				onComplete(files, openPdfAfter);
				onClose();
			} catch (err) {
				if (!(err instanceof DOMException && err.name === 'AbortError')) {
					setError(err instanceof Error ? err.message : 'Export failed.');
				}
			} finally {
				abortRef.current = null;
				setIsBusy(false);
				setBusyMessage('');
			}
		},
		[config.maxEdge, onComplete, onClose],
	);

	return {
		config,
		setConfig,
		step,
		setStep,
		pages,
		draft,
		activePage,
		isBusy,
		isEnhancing,
		busyMessage,
		error,
		setError,
		cameraStatus,
		torchSupported,
		torchOn,
		startCamera,
		stopCamera,
		toggleTorch,
		captureFromVideo,
		importFile,
		updateDraftCorners,
		redetectDraft,
		rotateDraftCW,
		confirmCorners,
		rerenderActiveEnhance,
		applyFilterToAll,
		selectPage,
		removePage,
		scanNextPage,
		finishScan,
	};
}
