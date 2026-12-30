// ═══════════════════════════════════════════════════════════════════
// PicEdit — Document Scanner Canvas & Media Helpers
//
// Always closes ImageBitmap in `try/finally` and resets canvas dimensions
// after encoding to avoid mobile Safari/Android memory spikes.
// ═══════════════════════════════════════════════════════════════════

import { validateImageDimensions, validateImageMagicBytes } from '@/lib/fileUtils';
import { computeQuadBoundingBox, type Quad } from './scannerTypes';

export interface BoundedImage {
	blob: Blob;
	width: number;
	height: number;
}

export interface RgbaFrame {
	rgba: Uint8Array;
	width: number;
	height: number;
}

export function isLiveCameraSupported(): boolean {
	return (
		typeof window !== 'undefined' &&
		window.isSecureContext &&
		typeof navigator !== 'undefined' &&
		Boolean(navigator.mediaDevices?.getUserMedia)
	);
}

function resetCanvas(canvas: HTMLCanvasElement | null): void {
	if (canvas) {
		canvas.width = 0;
		canvas.height = 0;
	}
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
	return new Promise<Blob>((resolve, reject) => {
		canvas.toBlob(
			(b) =>
				b && b.size > 0
					? resolve(b)
					: reject(new Error('Failed to encode image from canvas.')),
			'image/jpeg',
			quality,
		);
	});
}

function fitWithinMaxEdge(w: number, h: number, maxEdge: number): { w: number; h: number } {
	const longest = Math.max(w, h);
	if (longest <= maxEdge || longest <= 0) return { w, h };
	const scale = maxEdge / longest;
	return {
		w: Math.max(1, Math.round(w * scale)),
		h: Math.max(1, Math.round(h * scale)),
	};
}

/** Downscale the current `<video>` frame onto a reused canvas using intrinsic video dims. */
export function downscaleVideoFrameToRgba(
	video: HTMLVideoElement,
	maxEdge: number,
	canvas: HTMLCanvasElement,
): RgbaFrame | null {
	const vw = video.videoWidth;
	const vh = video.videoHeight;
	if (vw < 8 || vh < 8) return null;

	const { w, h } = fitWithinMaxEdge(vw, vh, maxEdge);
	if (canvas.width !== w || canvas.height !== h) {
		canvas.width = w;
		canvas.height = h;
	}
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	if (!ctx) return null;
	ctx.drawImage(video, 0, 0, w, h);
	const data = ctx.getImageData(0, 0, w, h);
	return {
		rgba: new Uint8Array(data.data.buffer),
		width: w,
		height: h,
	};
}

/** Freeze the current `<video>` frame to a bounded JPEG Blob so no raw RGBA stays in RAM. */
export async function captureVideoFrameBlob(
	video: HTMLVideoElement,
	maxEdge = 2800,
): Promise<BoundedImage> {
	const vw = video.videoWidth;
	const vh = video.videoHeight;
	if (vw < 8 || vh < 8) throw new Error('Camera frame not ready yet.');

	const { w, h } = fitWithinMaxEdge(vw, vh, maxEdge);
	const canvas = document.createElement('canvas');
	try {
		canvas.width = w;
		canvas.height = h;
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('Canvas 2D context unavailable');
		ctx.drawImage(video, 0, 0, w, h);
		const blob = await canvasToJpegBlob(canvas, 0.92);
		return { blob, width: w, height: h };
	} finally {
		resetCanvas(canvas);
	}
}

/** Decode an uploaded/captured File into a bounded JPEG Blob (protects mobile RAM on 50 MP shots). */
export async function decodeFileToBoundedBlob(file: File, maxEdge = 2800): Promise<BoundedImage> {
	const magic = await validateImageMagicBytes(file, { allowSvg: false });
	if (!magic.valid) {
		throw new Error(magic.reason ?? 'Unsupported image file.');
	}

	let bitmap: ImageBitmap | null = null;
	const canvas = document.createElement('canvas');
	try {
		bitmap = await createImageBitmap(file);
		const dimCheck = validateImageDimensions(bitmap.width, bitmap.height);
		if (!dimCheck.valid) {
			throw new Error(dimCheck.reason ?? 'Image dimensions exceed safe limit.');
		}
		const { w, h } = fitWithinMaxEdge(bitmap.width, bitmap.height, maxEdge);
		canvas.width = w;
		canvas.height = h;
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('Canvas 2D context unavailable');
		ctx.fillStyle = '#ffffff';
		ctx.fillRect(0, 0, w, h);
		ctx.drawImage(bitmap, 0, 0, w, h);
		const blob = await canvasToJpegBlob(canvas, 0.92);
		return { blob, width: w, height: h };
	} finally {
		bitmap?.close();
		resetCanvas(canvas);
	}
}

