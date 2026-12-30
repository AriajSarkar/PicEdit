'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
	CarouselSliceOutput,
	FocalPoint,
	PackOutputItem,
	ResizerConfig,
	ResizeItem,
} from '@/features/img-resizer/types';
import {
	resizePackInWorker,
	sliceCarouselInWorker,
} from '@/features/img-resizer/lib/resizeWorkerBridge';
import { formatFilenameTemplate } from '@/lib/filenameTemplate';
import { createZipFromBlobs, streamZipToFilePicker, triggerBlobDownload } from '@/lib/zipUtils';
import { buildOutputFile, shareFiles, type ShareResult } from '@/lib/shareUtils';

function revokePackUrls(items: PackOutputItem[]): void {
	for (const item of items) {
		if (item.url.startsWith('blob:')) URL.revokeObjectURL(item.url);
	}
}

function revokeCarouselUrls(items: CarouselSliceOutput[]): void {
	for (const item of items) {
		if (item.url.startsWith('blob:')) URL.revokeObjectURL(item.url);
	}
}

async function exportEntriesAsZip(
	entries: { name: string; blob: Blob }[],
	zipName: string,
): Promise<void> {
	if (entries.length === 0) return;
	const streamed = await streamZipToFilePicker(entries, zipName);
	if (streamed === 'saved' || streamed === 'cancelled') return;
	const zip = await createZipFromBlobs(entries);
	triggerBlobDownload(zip, zipName);
}

export interface UsePackAndCarouselOptions {
	configRef: React.RefObject<ResizerConfig>;
	getItem: (itemId?: string) => ResizeItem | undefined;
	getFocalPoint: (itemId: string) => FocalPoint | undefined;
}

