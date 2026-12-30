// ═══════════════════════════════════════════════════════════════════
// PicEdit — Scanner Preview & Export Page Pipeline Helpers
// Shared by `useDocScanner` to eliminate duplicate warp/enhance/URL logic.
// ═══════════════════════════════════════════════════════════════════

import { createThumbObjectUrl, extractBBoxRgba, rgbaToJpegBlob } from './scannerCanvasUtils';
import type { Quad, ScanPresetId, ScanQuality } from './scannerTypes';
import { enhanceScanInWorker, warpEnhanceInWorker } from './scannerWorkerBridge';

export const PREVIEW_MAX_EDGE = 960;

export interface WarpedPreviewBuffer {
	rgba: Uint8Array;
	width: number;
	height: number;
	quality: ScanQuality | null;
}

export interface RenderedPreviewUrls {
	previewUrl: string;
	thumbUrl: string;
}

export async function warpPreviewRgba(
	sourceBlob: Blob,
	corners: Quad,
	withQuality: boolean,
): Promise<WarpedPreviewBuffer> {
	const bbox = await extractBBoxRgba(sourceBlob, corners, 4);
	const warped = await warpEnhanceInWorker({
		rgba: bbox.rgba,
		srcW: bbox.srcW,
		srcH: bbox.srcH,
		cornersPx: bbox.localCorners,
		maxEdge: PREVIEW_MAX_EDGE,
		preset: 'original',
		strength: 0,
		withQuality,
	});
	if (!warped.rgbaBuffer) throw new Error('Warp returned no preview data.');
	return {
		rgba: new Uint8Array(warped.rgbaBuffer),
		width: warped.width,
		height: warped.height,
		quality: warped.quality,
	};
}

export async function renderEnhancedPreviewUrls(
	baseRgba: Uint8Array,
	width: number,
	height: number,
	preset: ScanPresetId,
	strength: number,
): Promise<RenderedPreviewUrls> {
	const enhanced = await enhanceScanInWorker(baseRgba, width, height, preset, strength);
	const previewBlob = await rgbaToJpegBlob(enhanced, width, height, 0.88);
	const previewUrl = URL.createObjectURL(previewBlob);
	const thumbUrl = await createThumbObjectUrl(previewBlob, 160);
	return { previewUrl, thumbUrl };
}

export async function exportPageToJpegFile(
	sourceBlob: Blob,
	corners: Quad,
	preset: ScanPresetId,
	strength: number,
	maxEdge: number,
	pageNumber: number,
	signal?: AbortSignal,
): Promise<File> {
	const bbox = await extractBBoxRgba(sourceBlob, corners, 4);
	const res = await warpEnhanceInWorker(
		{
			rgba: bbox.rgba,
			srcW: bbox.srcW,
			srcH: bbox.srcH,
			cornersPx: bbox.localCorners,
			maxEdge,
			preset,
			strength,
			encodeJpeg: true,
			jpegQuality: 0.9,
		},
		signal,
	);
	if (!res.jpegBlob) throw new Error(`Failed to export page ${pageNumber}.`);
	const num = String(pageNumber).padStart(2, '0');
	return new File([res.jpegBlob], `scan-page-${num}.jpg`, { type: 'image/jpeg' });
}
