'use client';

import { useCanShareFiles } from '@/hooks/useCanShareFiles';
import { useState, useCallback, useRef, useMemo, useEffect } from 'react';
import type {
	ConverterConfig,
	ConvertOutputFormat,
	ConvertedResult,
	PerFileOverride,
} from '@/features/img-converter/types';
import {
	CONVERTER_CONFIG_STORAGE_KEY,
	DEFAULT_CONVERTER_CONFIG,
	sanitizeConverterConfig,
} from '@/features/img-converter/types';
import {
	areConverterConfigsEqual,
	downloadAllDeduped,
	hasConverterOverride,
	mergeConverterOverride,
	resolveItemConfig,
} from '@/features/img-converter/lib/converterActionUtils';
import {
	initConversionWorkers,
	convertImageInWorker,
	terminateConversionWorkers,
	decodeTiffPreview,
	terminatePreviewWorkers,
} from '@/features/img-converter/lib/conversionWorkerBridge';
import { formatBytes } from '@/lib/imageUtils';
import { useBatchProcessor } from '@/hooks/useBatchProcessor';
import type { BatchItem } from '@/types/batch';
import { createThumbnailItems, cleanupItemUrls, cleanupAllItemUrls } from '@/lib/thumbnailUtils';
import { downloadOne as downloadOneItem } from '@/lib/downloadUtils';
import { usePersistedConfig } from '@/hooks/usePersistedConfig';
import { shareOne as shareOneItem, shareAll as shareAllItems } from '@/lib/shareUtils';
import {
	useShareFeedback,
	type ShareFeedback,
} from '@/features/img-converter/hooks/useShareFeedback';
import {
	usePdfBuilder,
	type BuiltPdf,
	type PdfCreateAction,
} from '@/features/img-converter/hooks/usePdfBuilder';

export type { ShareFeedback, BuiltPdf, PdfCreateAction };

// ── Types ────────────────────────────────────────────────────────────────────

export interface ConversionItem extends BatchItem {
	file: File;
	preview: string;
	/** Tiny ~88px JPEG thumbnail for list rendering */
	thumbnail: string;
	/** Optional per-file format override layered on global config */
	override?: PerFileOverride | undefined;
	/** True when an already-converted item's format changed and awaits re-conversion */
	isStale?: boolean | undefined;
	result?: ConvertedResult | undefined;
}

// ── Return type ──────────────────────────────────────────────────────────────

export interface UseConversionReturn {
	items: ConversionItem[];
	/** Effective config (saved config layered with any active session shortcut override) */
	config: ConverterConfig;
	/** Persisted default format from localStorage */
	savedOutputFormat: ConvertOutputFormat;
	/** Session-only format override (e.g. from ?mode=pdf shortcut) */
	shortcutFormatOverride: ConvertOutputFormat | null;
	setShortcutFormatOverride: (format: ConvertOutputFormat | null) => void;
	dismissShortcutOverride: () => void;
	setConfig: (next: ConverterConfig | ((prev: ConverterConfig) => ConverterConfig)) => void;
	resetConfig: () => void;
	selectedItemId: string | null;
	setSelectedItemId: (id: string | null) => void;
	setItemOverride: (id: string, patch: Partial<ConverterConfig>) => void;
	resetItemOverride: (id: string) => void;
	clearAllOverrides: () => void;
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
	const {
		config: savedConfig,
		setConfig: setSavedConfig,
		resetConfig: resetSavedConfig,
		isHydrated,
	} = usePersistedConfig<ConverterConfig>(
		CONVERTER_CONFIG_STORAGE_KEY,
		DEFAULT_CONVERTER_CONFIG,
		sanitizeConverterConfig,
	);
	const [shortcutFormatOverride, setShortcutFormatOverride] =
		useState<ConvertOutputFormat | null>(null);
	const [selectedItemId, setSelectedItemId] = useState<string | null>(null);

	const config = useMemo<ConverterConfig>(
		() =>
			shortcutFormatOverride
				? { ...savedConfig, outputFormat: shortcutFormatOverride }
				: savedConfig,
		[savedConfig, shortcutFormatOverride],
	);

	const dismissShortcutOverride = useCallback(() => {
		setShortcutFormatOverride(null);
	}, []);

	const setConfig = useCallback(
		(next: ConverterConfig | ((prev: ConverterConfig) => ConverterConfig)) => {
			if (!shortcutFormatOverride) {
				setSavedConfig(next);
				return;
			}
			const effectivePrev = { ...savedConfig, outputFormat: shortcutFormatOverride };
			const resolved = typeof next === 'function' ? next(effectivePrev) : next;
			if (resolved.outputFormat !== shortcutFormatOverride) {
				// User explicitly switched formats — clear session override and persist choice
				setShortcutFormatOverride(null);
				setSavedConfig(resolved);
			} else {
				// Non-format edit while in session shortcut mode — preserve saved default format
				setSavedConfig({ ...resolved, outputFormat: savedConfig.outputFormat });
			}
		},
		[savedConfig, setSavedConfig, shortcutFormatOverride],
	);

	const resetConfig = useCallback(() => {
		setShortcutFormatOverride(null);
		resetSavedConfig();
	}, [resetSavedConfig]);

	const canShare = useCanShareFiles();
	const { shareFeedback, clearShareFeedback, showFeedback, handleShareResult } =
		useShareFeedback();
	const idCounter = useRef(0);
	const clearBuiltPdfRef = useRef<() => void>(() => {});

