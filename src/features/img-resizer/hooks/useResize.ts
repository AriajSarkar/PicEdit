'use client';

import { useCanShareFiles } from '@/hooks/useCanShareFiles';
import { useState, useCallback, useRef, useMemo, useEffect } from 'react';
import type { ResizerConfig, ResizeItem } from '@/features/img-resizer/types';
import { DEFAULT_RESIZER_CONFIG, RESIZE_PRESETS } from '@/features/img-resizer/types';
import { calculateOutputDimensions } from '@/features/img-resizer/lib/resizeUtils';
import {
	initResizeWorkers,
	resizeImageInWorker,
	terminateResizeWorkers,
} from '@/features/img-resizer/lib/resizeWorkerBridge';
import { formatBytes } from '@/lib/imageUtils';
import { useBatchProcessor } from '@/hooks/useBatchProcessor';
import { createThumbnailItems, cleanupItemUrls, cleanupAllItemUrls } from '@/lib/thumbnailUtils';
import {
	downloadOne as downloadOneItem,
	downloadAll as downloadAllItems,
} from '@/lib/downloadUtils';
import { usePersistedConfig } from '@/hooks/usePersistedConfig';
import {
	shareOne as shareOneItem,
	shareAll as shareAllItems,
	type ShareResult,
} from '@/lib/shareUtils';

// ── Persistence ──────────────────────────────────────────────────────────────

export const RESIZER_CONFIG_STORAGE_KEY = 'picedit:resizer-config:v1';

const VALID_METHODS = new Set<ResizerConfig['method']>(['dimensions', 'percentage', 'preset']);
const VALID_FITS = new Set<ResizerConfig['fit']>(['contain', 'cover', 'stretch']);
const VALID_OUTPUT_FORMATS = new Set<ResizerConfig['outputFormat']>([
	'preserve',
	'jpeg',
	'png',
	'webp',
]);
const VALID_PRESET_IDS = new Set(RESIZE_PRESETS.map((p) => p.id));

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
	return Math.max(min, Math.min(max, Math.round(value)));
}

function clampFloat(value: unknown, min: number, max: number, fallback: number): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
	return Math.max(min, Math.min(max, value));
}

export function sanitizeResizerConfig(
	raw: Partial<ResizerConfig>,
	defaults: ResizerConfig,
): ResizerConfig {
	return {
		method:
			typeof raw.method === 'string' &&
			VALID_METHODS.has(raw.method as ResizerConfig['method'])
				? (raw.method as ResizerConfig['method'])
				: defaults.method,
		width: clampInt(raw.width, 1, 16384, defaults.width),
		height: clampInt(raw.height, 1, 16384, defaults.height),
		lockAspectRatio:
			typeof raw.lockAspectRatio === 'boolean'
				? raw.lockAspectRatio
				: defaults.lockAspectRatio,
		percentage: clampInt(raw.percentage, 1, 500, defaults.percentage),
		presetId:
			typeof raw.presetId === 'string' &&
			(raw.presetId === '' || VALID_PRESET_IDS.has(raw.presetId))
				? raw.presetId
				: defaults.presetId,
		fit:
			typeof raw.fit === 'string' && VALID_FITS.has(raw.fit as ResizerConfig['fit'])
				? (raw.fit as ResizerConfig['fit'])
				: defaults.fit,
		outputFormat:
			typeof raw.outputFormat === 'string' &&
			VALID_OUTPUT_FORMATS.has(raw.outputFormat as ResizerConfig['outputFormat'])
				? (raw.outputFormat as ResizerConfig['outputFormat'])
				: defaults.outputFormat,
		quality: clampFloat(raw.quality, 0.1, 1, defaults.quality),
	};
}

// ── Return type ──────────────────────────────────────────────────────────────

/** Per-image dimension overrides (from visual resizer adjustments) */
export type PerImageDims = Map<
	string,
	{ width: number; height: number; cropX?: number; cropY?: number }
>;

