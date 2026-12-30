// ═══════════════════════════════════════════════════════════════════
// PicEdit — Shared Thumbnail Utilities (Bounded Concurrency)
//
// Generates lightweight ~88px JPEG thumbnails using createImageBitmap
// resize options when supported, bounded concurrency (2 mobile / 4 desktop),
// strict ImageBitmap.close() + canvas reset, and magic-byte validation.
// ═══════════════════════════════════════════════════════════════════

import type { BatchItem } from '@/types/batch';
import { validateImageMagicBytes } from './fileUtils';

/** Maximum dimension for thumbnail generation (2× display size for retina) */
export const THUMB_MAX_SIZE = 88;

function getThumbnailConcurrency(): number {
	if (typeof navigator === 'undefined') return 2;
	const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
	const memGb = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
	if (isMobile || (memGb !== undefined && memGb <= 4)) return 2;
	return 4;
}

function yieldToMain(): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, 0);
	});
}

async function decodeBitmapForThumbnail(
	file: File,
): Promise<{ bitmap: ImageBitmap; width: number; height: number; resized: boolean }> {
	// Read full dimensions lazily only if needed; try low-RAM native resize first.
	try {
		const resized = await createImageBitmap(file, {
			resizeWidth: THUMB_MAX_SIZE,
			resizeHeight: THUMB_MAX_SIZE,
			resizeQuality: 'low',
		});
		return { bitmap: resized, width: resized.width, height: resized.height, resized: true };
	} catch {
		const full = await createImageBitmap(file);
		return { bitmap: full, width: full.width, height: full.height, resized: false };
	}
}

async function createThumbBlob(file: File): Promise<{
	blob: Blob | null;
	width: number;
	height: number;
}> {
	if (typeof createImageBitmap === 'function') {
		let bitmap: ImageBitmap | null = null;
		let canvas: HTMLCanvasElement | null = null;
		try {
			const decoded = await decodeBitmapForThumbnail(file);
			bitmap = decoded.bitmap;
			const srcW = decoded.width;
			const srcH = decoded.height;
			const scale = decoded.resized
				? 1
				: Math.min(THUMB_MAX_SIZE / srcW, THUMB_MAX_SIZE / srcH, 1);
			const tw = Math.max(1, Math.round(srcW * scale));
			const th = Math.max(1, Math.round(srcH * scale));

			canvas = document.createElement('canvas');
			canvas.width = tw;
			canvas.height = th;
			const ctx = canvas.getContext('2d');
			if (!ctx) {
				return {
					blob: null,
					width: decoded.resized ? 0 : srcW,
					height: decoded.resized ? 0 : srcH,
				};
			}

			ctx.drawImage(bitmap, 0, 0, tw, th);
			const blob = await new Promise<Blob | null>((resolve) => {
				canvas!.toBlob((b) => resolve(b), 'image/jpeg', 0.7);
			});
			return {
				blob,
				width: decoded.resized ? 0 : srcW,
				height: decoded.resized ? 0 : srcH,
			};
		} catch {
			// Fall back to HTMLImageElement below (e.g., SVG or unsupported options)
		} finally {
			bitmap?.close();
			if (canvas) {
				canvas.width = 0;
				canvas.height = 0;
			}
		}
	}

	const preview = URL.createObjectURL(file);
	try {
		return await new Promise<{ blob: Blob | null; width: number; height: number }>(
			(resolve) => {
				const img = new Image();
				const finish = (result: { blob: Blob | null; width: number; height: number }) => {
					img.onload = null;
					img.onerror = null;
					img.src = '';
					resolve(result);
				};

				img.onload = () => {
					const { naturalWidth: w, naturalHeight: h } = img;
					const scale = Math.min(THUMB_MAX_SIZE / w, THUMB_MAX_SIZE / h, 1);
					const tw = Math.max(1, Math.round(w * scale));
					const th = Math.max(1, Math.round(h * scale));
					const canvas = document.createElement('canvas');
					canvas.width = tw;
					canvas.height = th;
					const ctx = canvas.getContext('2d');
					if (!ctx) {
						canvas.width = 0;
						canvas.height = 0;
						finish({ blob: null, width: w, height: h });
						return;
					}
					ctx.drawImage(img, 0, 0, tw, th);
					canvas.toBlob(
						(blob) => {
							canvas.width = 0;
							canvas.height = 0;
							finish({ blob, width: w, height: h });
						},
						'image/jpeg',
						0.7,
					);
				};

				img.onerror = () => finish({ blob: null, width: 0, height: 0 });
				img.src = preview;
			},
		);
	} finally {
		URL.revokeObjectURL(preview);
	}
}