	// ── Init worker pool on mount, cleanup on unmount ─────────────────
	useEffect(() => {
		initConversionWorkers();
		return () => {
			terminateConversionWorkers();
			terminatePreviewWorkers();
		};
	}, []);

	// Always read latest config inside processFn without changing its reference
	const configRef = useRef(config);
	useEffect(() => {
		configRef.current = config;
	}, [config]);

	// ── Process function fed to the global batch processor ────────────
	const processFn = useCallback(
		async (
			item: ConversionItem,
			signal: AbortSignal,
			onProgress: (stage: string, percent: number) => void,
		): Promise<Partial<ConversionItem>> => {
			if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');

			const effectiveConfig = resolveItemConfig(item, configRef.current);
			const result = await convertImageInWorker(
				item.file,
				effectiveConfig,
				(stage, percent) => {
					if (signal.aborted) return;
					onProgress(stage, percent);
				},
			);

			if (signal.aborted) {
				if (result.dataUrl.startsWith('blob:')) {
					URL.revokeObjectURL(result.dataUrl);
				}
				throw new DOMException('Cancelled', 'AbortError');
			}
			if (
				item.result?.dataUrl.startsWith('blob:') &&
				item.result.dataUrl !== result.dataUrl
			) {
				URL.revokeObjectURL(item.result.dataUrl);
			}
			return { result, isStale: false };
		},
		[],
	);

	// ── URL cleanup callbacks ────────────────────────────────────────────
	const handleRemove = useCallback((item: ConversionItem) => {
		cleanupItemUrls(item);
		setSelectedItemId((prev) => (prev === item.id ? null : prev));
	}, []);

	const handleClear = useCallback((allItems: ConversionItem[]) => {
		cleanupAllItemUrls(allItems);
		clearBuiltPdfRef.current();
		setSelectedItemId(null);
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
	useEffect(() => () => cleanupAllItemUrls(itemsRef.current), []);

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

	// ── Per-file settings overrides ──────────────────────────────────────
	const setItemOverride = useCallback(
		(id: string, patch: Partial<ConverterConfig>) => {
			const globalConfig = configRef.current;
			setItems((prev) =>
				prev.map((item) => {
					if (item.id !== id || item.status === 'processing') return item;
					const nextOverride = mergeConverterOverride(item.override, patch, globalConfig);
					const prevEffective = resolveItemConfig(item, globalConfig);
					const nextEffective = resolveItemConfig(
						{ override: nextOverride },
						globalConfig,
					);
					if (
						item.status === 'done' &&
						!areConverterConfigsEqual(prevEffective, nextEffective)
					) {
						if (item.result?.dataUrl.startsWith('blob:')) {
							URL.revokeObjectURL(item.result.dataUrl);
						}
						return {
							...item,
							override: nextOverride,
							status: 'pending' as const,
							stage: '',
							progress: 0,
							error: undefined,
							result: undefined,
							isStale: true,
						};
					}
					return { ...item, override: nextOverride };
				}),
			);
		},
		[setItems],
	);

	const resetItemOverride = useCallback(
		(id: string) => {
			const globalConfig = configRef.current;
			setItems((prev) =>
				prev.map((item) => {
					if (item.id !== id || item.status === 'processing' || !item.override) {
						return item;
					}
					const changed = hasConverterOverride(item.override, globalConfig);
					if (item.status === 'done' && changed) {
						if (item.result?.dataUrl.startsWith('blob:')) {
							URL.revokeObjectURL(item.result.dataUrl);
						}
						return {
							...item,
							override: undefined,
							status: 'pending' as const,
							stage: '',
							progress: 0,
							error: undefined,
							result: undefined,
							isStale: true,
						};
					}
					return { ...item, override: undefined };
				}),
			);
		},
		[setItems],
	);

	const clearAllOverrides = useCallback(() => {
		const globalConfig = configRef.current;
		setItems((prev) =>
			prev.map((item) => {
				if (!item.override || item.status === 'processing') return item;
				const changed = hasConverterOverride(item.override, globalConfig);
				if (item.status === 'done' && changed) {
					if (item.result?.dataUrl.startsWith('blob:')) {
						URL.revokeObjectURL(item.result.dataUrl);
					}
					return {
						...item,
						override: undefined,
						status: 'pending' as const,
						stage: '',
						progress: 0,
						error: undefined,
						result: undefined,
						isStale: true,
					};
				}
				return { ...item, override: undefined };
			}),
		);
	}, [setItems]);

	// ── Downloads ────────────────────────────────────────────────────────
	const downloadOne = useCallback((id: string) => {
		downloadOneItem(itemsRef.current, id, 'converted');
	}, []);

	const downloadAll = useCallback(async () => {
		await downloadAllDeduped(itemsRef.current, 'converted', 'PicEdit', downloadOne);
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
	const {
		isBuildingPdf,
		pdfProgress,
		lastBuiltPdf,
		createPdf,
		shareBuiltPdf,
		downloadBuiltPdf,
		clearBuiltPdf,
	} = usePdfBuilder({
		itemsRef,
		configRef,
		showFeedback,
		handleShareResult,
	});
	useEffect(() => {
		clearBuiltPdfRef.current = clearBuiltPdf;
	}, [clearBuiltPdf]);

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
		savedOutputFormat: savedConfig.outputFormat,
		shortcutFormatOverride,
		setShortcutFormatOverride,
		dismissShortcutOverride,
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
		isProcessing,
		isBuildingPdf,
		pdfProgress,
		processingIds,
		stats,
	};
}
