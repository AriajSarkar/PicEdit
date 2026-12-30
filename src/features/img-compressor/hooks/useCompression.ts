'use client';

import { useCallback, useRef, useMemo, useEffect, useState } from 'react';
import type { CompressorConfig } from '@/features/img-compressor/types';
import {
	COMPRESSOR_STORAGE_KEY,
	DEFAULT_COMPRESSOR_CONFIG,
	sanitizeCompressorConfig,
} from '@/features/img-compressor/types';
import type { CompressedResult } from '@/features/img-compressor/lib/compressionUtils';
import {
	areCompressorConfigsEqual,
	estimateCompressedSize,
	hasCompressorOverride,
	mergeCompressorOverride,
	resolveItemCompressorConfig,
} from '@/features/img-compressor/lib/compressorMeta';
import {
	initCompressionWorkers,
	compressImageInWorker,
	terminateCompressionWorkers,
} from '@/features/img-compressor/lib/compressionWorkerBridge';
import { formatBytes } from '@/lib/imageUtils';
import { useBatchProcessor } from '@/hooks/useBatchProcessor';
import { usePersistedConfig } from '@/hooks/usePersistedConfig';
import { useCanShareFiles } from '@/hooks/useCanShareFiles';
import type { BatchItem } from '@/types/batch';
import { createThumbnailItems, cleanupItemUrls, cleanupAllItemUrls } from '@/lib/thumbnailUtils';
import {
	downloadOne as downloadOneItem,
	downloadAll as downloadAllItems,
} from '@/lib/downloadUtils';
import {
	shareOne as shareOneItem,
	shareAll as shareAllItems,
	type ShareResult,
} from '@/lib/shareUtils';

const DESKTOP_SHARE_HINT =
	'Direct sharing works on mobile (Android/iOS) over HTTPS — use Download here on PC.';

export interface ShareFeedback {
	type: 'success' | 'error' | 'info';
	text: string;
}

// ── Types ────────────────────────────────────────────────────────────────────

export interface CompressionItem extends BatchItem {
	file: File;
	preview: string;
	/** Tiny ~88px JPEG thumbnail for list rendering (saves GPU memory vs full-res preview) */
	thumbnail: string;
	/** Optional per-file settings layered over global CompressorConfig */
	override?: Partial<CompressorConfig> | undefined;
	result?: CompressedResult | undefined;
}

// ── Return type ──────────────────────────────────────────────────────────────

export interface UseCompressionReturn {
	items: CompressionItem[];
	config: CompressorConfig;
	setConfig: (config: CompressorConfig | ((prev: CompressorConfig) => CompressorConfig)) => void;
	resetConfig: () => void;
	selectedItemId: string | null;
	setSelectedItemId: (id: string | null) => void;
	setItemOverride: (id: string, patch: Partial<CompressorConfig>) => void;
	resetItemOverride: (id: string) => void;
	clearAllOverrides: () => void;
	isHydrated: boolean;
	addFiles: (files: File[]) => void;
	removeItem: (id: string) => void;
	clearAll: () => void;
	compressAll: () => Promise<void>;
	compressOne: (id: string) => Promise<void>;
	retryOne: (id: string) => Promise<void>;
	retryAll: () => Promise<void>;
	cancelOne: (id: string) => void;
	cancelAll: () => void;
	downloadOne: (id: string) => void;
	downloadAll: () => Promise<void>;
	canShare: boolean;
	shareOne: (id: string) => Promise<ShareResult>;
	shareAll: () => Promise<ShareResult>;
	shareFeedback: ShareFeedback | null;
	clearShareFeedback: () => void;
	isProcessing: boolean;
	processingIds: string[];
	stats: {
		totalOriginal: number;
		totalCompressed: number;
		totalSaved: number;
		savedPercent: number;
		formattedOriginal: string;
		formattedCompressed: string;
		formattedSaved: string;
		increased: boolean;
	};
	getEstimate: (item: CompressionItem) => number;
	estimatedStats: {
		totalEstimated: number;
		estimatedSavedPercent: number;
		formattedEstimated: string;
	};
}

// ── Hook ─────────────────────────────────────────────────────────────────────

