'use client';

import { useCanShareFiles } from '@/hooks/useCanShareFiles';
import { useState, useCallback, useRef, useMemo, useEffect } from 'react';
import type { TracerConfig, TracerItem } from '@/features/img-converter/types';
import {
	DEFAULT_TRACER_CONFIG,
	TRACER_CONFIG_STORAGE_KEY,
	sanitizeTracerConfig,
} from '@/features/img-converter/types';
import {
	initTracerWorkers,
	traceImageInWorker,
	terminateTracerWorkers,
} from '@/features/img-converter/lib/conversionWorkerBridge';
import { formatBytes } from '@/lib/imageUtils';
import { useBatchProcessor } from '@/hooks/useBatchProcessor';
import { createThumbnailItems, cleanupItemUrls, cleanupAllItemUrls } from '@/lib/thumbnailUtils';
import { createZip, downloadBlob } from '@/lib/zipUtils';
import { usePersistedConfig } from '@/hooks/usePersistedConfig';
import {
	shareOne as shareOneItem,
	shareAll as shareAllItems,
	type ShareResult,
	type ShareableItem,
} from '@/lib/shareUtils';
import type { ShareFeedback } from '@/features/img-converter/hooks/useConversion';

// ── Helpers ──────────────────────────────────────────────────────────────────

function toShareableTracerItems(items: TracerItem[]): ShareableItem[] {
	return items.map((item) => ({
		id: item.id,
		file: item.file,
		status: item.status,
		result: item.result ? { blob: item.result.blob, format: 'svg' } : undefined,
	}));
}

// ── Return type ──────────────────────────────────────────────────────────────

export interface UseTracerReturn {
	items: TracerItem[];
	config: TracerConfig;
	setConfig: (next: TracerConfig | ((prev: TracerConfig) => TracerConfig)) => void;
	resetConfig: () => void;
	isHydrated: boolean;
	addFiles: (files: File[]) => void;
	removeItem: (id: string) => void;
	clearAll: () => void;
	traceAll: () => Promise<void>;
	traceOne: (id: string) => Promise<void>;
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
	isProcessing: boolean;
	stats: {
		totalOriginal: number;
		totalSvg: number;
		doneCount: number;
		formattedOriginal: string;
		formattedSvg: string;
	};
}

// ── Hook ─────────────────────────────────────────────────────────────────────

