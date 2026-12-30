'use client';

import { useCanShareFiles } from '@/hooks/useCanShareFiles';
import { useState, useCallback, useRef, useMemo, useEffect } from 'react';
import type {
	CropRect,
	FocalPoint,
	PerImageDims,
	ResizerConfig,
	ResizeItem,
} from '@/features/img-resizer/types';
import { DEFAULT_RESIZER_CONFIG } from '@/features/img-resizer/types';
import {
	calculateOutputDimensions,
	findPreset,
	RESIZER_CONFIG_STORAGE_KEY,
	sanitizeResizerConfig,
} from '@/features/img-resizer/lib/resizeUtils';
import {
	initResizeWorkers,
	resizeImageInWorker,
	terminateResizeWorkers,
} from '@/features/img-resizer/lib/resizeWorkerBridge';
import { formatBytes } from '@/lib/imageUtils';
import { formatFilenameTemplate } from '@/lib/filenameTemplate';
import { useBatchProcessor } from '@/hooks/useBatchProcessor';
import { createThumbnailItems, cleanupItemUrls, cleanupAllItemUrls } from '@/lib/thumbnailUtils';
import { createZipFromBlobs, streamZipToFilePicker, triggerBlobDownload } from '@/lib/zipUtils';
import { usePersistedConfig } from '@/hooks/usePersistedConfig';
import { buildOutputFile, shareFiles, type ShareResult } from '@/lib/shareUtils';

export { RESIZER_CONFIG_STORAGE_KEY, sanitizeResizerConfig };
export type { PerImageDims };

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
	perImageDims: PerImageDims;
	setPerImageDims: (
		id: string,
		width: number,
		height: number,
		crop?: CropRect,
		focalPoint?: FocalPoint,
	) => void;
	setFocalPoint: (id: string, focalPoint: FocalPoint | null) => void;
	clearPerImageDims: (id: string) => void;
	clearAllPerImageDims: (preserveFocalPoints?: boolean) => void;
}

function buildItemFilename(
	item: ResizeItem,
	config: ResizerConfig,
	index: number,
	total: number,
): string {
	const result = item.result;
	const preset = config.method === 'preset' ? findPreset(config.presetId) : undefined;
	return formatFilenameTemplate(config.filenameTemplate, {
		originalName: item.file.name,
		preset:
			preset?.id ?? (config.method === 'percentage' ? `${config.percentage}pct` : 'resized'),
		platform: preset?.platform ?? 'custom',
		width: result?.width ?? config.width,
		height: result?.height ?? config.height,
		index,
		total,
		ext: result?.format ?? 'jpg',
	});
}

