/// Data conversion utilities between browser image formats and raw RGBA buffers.
/// These functions bridge the gap between JS/Canvas image representations
/// and the Uint8Array format that WASM modules consume.

import { loadImage } from '@/lib/imageUtils';

/**
 * Convert a data URL to raw RGBA pixel data via Canvas.
 */
export async function dataUrlToImageData(
	dataUrl: string,
): Promise<{ data: Uint8Array; width: number; height: number }> {
	const img = await loadImage(dataUrl);
	return imageElementToRgba(img);
}

/**
 * Convert a Blob to raw RGBA pixel data via Canvas.
 */
export async function blobToImageData(
	blob: Blob,
): Promise<{ data: Uint8Array; width: number; height: number }> {
	const url = URL.createObjectURL(blob);
	try {
		const img = await loadImage(url);
		return imageElementToRgba(img);
	} finally {
		URL.revokeObjectURL(url);
	}
}

/**
 * Convert raw RGBA pixel data back to a Blob (PNG format).
 */
export async function imageDataToBlob(
	rgba: Uint8Array,
	width: number,
	height: number,
): Promise<Blob> {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	try {
		const ctx = canvas.getContext('2d');
		if (!ctx) {
			throw new Error('Canvas 2D context unavailable');
		}
		const imgData = new ImageData(
			new Uint8ClampedArray(rgba.buffer as ArrayBuffer, rgba.byteOffset, rgba.byteLength),
			width,
			height,
		);
		ctx.putImageData(imgData, 0, 0);

		return await new Promise<Blob>((resolve, reject) => {
			canvas.toBlob(
				(blob) => {
					if (blob && blob.size > 0) resolve(blob);
					else reject(new Error('Failed to convert canvas to blob'));
				},
				'image/png',
				1.0,
			);
		});
	} finally {
		canvas.width = 0;
		canvas.height = 0;
	}
}

/**
 * Upsample (or resize) an RGBA mask buffer to `(targetW, targetH)` using high-quality
 * bilinear/bicubic canvas interpolation so AI alpha mattes match native image resolution.
 */
export function upsampleMaskToSize(
	mask: { data: Uint8Array; width: number; height: number },
	targetW: number,
	targetH: number,
): { data: Uint8Array; width: number; height: number } {
	if (mask.width === targetW && mask.height === targetH) {
		return mask;
	}

	const srcCanvas = document.createElement('canvas');
	srcCanvas.width = mask.width;
	srcCanvas.height = mask.height;
	const dstCanvas = document.createElement('canvas');
	dstCanvas.width = targetW;
	dstCanvas.height = targetH;

	try {
		const srcCtx = srcCanvas.getContext('2d');
		const dstCtx = dstCanvas.getContext('2d');
		if (!srcCtx || !dstCtx) {
			throw new Error('Canvas 2D context unavailable');
		}
		const srcImageData = new ImageData(
			new Uint8ClampedArray(
				mask.data.buffer as ArrayBuffer,
				mask.data.byteOffset,
				mask.data.byteLength,
			),
			mask.width,
			mask.height,
		);
		srcCtx.putImageData(srcImageData, 0, 0);

		dstCtx.imageSmoothingEnabled = true;
		dstCtx.imageSmoothingQuality = 'high';
		dstCtx.drawImage(srcCanvas, 0, 0, targetW, targetH);

		const out = dstCtx.getImageData(0, 0, targetW, targetH);
		return {
			data: new Uint8Array(out.data.buffer),
			width: targetW,
			height: targetH,
		};
	} finally {
		srcCanvas.width = 0;
		srcCanvas.height = 0;
		dstCanvas.width = 0;
		dstCanvas.height = 0;
	}
}

/**
 * Extract RGBA pixel data from an HTMLImageElement via Canvas.
 */
function imageElementToRgba(img: HTMLImageElement): {
	data: Uint8Array;
	width: number;
	height: number;
} {
	const { naturalWidth: w, naturalHeight: h } = img;
	const canvas = document.createElement('canvas');
	canvas.width = w;
	canvas.height = h;
	try {
		const ctx = canvas.getContext('2d');
		if (!ctx) {
			throw new Error('Canvas 2D context unavailable');
		}
		ctx.drawImage(img, 0, 0);
		const imgData = ctx.getImageData(0, 0, w, h);
		return {
			data: new Uint8Array(imgData.data.buffer),
			width: w,
			height: h,
		};
	} finally {
		canvas.width = 0;
		canvas.height = 0;
	}
}
