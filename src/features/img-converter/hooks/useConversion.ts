'use client';

import { useCanShareFiles } from '@/hooks/useCanShareFiles';
import { useState, useCallback, useRef, useMemo, useEffect } from 'react';
import type { ConverterConfig, ConvertedResult } from '@/features/img-converter/types';
import {
	CONVERTER_CONFIG_STORAGE_KEY,
	DEFAULT_CONVERTER_CONFIG,
	sanitizeConverterConfig,
} from '@/features/img-converter/types';
import {
	initConversionWorkers,
	convertImageInWorker,
	terminateConversionWorkers,
	buildMultiPagePdfInWorker,
	decodeTiffPreview,
	terminatePreviewWorkers,
} from '@/features/img-converter/lib/conversionWorkerBridge';
import { formatBytes } from '@/lib/imageUtils';
import { useBatchProcessor } from '@/hooks/useBatchProcessor';
import type { BatchItem } from '@/types/batch';
import { createThumbnailItems, cleanupItemUrls, cleanupAllItemUrls } from '@/lib/thumbnailUtils';
import {
	downloadOne as downloadOneItem,
	downloadAll as downloadAllItems,
} from '@/lib/downloadUtils';
import { usePersistedConfig } from '@/hooks/usePersistedConfig';
import {
	shareOne as shareOneItem,
	shareAll as shareAllItems,
	sharePdfBlob,
	type ShareResult,
} from '@/lib/shareUtils';

// ── Types ────────────────────────────────────────────────────────────────────

export interface ConversionItem extends BatchItem {
	file: File;
	preview: string;
	/** Tiny ~88px JPEG thumbnail for list rendering */
	thumbnail: string;
	result?: ConvertedResult;
}

export interface BuiltPdf {
	blob: Blob;
	filename: string;
	pageCount: number;
	size: number;
}

export interface ShareFeedback {
	type: 'success' | 'error' | 'info';
	text: string;
}

export type PdfCreateAction = 'download' | 'share' | 'ready';

// ── Helpers ──────────────────────────────────────────────────────────────────