export function useResize(): UseResizeReturn {
	const { config, setConfig, resetConfig, isHydrated } = usePersistedConfig<ResizerConfig>(
		RESIZER_CONFIG_STORAGE_KEY,
		DEFAULT_RESIZER_CONFIG,
		sanitizeResizerConfig,
	);
	const canShare = useCanShareFiles();
	const idCounter = useRef(0);

	useEffect(() => {
		initResizeWorkers();
		return () => terminateResizeWorkers();
	}, []);

	const [perImageDims, setPerImageDimsState] = useState<PerImageDims>(() => new Map());
	const perImageDimsRef = useRef(perImageDims);
	useEffect(() => {
		perImageDimsRef.current = perImageDims;
	}, [perImageDims]);

	const setPerImageDims = useCallback(
		(id: string, width: number, height: number, crop?: CropRect, focalPoint?: FocalPoint) => {
			setPerImageDimsState((prev) => {
				const next = new Map(prev);
				const existing = prev.get(id);
				const resolvedFocal = focalPoint ?? existing?.focalPoint;
				next.set(id, {
					width,
					height,
					...(crop !== undefined ? { crop } : {}),
					...(resolvedFocal !== undefined ? { focalPoint: resolvedFocal } : {}),
				});
				return next;
			});
		},
		[],
	);

	const setFocalPoint = useCallback((id: string, focalPoint: FocalPoint | null) => {
		setPerImageDimsState((prev) => {
			const next = new Map(prev);
			const existing = prev.get(id);
			if (focalPoint === null) {
				if (!existing) return prev;
				if (!existing.crop && existing.width <= 0) {
					next.delete(id);
				} else {
					next.set(id, {
						width: existing.width,
						height: existing.height,
						...(existing.crop !== undefined ? { crop: existing.crop } : {}),
					});
				}
				return next;
			}
			next.set(id, {
				width: existing?.width ?? 0,
				height: existing?.height ?? 0,
				focalPoint: {
					x: Math.max(0, Math.min(1, focalPoint.x)),
					y: Math.max(0, Math.min(1, focalPoint.y)),
				},
			});
			return next;
		});
	}, []);

	const clearPerImageDims = useCallback((id: string) => {
		setPerImageDimsState((prev) => {
			if (!prev.has(id)) return prev;
			const next = new Map(prev);
			next.delete(id);
			return next;
		});
	}, []);

	const clearAllPerImageDims = useCallback((preserveFocalPoints = false) => {
		setPerImageDimsState((prev) => {
			if (prev.size === 0) return prev;
			if (!preserveFocalPoints) return new Map();
			const next: PerImageDims = new Map();
			for (const [id, entry] of prev.entries()) {
				if (entry.focalPoint) {
					next.set(id, { width: 0, height: 0, focalPoint: entry.focalPoint });
				}
			}
			return next;
		});
	}, []);

	const configRef = useRef(config);
	useEffect(() => {
		configRef.current = config;
	}, [config]);

	const itemsRef = useRef<ResizeItem[]>([]);

	const processFn = useCallback(
		async (
			item: ResizeItem,
			signal: AbortSignal,
			onProgress: (stage: string, percent: number) => void,
		): Promise<Partial<ResizeItem>> => {
			if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');

			let effectiveConfig = configRef.current;
			const override = perImageDimsRef.current.get(item.id);
			const crop = override?.crop;
			const focalPoint = override?.focalPoint;

			if (override && override.width > 0 && override.height > 0) {
				effectiveConfig = {
					...effectiveConfig,
					method: 'dimensions' as const,
					width: override.width,
					height: override.height,
					lockAspectRatio: false,
					fit: override.crop ? 'cover' : effectiveConfig.fit,
				};
			}

			const result = await resizeImageInWorker(
				item.file,
				effectiveConfig,
				(stage, percent) => {
					if (signal.aborted) return;
					onProgress(stage, percent);
				},
				crop,
				focalPoint,
				signal,
			);

			if (signal.aborted) {
				if (result.dataUrl.startsWith('blob:')) URL.revokeObjectURL(result.dataUrl);
				throw new DOMException('Cancelled', 'AbortError');
			}

			// Revoke prior result Object URL on retry/re-resize
			const prevUrl = itemsRef.current.find((i) => i.id === item.id)?.result?.dataUrl;
			if (prevUrl && prevUrl !== result.dataUrl && prevUrl.startsWith('blob:')) {
				URL.revokeObjectURL(prevUrl);
			}

			return { result };
		},
		[],
	);

	const handleRemove = useCallback((item: ResizeItem) => {
		cleanupItemUrls(item);
		setPerImageDimsState((prev) => {
			if (!prev.has(item.id)) return prev;
			const next = new Map(prev);
			next.delete(item.id);
			return next;
		});
	}, []);

	const handleClear = useCallback((allItems: ResizeItem[]) => {
		cleanupAllItemUrls(allItems);
		setPerImageDimsState(new Map());
	}, []);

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

	useEffect(() => {
		itemsRef.current = items;
	}, [items]);

	// Cleanup all Object URLs on unmount
	useEffect(() => {
		return () => {
			cleanupAllItemUrls(itemsRef.current);
		};
	}, []);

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

	const downloadOne = useCallback((id: string) => {
		const list = itemsRef.current;
		const idx = list.findIndex((i) => i.id === id);
		const item = list[idx];
		if (!item?.result) return;
		const name = buildItemFilename(item, configRef.current, idx + 1, list.length);
		triggerBlobDownload(item.result.blob, name);
	}, []);

	const downloadAll = useCallback(async () => {
		const done = itemsRef.current.filter((i) => i.status === 'done' && i.result);
		if (done.length === 0) return;
		if (done.length === 1) {
			downloadOne(done[0]!.id);
			return;
		}
		const entries = done.map((item, idx) => ({
			name: buildItemFilename(item, configRef.current, idx + 1, done.length),
			blob: item.result!.blob,
		}));
		const zipName = `PicEdit-resized-${Math.random().toString(36).slice(2, 8)}.zip`;
		const streamed = await streamZipToFilePicker(entries, zipName);
		if (streamed === 'saved' || streamed === 'cancelled') return;
		const zip = await createZipFromBlobs(entries);
		triggerBlobDownload(zip, zipName);
	}, [downloadOne]);

	const shareOne = useCallback(async (id: string): Promise<ShareResult> => {
		const list = itemsRef.current;
		const idx = list.findIndex((i) => i.id === id);
		const item = list[idx];
		if (!item?.result) {
			return { status: 'error', message: 'Processed file is not ready to share.' };
		}
		const name = buildItemFilename(item, configRef.current, idx + 1, list.length);
		return shareFiles([buildOutputFile(item.result.blob, name, item.result.format)], {
			title: `Resized: ${item.file.name}`,
		});
	}, []);

	const shareAll = useCallback(async (): Promise<ShareResult> => {
		const done = itemsRef.current.filter((i) => i.status === 'done' && i.result);
		if (done.length === 0) {
			return { status: 'error', message: 'No completed files to share.' };
		}
		const files = done.map((item, idx) => {
			const name = buildItemFilename(item, configRef.current, idx + 1, done.length);
			return buildOutputFile(item.result!.blob, name, item.result!.format);
		});
		return shareFiles(files, { title: 'PicEdit Resized Images' });
	}, []);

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

	const getOutputDimensions = useCallback((item: ResizeItem) => {
		if (item.status === 'done' && item.result) {
			return { width: item.result.width, height: item.result.height };
		}
		if (item.originalWidth === 0) return { width: 0, height: 0 };
		const override = perImageDimsRef.current.get(item.id);
		if (override && override.width > 0 && override.height > 0) {
			return { width: override.width, height: override.height };
		}
		return calculateOutputDimensions(
			item.originalWidth,
			item.originalHeight,
			configRef.current,
		);
	}, []);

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
		setFocalPoint,
		clearPerImageDims,
		clearAllPerImageDims,
	};
}