export interface UseResizeReturn {
	items: ResizeItem[];
	config: ResizerConfig;
	setConfig: (config: ResizerConfig | ((prev: ResizerConfig) => ResizerConfig)) => void;
	resetConfig: () => void;
	isHydrated: boolean;
	addFiles: (files: File[]) => void;
	removeItem: (id: string) => void;
	clearAll: () => void;
	resizeAll: () => Promise<void>;
	resizeOne: (id: string) => Promise<void>;
	retryOne: (id: string) => Promise<void>;
	retryAll: () => Promise<void>;
	cancelOne: (id: string) => void;
	cancelAll: () => void;
	downloadOne: (id: string) => void;
	downloadAll: () => Promise<void>;
	canShare: boolean;
	shareOne: (id: string) => Promise<ShareResult>;
	shareAll: () => Promise<ShareResult>;
	isProcessing: boolean;
	processingIds: string[];
	stats: {
		totalOriginal: number;
		totalResized: number;
		doneCount: number;
		formattedOriginal: string;
		formattedResized: string;
	};
	getOutputDimensions: (item: ResizeItem) => { width: number; height: number };
	/** Per-image dimension overrides — set by visual resizer, used at resize/download time */
	perImageDims: PerImageDims;
	setPerImageDims: (
		id: string,
		width: number,
		height: number,
		cropX?: number,
		cropY?: number,
	) => void;
	clearPerImageDims: (id: string) => void;
	clearAllPerImageDims: () => void;
}

// ── Hook ─────────────────────────────────────────────────────────────────────