function triggerBlobDownload(blob: Blob, filename: string): void {
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	a.click();
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ── Return type ──────────────────────────────────────────────────────────────

export interface UseConversionReturn {
	items: ConversionItem[];
	config: ConverterConfig;
	setConfig: (next: ConverterConfig | ((prev: ConverterConfig) => ConverterConfig)) => void;
	resetConfig: () => void;
	isHydrated: boolean;
	addFiles: (files: File[]) => void;
	removeItem: (id: string) => void;
	clearAll: () => void;
	convertAll: () => Promise<void>;
	convertOne: (id: string) => Promise<void>;
	retryOne: (id: string) => Promise<void>;
	retryAll: () => Promise<void>;
	cancelOne: (id: string) => void;
	cancelAll: () => void;
	downloadOne: (id: string) => void;
	downloadAll: () => Promise<void>;
	canShare: boolean;
	shareOne: (id: string) => Promise<void>;
	shareAll: () => Promise<void>;
	shareFeedback: ShareFeedback | null;
	clearShareFeedback: () => void;
	lastBuiltPdf: BuiltPdf | null;
	createPdf: (selectedIds?: string[], action?: PdfCreateAction) => Promise<BuiltPdf | null>;
	shareBuiltPdf: () => Promise<void>;
	downloadBuiltPdf: () => void;
	clearBuiltPdf: () => void;
	downloadAsPdf: (selectedIds?: string[]) => Promise<void>;
	isProcessing: boolean;
	isBuildingPdf: boolean;
	pdfProgress: { stage: string; percent: number } | null;
	processingIds: string[];
	stats: {
		totalOriginal: number;
		totalConverted: number;
		totalDiff: number;
		diffPercent: number;
		formattedOriginal: string;
		formattedConverted: string;
		formattedDiff: string;
		increased: boolean;
	};
}

// ── Hook ─────────────────────────────────────────────────────────────────────

export function useConversion(): UseConversionReturn {
	const { config, setConfig, resetConfig, isHydrated } = usePersistedConfig<ConverterConfig>(
		CONVERTER_CONFIG_STORAGE_KEY,
		DEFAULT_CONVERTER_CONFIG,
		sanitizeConverterConfig,
	);
	const canShare = useCanShareFiles();
	const [isBuildingPdf, setIsBuildingPdf] = useState(false);
	const [pdfProgress, setPdfProgress] = useState<{ stage: string; percent: number } | null>(null);
	const [lastBuiltPdf, setLastBuiltPdf] = useState<BuiltPdf | null>(null);
	const [shareFeedback, setShareFeedback] = useState<ShareFeedback | null>(null);
	const idCounter = useRef(0);
	const feedbackTimerRef = useRef<number | null>(null);

	const clearShareFeedback = useCallback(() => {
		if (feedbackTimerRef.current !== null) {
			window.clearTimeout(feedbackTimerRef.current);
			feedbackTimerRef.current = null;
		}
		setShareFeedback(null);
	}, []);

	const showFeedback = useCallback((type: ShareFeedback['type'], text: string) => {
		if (feedbackTimerRef.current !== null) {
			window.clearTimeout(feedbackTimerRef.current);
		}
		setShareFeedback({ type, text });
		const durationMs = type === 'error' ? 6000 : 4500;
		feedbackTimerRef.current = window.setTimeout(() => {
			setShareFeedback(null);
			feedbackTimerRef.current = null;
		}, durationMs);
	}, []);

	const handleShareResult = useCallback(
		(result: ShareResult, blockedMessage?: string) => {
			if (result.status === 'shared') {
				showFeedback('success', 'Shared successfully.');
			} else if (result.status === 'blocked') {
				showFeedback('info', blockedMessage || 'Tap Share again to open your share menu.');
			} else if (result.status === 'unsupported') {
				const msg =
					result.message && result.message.includes('multiple files')
						? result.message
						: 'Direct sharing works on mobile (Android/iOS) over HTTPS — use Download here on PC.';
				showFeedback('info', msg);
			} else if (result.status === 'error') {
				showFeedback(
					'error',
					result.message || 'Could not share file. Please try downloading instead.',
				);
			}
		},
		[showFeedback],
	);

	// ── Init worker pool on mount, cleanup on unmount ─────────────────
	useEffect(() => {
		initConversionWorkers();
		return () => {
			if (feedbackTimerRef.current !== null) {
				window.clearTimeout(feedbackTimerRef.current);
			}
			terminateConversionWorkers();
			terminatePreviewWorkers();
		};
	}, []);

	// Always read latest config inside processFn without changing its reference
	const configRef = useRef(config);
	useEffect(() => {
		configRef.current = config;
	}, [config]);

	const lastBuiltPdfRef = useRef(lastBuiltPdf);
	useEffect(() => {
		lastBuiltPdfRef.current = lastBuiltPdf;
	}, [lastBuiltPdf]);

	// ── Process function fed to the global batch processor ────────────
	const processFn = useCallback(
		async (
			item: ConversionItem,
			signal: AbortSignal,
			onProgress: (stage: string, percent: number) => void,
		): Promise<Partial<ConversionItem>> => {
			if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');

			const result = await convertImageInWorker(
				item.file,
				configRef.current,
				(stage, percent) => {
					if (signal.aborted) return;
					onProgress(stage, percent);
				},
			);

			if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
			return { result };
		},
		[],
	);

	// ── URL cleanup callbacks ────────────────────────────────────────────
	const handleRemove = useCallback((item: ConversionItem) => {
		cleanupItemUrls(item);
	}, []);

	const handleClear = useCallback((allItems: ConversionItem[]) => {
		cleanupAllItemUrls(allItems);
		setLastBuiltPdf(null);
	}, []);

	// ── Delegate to global batch processor ───────────────────────────────
	const {
		items,
		processOne: convertOne,
		processAll: convertAll,
		retryOne,
		retryAll,
		cancelOne,
		cancelAll,
		removeItem,
		clearAll,
		addItems,
		setItems,
		isProcessing,
	} = useBatchProcessor<ConversionItem>({
		processFn,
		onRemove: handleRemove,
		onClear: handleClear,
	});

	// Stable ref to items for download & share helpers
	const itemsRef = useRef(items);
	useEffect(() => {
		itemsRef.current = items;
	}, [items]);

	// ── Add files (wraps addItems with File → ConversionItem mapping) ─
	const addFiles = useCallback(
		(files: File[]) => {
			createThumbnailItems(
				files,
				'conv',
				idCounter,
				({ id, file, preview, thumbnail }) =>
					({
						id,
						file,
						preview,
						thumbnail,
						status: 'pending' as const,
						stage: '',
						progress: 0,
					}) as ConversionItem,
			).then((newItems) => {
				if (newItems.length === 0) return;
				addItems(newItems);

				// Decode TIFF previews — browsers can't natively display TIFF
				const tiffItems = newItems.filter((item) => {
					const name = item.file.name.toLowerCase();
					const type = item.file.type.toLowerCase();
					return (
						type === 'image/tiff' ||
						type === 'image/x-tiff' ||
						name.endsWith('.tiff') ||
						name.endsWith('.tif')
					);
				});

				if (tiffItems.length > 0) {
					for (const item of tiffItems) {
						decodeTiffPreview(item.file).then((decoded) => {
							if (!decoded) return;
							URL.revokeObjectURL(item.preview);
							if (item.thumbnail !== item.preview) {
								URL.revokeObjectURL(item.thumbnail);
							}
							setItems((prev) =>
								prev.map((i) =>
									i.id === item.id
										? {
												...i,
												preview: decoded.previewUrl,
												thumbnail: decoded.thumbnailUrl,
											}
										: i,
								),
							);
						});
					}
				}
			});
		},
		[addItems, setItems],
	);

	// ── Downloads ────────────────────────────────────────────────────────
	const downloadOne = useCallback((id: string) => {
		downloadOneItem(itemsRef.current, id, 'converted');
	}, []);

	const downloadAll = useCallback(async () => {
		await downloadAllItems(itemsRef.current, 'converted', 'PicEdit', downloadOne);
	}, [downloadOne]);

	// ── Web Share ────────────────────────────────────────────────────────
	const shareOne = useCallback(
		async (id: string) => {
			const res = await shareOneItem(
				itemsRef.current,
				id,
				'converted',
				'PicEdit Converted Image',
			);
			handleShareResult(res);
		},
		[handleShareResult],
	);

	const shareAll = useCallback(async () => {
		const res = await shareAllItems(itemsRef.current, 'converted', 'PicEdit Converted Images');
		handleShareResult(res);
	}, [handleShareResult]);

	// ── Multi-page PDF creation (1+ images, preserves selectedIds order) ─
	const clearBuiltPdf = useCallback(() => {
		setLastBuiltPdf(null);
	}, []);

	const shareBuiltPdf = useCallback(async () => {
		const built = lastBuiltPdfRef.current;
		if (!built) return;
		const label = built.pageCount === 1 ? '1 page' : `${built.pageCount} pages`;
		const res = await sharePdfBlob(built.blob, built.filename, `PicEdit PDF (${label})`);
		handleShareResult(res, 'Tap "Share PDF" again to open WhatsApp or your share menu.');
	}, [handleShareResult]);

	const downloadBuiltPdf = useCallback(() => {
		const built = lastBuiltPdfRef.current;
		if (!built) return;
		triggerBlobDownload(built.blob, built.filename);
		showFeedback('info', 'PDF downloaded.');
	}, [showFeedback]);

	const createPdf = useCallback(
		async (
			selectedIds?: string[],
			action: PdfCreateAction = 'ready',
		): Promise<BuiltPdf | null> => {
			const allItems = itemsRef.current;
			// Preserve exact user-chosen order from selectedIds
			const targetItems = selectedIds
				? selectedIds
						.map((id) => allItems.find((item) => item.id === id))
						.filter((item): item is ConversionItem => Boolean(item))
				: allItems;

			if (targetItems.length === 0) return null;

			setLastBuiltPdf(null);
			setIsBuildingPdf(true);
			setPdfProgress({ stage: 'Starting...', percent: 0 });

			try {
				const files = targetItems.map((i) => i.file);
				const result = await buildMultiPagePdfInWorker(
					files,
					configRef.current,
					(stage, percent) => setPdfProgress({ stage, percent }),
				);

				const randomSuffix = Math.random().toString(36).substring(2, 8);
				const pageLabel = result.pageCount === 1 ? '1page' : `${result.pageCount}pages`;
				const filename = `PicEdit-${pageLabel}-${randomSuffix}.pdf`;
				const built: BuiltPdf = {
					blob: result.blob,
					filename,
					pageCount: result.pageCount,
					size: result.blob.size,
				};

				setLastBuiltPdf(built);
				lastBuiltPdfRef.current = built;

				if (action === 'download') {
					triggerBlobDownload(built.blob, built.filename);
					showFeedback(
						'info',
						`PDF ready and downloaded (${built.pageCount} ${built.pageCount === 1 ? 'page' : 'pages'}).`,
					);
				} else if (action === 'share') {
					const titleLabel =
						built.pageCount === 1 ? '1 page' : `${built.pageCount} pages`;
					const res = await sharePdfBlob(
						built.blob,
						built.filename,
						`PicEdit PDF (${titleLabel})`,
					);
					if (res.status === 'blocked') {
						showFeedback(
							'info',
							'PDF is ready! Tap "Share PDF" in the banner above to open WhatsApp or your share menu.',
						);
					} else {
						handleShareResult(res);
					}
				} else {
					showFeedback('info', 'PDF is ready to share or download.');
				}

				return built;
			} catch (err) {
				console.error('[converter] PDF build failed:', err);
				showFeedback('error', 'Could not create PDF. Please try again.');
				return null;
			} finally {
				setIsBuildingPdf(false);
				setPdfProgress(null);
			}
		},
		[handleShareResult, showFeedback],
	);

	const downloadAsPdf = useCallback(
		async (selectedIds?: string[]) => {
			await createPdf(selectedIds, 'download');
		},
		[createPdf],
	);

	// ── Stats ────────────────────────────────────────────────────────────
	const stats = useMemo(() => {
		const done = items.filter((i) => i.status === 'done' && i.result);
		const totalOriginal = done.reduce((s, i) => s + i.result!.originalSize, 0);
		const totalConverted = done.reduce((s, i) => s + i.result!.convertedSize, 0);
		const totalDiff = totalOriginal - totalConverted;
		return {
			totalOriginal,
			totalConverted,
			totalDiff,
			diffPercent: totalOriginal > 0 ? (totalDiff / totalOriginal) * 100 : 0,
			formattedOriginal: formatBytes(totalOriginal),
			formattedConverted: formatBytes(totalConverted),
			formattedDiff: formatBytes(Math.abs(totalDiff)),
			increased: totalDiff < 0,
		};
	}, [items]);

	const processingIds = useMemo(
		() => items.filter((i) => i.status === 'processing').map((i) => i.id),
		[items],
	);

	return {
		items,
		config,
		setConfig,
		resetConfig,
		isHydrated,
		addFiles,
		removeItem,
		clearAll,
		convertAll,
		convertOne,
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
		lastBuiltPdf,
		createPdf,
		shareBuiltPdf,
		downloadBuiltPdf,
		clearBuiltPdf,
		downloadAsPdf,
		isProcessing,
		isBuildingPdf,
		pdfProgress,
		processingIds,
		stats,
	};
}
