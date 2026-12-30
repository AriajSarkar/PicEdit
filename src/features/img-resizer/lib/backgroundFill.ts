/**
 * Smart Background Fill renderers (`contain-blur`, `contain-gradient`,
 * `contain-mirror`, `contain-solid`) usable on both OffscreenCanvas (workers)
 * and HTMLCanvasElement (main thread). Zero React or `@/` dependencies.
 */

import type { CropRect, ResizeFit } from '../types';

export type AnyCanvas = OffscreenCanvas;
export type AnyCtx = OffscreenCanvasRenderingContext2D;
export type CanvasFactory = (w: number, h: number) => { canvas: AnyCanvas; ctx: AnyCtx };

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function safeHex(hex: string | undefined): string {
	return hex && HEX_COLOR_RE.test(hex) ? hex : '#000000';
}

function resetCanvas(canvas: AnyCanvas): void {
	canvas.width = 0;
	canvas.height = 0;
}

/** Fast separable box blur over RGBA bytes (works in Safari OffscreenCanvas without `ctx.filter`). */
function boxBlurRgba(data: Uint8ClampedArray, w: number, h: number, radius: number): void {
	if (w <= 1 || h <= 1 || radius <= 0) return;
	const tmp = new Uint8ClampedArray(data.length);
	const win = radius * 2 + 1;

	for (let pass = 0; pass < 2; pass++) {
		// Horizontal pass: data -> tmp
		for (let y = 0; y < h; y++) {
			const row = y * w;
			let r = 0;
			let g = 0;
			let b = 0;
			let a = 0;
			for (let k = -radius; k <= radius; k++) {
				const sx = Math.max(0, Math.min(w - 1, k));
				const idx = (row + sx) * 4;
				r += data[idx] ?? 0;
				g += data[idx + 1] ?? 0;
				b += data[idx + 2] ?? 0;
				a += data[idx + 3] ?? 0;
			}
			for (let x = 0; x < w; x++) {
				const out = (row + x) * 4;
				tmp[out] = Math.round(r / win);
				tmp[out + 1] = Math.round(g / win);
				tmp[out + 2] = Math.round(b / win);
				tmp[out + 3] = Math.round(a / win);

				const addX = Math.min(w - 1, x + radius + 1);
				const subX = Math.max(0, x - radius);
				const addIdx = (row + addX) * 4;
				const subIdx = (row + subX) * 4;
				r += (data[addIdx] ?? 0) - (data[subIdx] ?? 0);
				g += (data[addIdx + 1] ?? 0) - (data[subIdx + 1] ?? 0);
				b += (data[addIdx + 2] ?? 0) - (data[subIdx + 2] ?? 0);
				a += (data[addIdx + 3] ?? 0) - (data[subIdx + 3] ?? 0);
			}
		}

		// Vertical pass: tmp -> data
		for (let x = 0; x < w; x++) {
			let r = 0;
			let g = 0;
			let b = 0;
			let a = 0;
			for (let k = -radius; k <= radius; k++) {
				const sy = Math.max(0, Math.min(h - 1, k));
				const idx = (sy * w + x) * 4;
				r += tmp[idx] ?? 0;
				g += tmp[idx + 1] ?? 0;
				b += tmp[idx + 2] ?? 0;
				a += tmp[idx + 3] ?? 0;
			}
			for (let y = 0; y < h; y++) {
				const out = (y * w + x) * 4;
				data[out] = Math.round(r / win);
				data[out + 1] = Math.round(g / win);
				data[out + 2] = Math.round(b / win);
				data[out + 3] = Math.round(a / win);

				const addY = Math.min(h - 1, y + radius + 1);
				const subY = Math.max(0, y - radius);
				const addIdx = (addY * w + x) * 4;
				const subIdx = (subY * w + x) * 4;
				r += (tmp[addIdx] ?? 0) - (tmp[subIdx] ?? 0);
				g += (tmp[addIdx + 1] ?? 0) - (tmp[subIdx + 1] ?? 0);
				b += (tmp[addIdx + 2] ?? 0) - (tmp[subIdx + 2] ?? 0);
				a += (tmp[addIdx + 3] ?? 0) - (tmp[subIdx + 3] ?? 0);
			}
		}
	}
}