export function useTracer(): UseTracerReturn {
	const { config, setConfig, resetConfig, isHydrated } = usePersistedConfig<TracerConfig>(
		TRACER_CONFIG_STORAGE_KEY,
		DEFAULT_TRACER_CONFIG,
		sanitizeTracerConfig,
	);
	const canShare = useCanShareFiles();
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
		(result: ShareResult) => {
			if (result.status === 'shared') {
				showFeedback('success', 'SVG shared successfully.');
			} else if (result.status === 'blocked') {
				showFeedback('info', 'Tap Share again to open your share menu.');
			} else if (result.status === 'unsupported') {
				const msg =
					result.message && result.message.includes('multiple files')
						? result.message
						: 'Direct sharing works on mobile (Android/iOS) over HTTPS — use Download here on PC.';
				showFeedback('info', msg);
			} else if (result.status === 'error') {
				showFeedback('error', result.message || 'Could not share SVG.');
			}
		},
		[showFeedback],
	);

	// ── Init worker pool on mount, cleanup on unmount ──────────
	useEffect(() => {
		initTracerWorkers();
		return () => {
			if (feedbackTimerRef.current !== null) {
				window.clearTimeout(feedbackTimerRef.current);
			}
			terminateTracerWorkers();
		};
	}, []);

	const configRef = useRef(config);
	useEffect(() => {
		configRef.current = config;
	}, [config]);

	// ── Process function ──────────────────────────────────────────────────
	const processFn = useCallback(
		async (
			item: TracerItem,
			signal: AbortSignal,
			onProgress: (stage: string, percent: number) => void,
		): Promise<Partial<TracerItem>> => {
			if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');

			const result = await traceImageInWorker(
				item.file,
				configRef.current,
				(stage, percent) => {
					if (signal.aborted) return;
					onProgress(stage, percent);
				},
			);

			if (signal.aborted) {
				URL.revokeObjectURL(result.url);
				throw new DOMException('Cancelled', 'AbortError');
			}

			if (item.result?.url && item.result.url !== result.url) {
				URL.revokeObjectURL(item.result.url);
			}

			return { result };
		},
		[],
	);

	// ── Cleanup callbacks ─────────────────────────────────────────────────
	const handleRemove = useCallback((item: TracerItem) => {
		cleanupItemUrls(item);
		if (item.result?.url) URL.revokeObjectURL(item.result.url);
	}, []);

	const handleClear = useCallback((allItems: TracerItem[]) => {
		cleanupAllItemUrls(allItems);
		for (const item of allItems) {
			if (item.result?.url) URL.revokeObjectURL(item.result.url);
		}
	}, []);

	// ── Batch processor ───────────────────────────────────────────────────
	const {
		items,
		processOne: traceOne,
		processAll: traceAll,
		retryOne,
		retryAll,
		cancelOne,
		cancelAll,
		removeItem,
		clearAll,
		addItems,
		isProcessing,
	} = useBatchProcessor<TracerItem>({
		processFn,
		onRemove: handleRemove,
		onClear: handleClear,
	});

	const itemsRef = useRef(items);
	useEffect(() => {
		itemsRef.current = items;
	}, [items]);
	useEffect(() => () => cleanupAllItemUrls(itemsRef.current), []);

	// ── Add files ─────────────────────────────────────────────────────────
	const addFiles = useCallback(
		(files: File[]) => {
			createThumbnailItems(
				files,
				'svg',
				idCounter,
				({ id, file, preview, thumbnail, width, height }) =>
					({
						id,
						file,
						preview,
						thumbnail,
						originalWidth: width,
						originalHeight: height,
						status: 'pending' as const,
						stage: '',
						progress: 0,
					}) as TracerItem,
			).then((newItems) => {
				if (newItems.length > 0) addItems(newItems);
			});
		},
		[addItems],
	);

	// ── Downloads ─────────────────────────────────────────────────────────
	const downloadOne = useCallback((id: string) => {
		const item = itemsRef.current.find((i) => i.id === id);
		if (!item?.result) return;
		const name = item.file.name.replace(/\.[^.]+$/, '') + '-traced.svg';
		const url = URL.createObjectURL(item.result.blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = name;
		a.click();
		window.setTimeout(() => URL.revokeObjectURL(url), 1000);
	}, []);

	const downloadAll = useCallback(async () => {
		const done = itemsRef.current.filter((i) => i.status === 'done' && i.result);
		if (done.length === 0) return;

		if (done.length === 1) {
			const first = done[0];
			if (first) downloadOne(first.id);
			return;
		}

		const entries = await Promise.all(
			done.map(async (item) => {
				const name = item.file.name.replace(/\.[^.]+$/, '') + '-traced.svg';
				const buf = await item.result!.blob.arrayBuffer();
				return { name, data: new Uint8Array(buf) };
			}),
		);

		const randomSuffix = Math.random().toString(36).substring(2, 8);
		const zip = createZip(entries);
		downloadBlob(zip, `PicEdit-traced-${randomSuffix}.zip`);
	}, [downloadOne]);

	// ── Web Share ─────────────────────────────────────────────────────────
	const shareOne = useCallback(
		async (id: string) => {
			const res = await shareOneItem(
				toShareableTracerItems(itemsRef.current),
				id,
				'traced',
				'PicEdit SVG Trace',
			);
			handleShareResult(res);
		},
		[handleShareResult],
	);

	const shareAll = useCallback(async () => {
		const res = await shareAllItems(
			toShareableTracerItems(itemsRef.current),
			'traced',
			'PicEdit SVG Traces',
		);
		handleShareResult(res);
	}, [handleShareResult]);

	// ── Stats ─────────────────────────────────────────────────────────────
	const stats = useMemo(() => {
		const done = items.filter((i) => i.status === 'done' && i.result);
		const totalOriginal = done.reduce((s, i) => s + i.result!.originalSize, 0);
		const totalSvg = done.reduce((s, i) => s + i.result!.svgSize, 0);
		return {
			totalOriginal,
			totalSvg,
			doneCount: done.length,
			formattedOriginal: formatBytes(totalOriginal),
			formattedSvg: formatBytes(totalSvg),
		};
	}, [items]);

	return {
		items,
		config,
		setConfig,
		resetConfig,
		isHydrated,
		addFiles,
		removeItem,
		clearAll,
		traceAll,
		traceOne,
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
		stats,
	};
}