async function readNaturalDimensions(file: File): Promise<{ width: number; height: number }> {
	if (typeof createImageBitmap !== 'function') return { width: 0, height: 0 };
	let bitmap: ImageBitmap | null = null;
	try {
		bitmap = await createImageBitmap(file);
		return { width: bitmap.width, height: bitmap.height };
	} catch {
		return { width: 0, height: 0 };
	} finally {
		bitmap?.close();
	}
}

/**
 * Generate thumbnail items from a list of image files using bounded concurrency
 * (`2` mobile / `4` desktop) and magic-byte validation.
 */
export async function createThumbnailItems<T extends BatchItem>(
	files: File[],
	idPrefix: string,
	idCounter: { current: number },
	buildItem: (params: {
		id: string;
		file: File;
		preview: string;
		thumbnail: string;
		width: number;
		height: number;
	}) => T,
): Promise<T[]> {
	if (files.length === 0) return [];

	const validatedFiles: File[] = [];
	for (const file of files) {
		const check = await validateImageMagicBytes(file);
		if (check.valid || (check.format === null && file.type.startsWith('image/'))) {
			if (check.valid) validatedFiles.push(file);
		}
	}
	if (validatedFiles.length === 0) return [];

	const results: (T | undefined)[] = new Array<T | undefined>(validatedFiles.length);
	const concurrency = Math.min(getThumbnailConcurrency(), validatedFiles.length);
	let cursor = 0;

	const worker = async (): Promise<void> => {
		while (true) {
			const idx = cursor++;
			if (idx >= validatedFiles.length) return;
			const file = validatedFiles[idx];
			if (!file) continue;

			const id = `${idPrefix}-${++idCounter.current}-${Date.now()}`;
			const preview = URL.createObjectURL(file);
			const thumbResult = await createThumbBlob(file);

			let { width, height } = thumbResult;
			if (width === 0 || height === 0) {
				const dims = await readNaturalDimensions(file);
				width = dims.width;
				height = dims.height;
			}

			const thumbnail = thumbResult.blob ? URL.createObjectURL(thumbResult.blob) : preview;
			results[idx] = buildItem({ id, file, preview, thumbnail, width, height });

			// Yield periodically so large batches (50–200+ files) keep scrolling smooth
			if ((idx + 1) % concurrency === 0) {
				await yieldToMain();
			}
		}
	};

	await Promise.all(Array.from({ length: concurrency }, () => worker()));
	return results.filter((item): item is T => item !== undefined);
}

type UrlBearingItem = {
	preview: string;
	thumbnail?: string | undefined;
	result?:
		| {
				dataUrl?: string | undefined;
				url?: string | undefined;
		  }
		| undefined;
};

/** Revoke object URLs for a single item's preview, thumbnail, and blob result URLs. */
export function cleanupItemUrls<T extends UrlBearingItem>(item: T): void {
	if (item.preview.startsWith('blob:')) {
		URL.revokeObjectURL(item.preview);
	}
	if (item.thumbnail && item.thumbnail !== item.preview && item.thumbnail.startsWith('blob:')) {
		URL.revokeObjectURL(item.thumbnail);
	}
	const resultDataUrl = item.result?.dataUrl;
	if (resultDataUrl && resultDataUrl.startsWith('blob:')) {
		URL.revokeObjectURL(resultDataUrl);
	}
	const resultUrl = item.result?.url;
	if (resultUrl && resultUrl.startsWith('blob:')) {
		URL.revokeObjectURL(resultUrl);
	}
}

/** Revoke object URLs for all items. */
export function cleanupAllItemUrls<T extends UrlBearingItem>(items: T[]): void {
	items.forEach(cleanupItemUrls);
}
