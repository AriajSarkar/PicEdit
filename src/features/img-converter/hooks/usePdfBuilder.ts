'use client';

import { useState, useCallback, useRef, useEffect, type RefObject } from 'react';
import type { ConverterConfig } from '@/features/img-converter/types';
import { buildMultiPagePdfInWorker } from '@/features/img-converter/lib/conversionWorkerBridge';
import { triggerDelayedBlobDownload } from '@/features/img-converter/lib/converterActionUtils';
import { sharePdfBlob, type ShareResult } from '@/lib/shareUtils';
import type { ShareFeedback } from './useShareFeedback';

export interface BuiltPdf {
	blob: Blob;
	filename: string;
	pageCount: number;
	size: number;
}

export type PdfCreateAction = 'download' | 'share' | 'ready';

interface UsePdfBuilderParams {
	itemsRef: RefObject<readonly { id: string; file: File }[]>;
	configRef: RefObject<ConverterConfig>;
	showFeedback: (type: ShareFeedback['type'], text: string) => void;
	handleShareResult: (result: ShareResult, blockedMessage?: string) => void;
}

/** Manages multi-page PDF creation, progress, download, and Web Share handoff. */
export function usePdfBuilder({
	itemsRef,
	configRef,
	showFeedback,
	handleShareResult,
}: UsePdfBuilderParams) {
	const [isBuildingPdf, setIsBuildingPdf] = useState(false);
	const [pdfProgress, setPdfProgress] = useState<{ stage: string; percent: number } | null>(null);
	const [lastBuiltPdf, setLastBuiltPdf] = useState<BuiltPdf | null>(null);

	const lastBuiltPdfRef = useRef(lastBuiltPdf);
	useEffect(() => {
		lastBuiltPdfRef.current = lastBuiltPdf;
	}, [lastBuiltPdf]);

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
		triggerDelayedBlobDownload(built.blob, built.filename);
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
						.filter((item): item is { id: string; file: File } => Boolean(item))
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
					triggerDelayedBlobDownload(built.blob, built.filename);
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
							'PDF is ready! Tap "Share PDF" to open WhatsApp or your share menu.',
						);
					} else {
						handleShareResult(res);
					}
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
		[itemsRef, configRef, handleShareResult, showFeedback],
	);

	return {
		isBuildingPdf,
		pdfProgress,
		lastBuiltPdf,
		createPdf,
		shareBuiltPdf,
		downloadBuiltPdf,
		clearBuiltPdf,
	};
}