function sampleEdgeRgb(
	data: Uint8ClampedArray,
	w: number,
	h: number,
	band: 'top' | 'bottom' | 'left' | 'right',
): string {
	let r = 0;
	let g = 0;
	let b = 0;
	let count = 0;
	const depth = Math.max(2, Math.floor((band === 'top' || band === 'bottom' ? h : w) * 0.12));

	const xStart = band === 'right' ? w - depth : 0;
	const xEnd = band === 'left' ? depth : w;
	const yStart = band === 'bottom' ? h - depth : 0;
	const yEnd = band === 'top' ? depth : h;

	for (let y = yStart; y < yEnd; y++) {
		for (let x = xStart; x < xEnd; x++) {
			const idx = (y * w + x) * 4;
			r += data[idx] ?? 0;
			g += data[idx + 1] ?? 0;
			b += data[idx + 2] ?? 0;
			count++;
		}
	}
	if (count === 0) return '#131316';
	return `rgb(${Math.round(r / count)}, ${Math.round(g / count)}, ${Math.round(b / count)})`;
}

function drawCoverSource(ctx: AnyCtx, bitmap: ImageBitmap, dstW: number, dstH: number): void {
	const scale = Math.max(dstW / bitmap.width, dstH / bitmap.height);
	const sw = bitmap.width * scale;
	const sh = bitmap.height * scale;
	ctx.drawImage(bitmap, (dstW - sw) / 2, (dstH - sh) / 2, sw, sh);
}

function drawBlurBackdrop(
	ctx: AnyCtx,
	bitmap: ImageBitmap,
	dstW: number,
	dstH: number,
	makeCanvas: CanvasFactory,
): void {
	const maxSide = 96;
	const scale = Math.min(maxSide / dstW, maxSide / dstH, 1);
	const bw = Math.max(16, Math.round(dstW * scale));
	const bh = Math.max(16, Math.round(dstH * scale));
	const { canvas: small, ctx: sCtx } = makeCanvas(bw, bh);
	try {
		drawCoverSource(sCtx, bitmap, bw, bh);
		const imgData = sCtx.getImageData(0, 0, bw, bh);
		boxBlurRgba(imgData.data, bw, bh, Math.max(3, Math.round(Math.min(bw, bh) * 0.08)));
		sCtx.putImageData(imgData, 0, 0);

		ctx.imageSmoothingEnabled = true;
		ctx.imageSmoothingQuality = 'high';
		ctx.drawImage(small, 0, 0, dstW, dstH);
		ctx.fillStyle = 'rgba(0, 0, 0, 0.08)';
		ctx.fillRect(0, 0, dstW, dstH);
	} finally {
		resetCanvas(small);
	}
}

function drawGradientBackdrop(
	ctx: AnyCtx,
	bitmap: ImageBitmap,
	dstW: number,
	dstH: number,
	fgRect: CropRect,
	makeCanvas: CanvasFactory,
): void {
	const sampleSize = 48;
	const { canvas: small, ctx: sCtx } = makeCanvas(sampleSize, sampleSize);
	try {
		sCtx.drawImage(bitmap, 0, 0, sampleSize, sampleSize);
		const imgData = sCtx.getImageData(0, 0, sampleSize, sampleSize);
		const verticalPad = fgRect.y > 0;
		const c1 = sampleEdgeRgb(
			imgData.data,
			sampleSize,
			sampleSize,
			verticalPad ? 'top' : 'left',
		);
		const c2 = sampleEdgeRgb(
			imgData.data,
			sampleSize,
			sampleSize,
			verticalPad ? 'bottom' : 'right',
		);
		const grad = verticalPad
			? ctx.createLinearGradient(0, 0, 0, dstH)
			: ctx.createLinearGradient(0, 0, dstW, 0);
		grad.addColorStop(0, c1);
		grad.addColorStop(1, c2);
		ctx.fillStyle = grad;
		ctx.fillRect(0, 0, dstW, dstH);
	} finally {
		resetCanvas(small);
	}
}