export function useCompression(): UseCompressionReturn {
	const { config, setConfig, resetConfig, isHydrated } = usePersistedConfig<CompressorConfig>(
		COMPRESSOR_STORAGE_KEY,
		DEFAULT_COMPRESSOR_CONFIG,
		sanitizeCompressorConfig,
	);
	const canShare = useCanShareFiles();
	const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
	const [shareFeedback, setShareFeedback] = useState<ShareFeedback | null>(null);
	const feedbackTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
	const idCounter = useRef(0);
	const prevResultUrlsRef = useRef<Set<string>>(new Set());

	useEffect(() => () => clearTimeout(feedbackTimerRef.current), []);

	// ── Init compression worker pool on mount, cleanup on unmount ─────
	useEffect(() => {
		initCompressionWorkers();
		return () => terminateCompressionWorkers();
	}, []);

	// Always read latest config inside processFn without changing its reference
	const configRef = useRef(config);
	useEffect(() => {
		configRef.current = config;
	}, [config]);

	// ── Process function fed to the global batch processor ────────────────
	const processFn = useCallback(
		async (
			item: CompressionItem,
			signal: AbortSignal,
			onProgress: (stage: string, percent: number) => void,
		): Promise<Partial<CompressionItem>> => {
			if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');

			const effectiveConfig = resolveItemCompressorConfig(configRef.current, item.override);
			const result = await compressImageInWorker(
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
			return { result };
		},
		[],
	);

	// ── URL cleanup callbacks ────────────────────────────────────────────
	const handleRemove = useCallback((item: CompressionItem) => {
		const resultUrl = item.result?.dataUrl;
		if (resultUrl) prevResultUrlsRef.current.delete(resultUrl);
		cleanupItemUrls(item);
		setSelectedItemId((prev) => (prev === item.id ? null : prev));
	}, []);

	const handleClear = useCallback((allItems: CompressionItem[]) => {
		prevResultUrlsRef.current.clear();
		cleanupAllItemUrls(allItems);
		setSelectedItemId(null);
	}, []);

	// ── Delegate to global batch processor ───────────────────────────────
	const {
		items,
		processOne: compressOne,
		processAll: compressAll,
		retryOne,
		retryAll,
		cancelOne,
		cancelAll,
		removeItem,
		clearAll,
		addItems,
		setItems,
		isProcessing,
	} = useBatchProcessor<CompressionItem>({
		processFn,
		onRemove: handleRemove,
		onClear: handleClear,
	});

	// Stable ref to items for download helpers and unmount cleanup
	const itemsRef = useRef(items);
	useEffect(() => {
		itemsRef.current = items;
		const nextUrls = new Set<string>();
		for (const item of items) {
			const url = item.result?.dataUrl;
			if (url && url.startsWith('blob:')) {
				nextUrls.add(url);
			}
		}
		for (const prevUrl of prevResultUrlsRef.current) {
			if (!nextUrls.has(prevUrl)) {
				URL.revokeObjectURL(prevUrl);
			}
		}
		prevResultUrlsRef.current = nextUrls;
	}, [items]);

	useEffect(
		() => () => {
			cleanupAllItemUrls(itemsRef.current);
			for (const url of prevResultUrlsRef.current) {
				URL.revokeObjectURL(url);
			}
			prevResultUrlsRef.current.clear();
		},
		[],
	);

	// ── Add files (wraps addItems with File → CompressionItem mapping) ───
	// Generates tiny 88px JPEG thumbnails at add-time so the list never renders
	// full-resolution multi-MB images in 48×48 slots (major GPU/scroll perf win).
	const addFiles = useCallback(
		(files: File[]) => {
			createThumbnailItems(
				files,
				'img',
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
					}) as CompressionItem,
			).then((newItems) => {
				if (newItems.length > 0) addItems(newItems);
			});
		},
		[addItems],
	);

	// ── Per-file settings overrides ──────────────────────────────────────
	const resetItemForOverride = (
		item: CompressionItem,
		override: Partial<CompressorConfig> | undefined,
		resetDone: boolean,
	): CompressionItem =>
		resetDone && item.status === 'done'
			? {
					...item,
					override,
					status: 'pending' as const,
					stage: '',
					progress: 0,
					error: undefined,
					result: undefined,
				}
			: { ...item, override };

	const setItemOverride = useCallback(
		(id: string, patch: Partial<CompressorConfig>) => {
			const globalConfig = configRef.current;
			setItems((prev) =>
				prev.map((item) => {
					if (item.id !== id || item.status === 'processing') return item;
					const nextOverride = mergeCompressorOverride(
						item.override,
						patch,
						globalConfig,
					);
					const changed = !areCompressorConfigsEqual(
						resolveItemCompressorConfig(globalConfig, item.override),
						resolveItemCompressorConfig(globalConfig, nextOverride),
					);
					return resetItemForOverride(item, nextOverride, changed);
				}),
			);
		},
		[setItems],
	);

	const resetItemOverride = useCallback(
		(id: string) => {
			const globalConfig = configRef.current;
			setItems((prev) =>
				prev.map((item) =>
					item.id !== id || item.status === 'processing' || !item.override
						? item
						: resetItemForOverride(
								item,
								undefined,
								hasCompressorOverride(globalConfig, item.override),
							),
				),
			);
		},
		[setItems],
	);

	const clearAllOverrides = useCallback(() => {
		const globalConfig = configRef.current;
		setItems((prev) =>
			prev.map((item) =>
				!item.override || item.status === 'processing'
					? item
					: resetItemForOverride(
							item,
							undefined,
							hasCompressorOverride(globalConfig, item.override),
						),
			),
		);
	}, [setItems]);

	// ── Downloads & Share ────────────────────────────────────────────────
	const downloadOne = useCallback((id: string) => {
		downloadOneItem(itemsRef.current, id, 'compressed');
	}, []);

	const downloadAll = useCallback(async () => {
		await downloadAllItems(itemsRef.current, 'compressed', 'PicEdit', downloadOne);
	}, [downloadOne]);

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
			const text =
				!result.message ||
				result.message === 'Sharing files is not supported on this browser.'
					? DESKTOP_SHARE_HINT
					: result.message;
			setShareFeedback({ type: 'info', text });
		} else {
			setShareFeedback({ type: 'error', text: result.message || 'Could not share image.' });
		}
		feedbackTimerRef.current = setTimeout(() => setShareFeedback(null), 4000);
	}, []);

	const clearShareFeedback = useCallback(() => {
		clearTimeout(feedbackTimerRef.current);
		setShareFeedback(null);
	}, []);

	const shareOne = useCallback(
		async (id: string): Promise<ShareResult> => {
			const item = itemsRef.current.find((i) => i.id === id);
			const result = await shareOneItem(
				itemsRef.current,
				id,
				'compressed',
				item ? `Compressed: ${item.file.name}` : 'Compressed image',
			);
			showShareFeedback(result);
			return result;
		},
		[showShareFeedback],
	);

	const shareAll = useCallback(async (): Promise<ShareResult> => {
		const result = await shareAllItems(
			itemsRef.current,
			'compressed',
			'PicEdit Compressed Images',
		);
		showShareFeedback(result);
		return result;
	}, [showShareFeedback]);

	// ── Stats & estimates ────────────────────────────────────────────────
	const stats = useMemo(() => {
		const done = items.filter((i) => i.status === 'done' && i.result);
		const totalOriginal = done.reduce((s, i) => s + i.result!.originalSize, 0);
		const totalCompressed = done.reduce((s, i) => s + i.result!.compressedSize, 0);
		const totalSaved = totalOriginal - totalCompressed;
		return {
			totalOriginal,
			totalCompressed,
			totalSaved,
			savedPercent: totalOriginal > 0 ? (totalSaved / totalOriginal) * 100 : 0,
			formattedOriginal: formatBytes(totalOriginal),
			formattedCompressed: formatBytes(totalCompressed),
			formattedSaved: formatBytes(Math.abs(totalSaved)),
			increased: totalSaved < 0,
		};
	}, [items]);

	const getEstimate = useCallback(
		(item: CompressionItem) => {
			if (item.status === 'done' && item.result) return item.result.compressedSize;
			return estimateCompressedSize(
				item.file.size,
				resolveItemCompressorConfig(config, item.override),
			);
		},
		[config],
	);

	const estimatedStats = useMemo(() => {
		const totalOriginal = items.reduce((s, i) => s + i.file.size, 0);
		const totalEstimated = items.reduce((s, i) => {
			if (i.status === 'done' && i.result) return s + i.result.compressedSize;
			return (
				s +
				estimateCompressedSize(i.file.size, resolveItemCompressorConfig(config, i.override))
			);
		}, 0);
		const saved = totalOriginal - totalEstimated;
		return {
			totalEstimated,
			estimatedSavedPercent: totalOriginal > 0 ? (saved / totalOriginal) * 100 : 0,
			formattedEstimated: formatBytes(totalEstimated),
		};
	}, [items, config]);

	const processingIds = useMemo(
		() => items.filter((i) => i.status === 'processing').map((i) => i.id),
		[items],
	);

	return {
		items,
		config,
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
		compressAll,
		compressOne,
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
		isProcessing,
		processingIds,
		stats,
		getEstimate,
		estimatedStats,
	};
}