export function usePackAndCarousel({
	configRef,
	getItem,
	getFocalPoint,
}: UsePackAndCarouselOptions) {
	const [packOutputs, setPackOutputs] = useState<PackOutputItem[]>([]);
	const [packSourceName, setPackSourceName] = useState('image');
	const [packBusy, setPackBusy] = useState(false);
	const [packProgress, setPackProgress] = useState<{ stage: string; percent: number }>({
		stage: '',
		percent: 0,
	});
	const [packError, setPackError] = useState<string | null>(null);

	const [carouselOutputs, setCarouselOutputs] = useState<CarouselSliceOutput[]>([]);
	const [carouselSourceName, setCarouselSourceName] = useState('image');
	const [carouselBusy, setCarouselBusy] = useState(false);
	const [carouselProgress, setCarouselProgress] = useState<{ stage: string; percent: number }>({
		stage: '',
		percent: 0,
	});
	const [carouselError, setCarouselError] = useState<string | null>(null);

	const packOutputsRef = useRef(packOutputs);
	const carouselOutputsRef = useRef(carouselOutputs);
	const packAbortRef = useRef<AbortController | null>(null);
	const carouselAbortRef = useRef<AbortController | null>(null);

	useEffect(() => {
		packOutputsRef.current = packOutputs;
	}, [packOutputs]);
	useEffect(() => {
		carouselOutputsRef.current = carouselOutputs;
	}, [carouselOutputs]);

	useEffect(() => {
		return () => {
			packAbortRef.current?.abort();
			carouselAbortRef.current?.abort();
			revokePackUrls(packOutputsRef.current);
			revokeCarouselUrls(carouselOutputsRef.current);
		};
	}, []);

	const clearPack = useCallback(() => {
		packAbortRef.current?.abort();
		revokePackUrls(packOutputsRef.current);
		setPackOutputs([]);
		setPackError(null);
		setPackProgress({ stage: '', percent: 0 });
	}, []);

	const clearCarousel = useCallback(() => {
		carouselAbortRef.current?.abort();
		revokeCarouselUrls(carouselOutputsRef.current);
		setCarouselOutputs([]);
		setCarouselError(null);
		setCarouselProgress({ stage: '', percent: 0 });
	}, []);

	const generatePack = useCallback(
		async (itemId?: string) => {
			const item = getItem(itemId);
			if (!item) return;
			packAbortRef.current?.abort();
			const controller = new AbortController();
			packAbortRef.current = controller;

			setPackBusy(true);
			setPackError(null);
			setPackProgress({ stage: 'Starting pack', percent: 5 });
			setPackSourceName(item.file.name);

			try {
				const outputs = await resizePackInWorker(
					item.file,
					configRef.current,
					getFocalPoint(item.id),
					(stage, percent) => {
						if (!controller.signal.aborted) setPackProgress({ stage, percent });
					},
					controller.signal,
				);
				if (controller.signal.aborted) {
					revokePackUrls(outputs);
					return;
				}
				revokePackUrls(packOutputsRef.current);
				setPackOutputs(outputs);
			} catch (err) {
				if (err instanceof DOMException && err.name === 'AbortError') return;
				setPackError(err instanceof Error ? err.message : 'Pack generation failed.');
			} finally {
				if (packAbortRef.current === controller) {
					packAbortRef.current = null;
					setPackBusy(false);
				}
			}
		},
		[configRef, getFocalPoint, getItem],
	);

	const generateCarousel = useCallback(
		async (itemId?: string) => {
			const item = getItem(itemId);
			if (!item) return;
			carouselAbortRef.current?.abort();
			const controller = new AbortController();
			carouselAbortRef.current = controller;

			setCarouselBusy(true);
			setCarouselError(null);
			setCarouselProgress({ stage: 'Starting slicer', percent: 5 });
			setCarouselSourceName(item.file.name);

			try {
				const outputs = await sliceCarouselInWorker(
					item.file,
					configRef.current,
					getFocalPoint(item.id),
					(stage, percent) => {
						if (!controller.signal.aborted) setCarouselProgress({ stage, percent });
					},
					controller.signal,
				);
				if (controller.signal.aborted) {
					revokeCarouselUrls(outputs);
					return;
				}
				revokeCarouselUrls(carouselOutputsRef.current);
				setCarouselOutputs(outputs);
			} catch (err) {
				if (err instanceof DOMException && err.name === 'AbortError') return;
				setCarouselError(err instanceof Error ? err.message : 'Carousel slicing failed.');
			} finally {
				if (carouselAbortRef.current === controller) {
					carouselAbortRef.current = null;
					setCarouselBusy(false);
				}
			}
		},
		[configRef, getFocalPoint, getItem],
	);

	const downloadPackZip = useCallback(async () => {
		const outputs = packOutputsRef.current;
		if (outputs.length === 0) return;
		const cfg = configRef.current;
		const entries = outputs.map((p, idx) => ({
			name: formatFilenameTemplate(cfg.filenameTemplate, {
				originalName: packSourceName,
				preset: p.presetId,
				platform: p.platform,
				width: p.width,
				height: p.height,
				index: idx + 1,
				total: outputs.length,
				ext: p.format,
			}),
			blob: p.blob,
		}));
		await exportEntriesAsZip(entries, `PicEdit-pack-${cfg.packId}.zip`);
	}, [configRef, packSourceName]);

	const sharePack = useCallback(async (): Promise<ShareResult> => {
		const outputs = packOutputsRef.current;
		if (outputs.length === 0) {
			return { status: 'error', message: 'Generate the pack first.' };
		}
		const cfg = configRef.current;
		const files = outputs.map((p, idx) => {
			const name = formatFilenameTemplate(cfg.filenameTemplate, {
				originalName: packSourceName,
				preset: p.presetId,
				platform: p.platform,
				width: p.width,
				height: p.height,
				index: idx + 1,
				total: outputs.length,
				ext: p.format,
			});
			return buildOutputFile(p.blob, name, p.format);
		});
		return shareFiles(files, { title: 'PicEdit Multi-Platform Pack' });
	}, [configRef, packSourceName]);

	const downloadCarouselZip = useCallback(async () => {
		const outputs = carouselOutputsRef.current;
		if (outputs.length === 0) return;
		const entries = outputs.map((s) => ({
			name: formatFilenameTemplate('{name}-slide-{idx2}-of-{total}-{w}x{h}.{ext}', {
				originalName: carouselSourceName,
				preset: 'slide',
				platform: 'carousel',
				width: s.width,
				height: s.height,
				index: s.index,
				total: s.total,
				ext: s.format,
			}),
			blob: s.blob,
		}));
		await exportEntriesAsZip(entries, `PicEdit-carousel-${outputs.length}-slides.zip`);
	}, [carouselSourceName]);

	const shareCarousel = useCallback(async (): Promise<ShareResult> => {
		const outputs = carouselOutputsRef.current;
		if (outputs.length === 0) {
			return { status: 'error', message: 'Slice the carousel first.' };
		}
		const files = outputs.map((s) => {
			const name = formatFilenameTemplate('{name}-slide-{idx2}-of-{total}-{w}x{h}.{ext}', {
				originalName: carouselSourceName,
				preset: 'slide',
				platform: 'carousel',
				width: s.width,
				height: s.height,
				index: s.index,
				total: s.total,
				ext: s.format,
			});
			return buildOutputFile(s.blob, name, s.format);
		});
		return shareFiles(files, { title: 'PicEdit Seamless Carousel' });
	}, [carouselSourceName]);

	return {
		packOutputs,
		packBusy,
		packProgress,
		packError,
		generatePack,
		clearPack,
		downloadPackZip,
		sharePack,
		carouselOutputs,
		carouselBusy,
		carouselProgress,
		carouselError,
		generateCarousel,
		clearCarousel,
		downloadCarouselZip,
		shareCarousel,
	};
}