function drawMirrorBackdrop(
	ctx: AnyCtx,
	fgCanvas: AnyCanvas,
	dstW: number,
	dstH: number,
	fgRect: CropRect,
): void {
	ctx.fillStyle = '#09090b';
	ctx.fillRect(0, 0, dstW, dstH);

	if (fgRect.y > 0) {
		const topPad = fgRect.y;
		const botY = fgRect.y + fgRect.h;
		const botPad = dstH - botY;

		// Reflect top edge upward
		ctx.save();
		ctx.translate(fgRect.x, topPad);
		ctx.scale(1, -1);
		ctx.drawImage(fgCanvas, 0, 0, fgRect.w, Math.min(fgRect.h, topPad), 0, 0, fgRect.w, topPad);
		ctx.restore();

		// Reflect bottom edge downward
		if (botPad > 0) {
			const srcH = Math.min(fgRect.h, botPad);
			ctx.save();
			ctx.translate(fgRect.x, botY + botPad);
			ctx.scale(1, -1);
			ctx.drawImage(fgCanvas, 0, fgRect.h - srcH, fgRect.w, srcH, 0, 0, fgRect.w, botPad);
			ctx.restore();
		}
	} else if (fgRect.x > 0) {
		const leftPad = fgRect.x;
		const rightX = fgRect.x + fgRect.w;
		const rightPad = dstW - rightX;

		// Reflect left edge leftward
		ctx.save();
		ctx.translate(leftPad, fgRect.y);
		ctx.scale(-1, 1);
		ctx.drawImage(
			fgCanvas,
			0,
			0,
			Math.min(fgRect.w, leftPad),
			fgRect.h,
			0,
			0,
			leftPad,
			fgRect.h,
		);
		ctx.restore();

		// Reflect right edge rightward
		if (rightPad > 0) {
			const srcW = Math.min(fgRect.w, rightPad);
			ctx.save();
			ctx.translate(rightX + rightPad, fgRect.y);
			ctx.scale(-1, 1);
			ctx.drawImage(fgCanvas, fgRect.w - srcW, 0, srcW, fgRect.h, 0, 0, rightPad, fgRect.h);
			ctx.restore();
		}
	}

	ctx.fillStyle = 'rgba(0, 0, 0, 0.06)';
	ctx.fillRect(0, 0, dstW, dstH);
}

/**
 * Compose a smart-fill background with the sharp linear-light foreground canvas.
 * Caller owns cleanup of `sourceBitmap` and `fgCanvas`; returned canvas must be reset after encode.
 */
export function composeSmartFillCanvas(
	sourceBitmap: ImageBitmap,
	fgCanvas: AnyCanvas,
	dstW: number,
	dstH: number,
	fgRect: CropRect,
	fit: ResizeFit,
	fillColor: string | undefined,
	makeCanvas: CanvasFactory,
): AnyCanvas {
	const { canvas, ctx } = makeCanvas(dstW, dstH);

	if (fit === 'contain-solid') {
		ctx.fillStyle = safeHex(fillColor);
		ctx.fillRect(0, 0, dstW, dstH);
	} else if (fit === 'contain-blur') {
		drawBlurBackdrop(ctx, sourceBitmap, dstW, dstH, makeCanvas);
	} else if (fit === 'contain-gradient') {
		drawGradientBackdrop(ctx, sourceBitmap, dstW, dstH, fgRect, makeCanvas);
	} else if (fit === 'contain-mirror') {
		drawMirrorBackdrop(ctx, fgCanvas, dstW, dstH, fgRect);
	} else {
		ctx.clearRect(0, 0, dstW, dstH);
	}

	if (fit !== 'contain-solid') {
		ctx.save();
		ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
		ctx.shadowBlur = Math.max(8, Math.round(Math.min(dstW, dstH) * 0.025));
		ctx.shadowOffsetY = Math.max(2, Math.round(Math.min(dstW, dstH) * 0.008));
		ctx.drawImage(fgCanvas, fgRect.x, fgRect.y, fgRect.w, fgRect.h);
		ctx.restore();
	} else {
		ctx.drawImage(fgCanvas, fgRect.x, fgRect.y, fgRect.w, fgRect.h);
	}

	return canvas;
}