/** Rotate a captured JPEG Blob 90° clockwise with explicit memory cleanup. */
export async function rotateImageBlobCW(blob: Blob): Promise<BoundedImage> {
	let bitmap: ImageBitmap | null = null;
	const canvas = document.createElement('canvas');
	try {
		bitmap = await createImageBitmap(blob);
		const dstW = bitmap.height;
		const dstH = bitmap.width;
		canvas.width = dstW;
		canvas.height = dstH;
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('Canvas 2D context unavailable');
		ctx.translate(dstW, 0);
		ctx.rotate(Math.PI / 2);
		ctx.drawImage(bitmap, 0, 0);
		const nextBlob = await canvasToJpegBlob(canvas, 0.92);
		return { blob: nextBlob, width: dstW, height: dstH };
	} finally {
		bitmap?.close();
		resetCanvas(canvas);
	}
}

/** Decode a source Blob downscaled within `maxEdge` for fast document quad detection. */
export async function decodeBlobToRgba(blob: Blob, maxEdge = 800): Promise<RgbaFrame> {
	let bitmap: ImageBitmap | null = null;
	const canvas = document.createElement('canvas');
	try {
		bitmap = await createImageBitmap(blob);
		const { w, h } = fitWithinMaxEdge(bitmap.width, bitmap.height, maxEdge);
		canvas.width = w;
		canvas.height = h;
		const ctx = canvas.getContext('2d', { willReadFrequently: true });
		if (!ctx) throw new Error('Canvas 2D context unavailable');
		ctx.drawImage(bitmap, 0, 0, w, h);
		const data = ctx.getImageData(0, 0, w, h);
		return { rgba: new Uint8Array(data.data.buffer), width: w, height: h };
	} finally {
		bitmap?.close();
		resetCanvas(canvas);
	}
}

/** Decode only the quad's axis-aligned bounding box into RGBA to reduce peak RAM on high-res photos. */
export async function extractBBoxRgba(
	blob: Blob,
	quad: Quad,
	padPx = 4,
): Promise<{
	rgba: Uint8Array;
	srcW: number;
	srcH: number;
	localCorners: Float32Array;
}> {
	let bitmap: ImageBitmap | null = null;
	const canvas = document.createElement('canvas');
	try {
		bitmap = await createImageBitmap(blob);
		const bbox = computeQuadBoundingBox(quad, bitmap.width, bitmap.height, padPx);
		canvas.width = bbox.w;
		canvas.height = bbox.h;
		const ctx = canvas.getContext('2d', { willReadFrequently: true });
		if (!ctx) throw new Error('Canvas 2D context unavailable');
		ctx.drawImage(bitmap, bbox.x0, bbox.y0, bbox.w, bbox.h, 0, 0, bbox.w, bbox.h);
		const data = ctx.getImageData(0, 0, bbox.w, bbox.h);
		return {
			rgba: new Uint8Array(data.data.buffer),
			srcW: bbox.w,
			srcH: bbox.h,
			localCorners: bbox.localCorners,
		};
	} finally {
		bitmap?.close();
		resetCanvas(canvas);
	}
}

/** Encode RGBA bytes to a JPEG Blob (avoids retaining raw RGBA in React state). */
export async function rgbaToJpegBlob(
	rgba: Uint8Array,
	width: number,
	height: number,
	quality = 0.88,
): Promise<Blob> {
	const canvas = document.createElement('canvas');
	try {
		canvas.width = width;
		canvas.height = height;
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('Canvas 2D context unavailable');
		const clamped = new Uint8ClampedArray(rgba.length);
		clamped.set(rgba);
		ctx.putImageData(new ImageData(clamped, width, height), 0, 0);
		return await canvasToJpegBlob(canvas, quality);
	} finally {
		resetCanvas(canvas);
	}
}

/** Create a lightweight thumbnail Object URL from a Blob. */
export async function createThumbObjectUrl(blob: Blob, maxEdge = 160): Promise<string> {
	let bitmap: ImageBitmap | null = null;
	const canvas = document.createElement('canvas');
	try {
		bitmap = await createImageBitmap(blob);
		const { w, h } = fitWithinMaxEdge(bitmap.width, bitmap.height, maxEdge);
		canvas.width = w;
		canvas.height = h;
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('Canvas 2D context unavailable');
		ctx.drawImage(bitmap, 0, 0, w, h);
		const thumbBlob = await canvasToJpegBlob(canvas, 0.78);
		return URL.createObjectURL(thumbBlob);
	} finally {
		bitmap?.close();
		resetCanvas(canvas);
	}
}