export function useResize(): UseResizeReturn {
	const { config, setConfig, resetConfig, isHydrated } = usePersistedConfig<ResizerConfig>(
		RESIZER_CONFIG_STORAGE_KEY,
		DEFAULT_RESIZER_CONFIG,
		sanitizeResizerConfig,
	);
	const canShare = useCanShareFiles();
	const idCounter = useRef(0);

	// ── Init resize worker pool on mount, cleanup on unmount ──────────
	useEffect(() => {
		initResizeWorkers();
		return () => terminateResizeWorkers();
	}, []);

	/** Per-image dimension overrides from visual resizer adjustments */
	const [perImageDims, setPerImageDimsState] = useState<PerImageDims>(() => new Map());
	const perImageDimsRef = useRef(perImageDims);
	useEffect(() => {
		perImageDimsRef.current = perImageDims;
	}, [perImageDims]);

	const setPerImageDims = useCallback(
		(id: string, width: number, height: number, cropX?: number, cropY?: number) => {
			setPerImageDimsState((prev) => {
				const next = new Map(prev);
				next.set(id, {
					width,
					height,
					...(cropX !== undefined ? { cropX } : {}),
					...(cropY !== undefined ? { cropY } : {}),
				});
				return next;
			});
		},
		[],
	);

	const clearPerImageDims = useCallback((id: string) => {
		setPerImageDimsState((prev) => {
			if (!prev.has(id)) return prev;
			const next = new Map(prev);
			next.delete(id);
			return next;
		});
	}, []);

	const clearAllPerImageDims = useCallback(() => {
		setPerImageDimsState((prev) => (prev.size === 0 ? prev : new Map()));
	}, []);

	const configRef = useRef(config);
	useEffect(() => {
		configRef.current = config;
	}, [config]);

	// ── Process function ──────────────────────────────────────────────────
	const processFn = useCallback(
		async (
			item: ResizeItem,
			signal: AbortSignal,
			onProgress: (stage: string, percent: number) => void,
		): Promise<Partial<ResizeItem>> => {
			if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');

			// Build effective config: apply per-image dimension overrides if available
			let effectiveConfig = configRef.current;
			const dims = perImageDimsRef.current.get(item.id);
			let crop: { x: number; y: number; w: number; h: number } | undefined;
			if (dims) {
				// Visual resizer already handles aspect ratio during drag —
				// these ARE the exact desired output dims. Override lockAspectRatio
				// so calculateOutputDimensions doesn't apply contain-fit AGAIN.
				effectiveConfig = {
					...effectiveConfig,
					method: 'dimensions' as const,
					width: dims.width,
					height: dims.height,
					lockAspectRatio: false,
				};
				// If crop coordinates are set, build crop region in original-image pixels
				if (
					dims.cropX !== undefined &&
					dims.cropX !== null &&
					dims.cropY !== undefined &&
					dims.cropY !== null
				) {
					const clampedW = Math.max(
						1,
						Math.min(Math.round(dims.width), item.originalWidth),
					);
					const clampedH = Math.max(
						1,
						Math.min(Math.round(dims.height), item.originalHeight),
					);
					const maxX = Math.max(0, item.originalWidth - clampedW);
					const maxY = Math.max(0, item.originalHeight - clampedH);
					crop = {
						x: Math.max(0, Math.min(Math.round(dims.cropX), maxX)),
						y: Math.max(0, Math.min(Math.round(dims.cropY), maxY)),
						w: clampedW,
						h: clampedH,
					};
				}
			}

			const result = await resizeImageInWorker(
				item.file,
				effectiveConfig,
				(stage, percent) => {
					if (signal.aborted) return;
					onProgress(stage, percent);
				},
				crop,
			);

			if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
			return { result };
		},
		[],
	);

	// ── Cleanup callbacks ─────────────────────────────────────────────────
	const handleRemove = useCallback((item: ResizeItem) => {
		cleanupItemUrls(item);
	}, []);

	const handleClear = useCallback((allItems: ResizeItem[]) => {
		cleanupAllItemUrls(allItems);
	}, []);

	// ── Batch processor ───────────────────────────────────────────────────
	const {
		items,
		processOne: resizeOne,
		processAll: resizeAll,
		retryOne,
		retryAll,
		cancelOne,
		cancelAll,
		removeItem,
		clearAll,
		addItems,
		isProcessing,
	} = useBatchProcessor<ResizeItem>({
		processFn,
		onRemove: handleRemove,
		onClear: handleClear,
	});

	const itemsRef = useRef(items);
	useEffect(() => {
		itemsRef.current = items;
	}, [items]);

	// ── Add files ─────────────────────────────────────────────────────────
	const addFiles = useCallback(
		(files: File[]) => {
			createThumbnailItems(
				files,
				'rsz',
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
					}) as ResizeItem,
			).then((newItems) => {
				if (newItems.length > 0) addItems(newItems);
			});
		},
		[addItems],
	);

	// ── Downloads & Share ─────────────────────────────────────────────────
	const downloadOne = useCallback((id: string) => {
		downloadOneItem(itemsRef.current, id, 'resized');
	}, []);

	const downloadAll = useCallback(async () => {
		await downloadAllItems(itemsRef.current, 'resized', 'PicEdit-resized', downloadOne);
	}, [downloadOne]);

	const shareOne = useCallback(async (id: string): Promise<ShareResult> => {
		const item = itemsRef.current.find((i) => i.id === id);
		return shareOneItem(
			itemsRef.current,
			id,
			'resized',
			item ? `Resized: ${item.file.name}` : 'Resized image',
		);
	}, []);

	const shareAll = useCallback(async (): Promise<ShareResult> => {
		return shareAllItems(itemsRef.current, 'resized', 'PicEdit Resized Images');
	}, []);

	// ── Stats ─────────────────────────────────────────────────────────────
	const stats = useMemo(() => {
		const done = items.filter((i) => i.status === 'done' && i.result);
		const totalOriginal = done.reduce((s, i) => s + i.result!.originalSize, 0);
		const totalResized = done.reduce((s, i) => s + i.result!.newSize, 0);
		return {
			totalOriginal,
			totalResized,
			doneCount: done.length,
			formattedOriginal: formatBytes(totalOriginal),
			formattedResized: formatBytes(totalResized),
		};
	}, [items]);

	const getOutputDimensions = useCallback(
		(item: ResizeItem) => {
			if (item.status === 'done' && item.result) {
				return { width: item.result.width, height: item.result.height };
			}
			if (item.originalWidth === 0) return { width: 0, height: 0 };
			// Check per-image overrides first — visual resizer dims are exact, no re-fitting
			const dims = perImageDimsRef.current.get(item.id);
			if (dims) {
				return calculateOutputDimensions(item.originalWidth, item.originalHeight, {
					...configRef.current,
					method: 'dimensions' as const,
					width: dims.width,
					height: dims.height,
					lockAspectRatio: false,
				});
			}
			return calculateOutputDimensions(
				item.originalWidth,
				item.originalHeight,
				configRef.current,
			);
		},
		[], // stable — reads config from ref
	);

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
		clearPerImageDims,
		clearAllPerImageDims,
	};
}
