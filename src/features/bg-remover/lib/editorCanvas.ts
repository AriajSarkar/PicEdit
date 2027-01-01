import type { EditorState, OutputFormat } from '@/types';
import { createCanvas, loadImage } from '@/lib/imageUtils';
import { crc32 } from '@/lib/crc32';

export async function applyEdits(
	processedImage: string,
	originalImage: string,
	state: EditorState,
): Promise<string> {
	const processed = await loadImage(processedImage);
	const original = await loadImage(originalImage);

	// Crop coordinates live in `original` pixel space; `processed` may be downscaled (mobile 2K / desktop 4K).
	const origW = original.width || processed.width;
	const origH = original.height || processed.height;
	const cropW = state.cropWidth || origW;
	const cropH = state.cropHeight || origH;
	const cropX = state.cropX || 0;
	const cropY = state.cropY || 0;
	const procScaleX = origW > 0 ? processed.width / origW : 1;
	const procScaleY = origH > 0 ? processed.height / origH : 1;

	// Calculate final dimensions with compression scale
	let finalW = state.width || cropW;
	let finalH = state.height || cropH;

	if (state.compressionEnabled && state.compressionScale < 1) {
		finalW = Math.round(finalW * state.compressionScale);
		finalH = Math.round(finalH * state.compressionScale);
	}

	const canvas = createCanvas(finalW, finalH);
	const ctx = canvas.getContext('2d')!;

	// Apply background
	if (state.backgroundType === 'solid') {
		ctx.fillStyle = state.backgroundColor;
		ctx.fillRect(0, 0, finalW, finalH);
	} else if (state.backgroundType === 'blur' && state.backgroundBlur > 0) {
		// Draw blurred original as background
		ctx.filter = `blur(${state.backgroundBlur}px)`;
		ctx.drawImage(
			original,
			cropX,
			cropY,
			cropW,
			cropH,
			-state.backgroundBlur * 2,
			-state.backgroundBlur * 2,
			finalW + state.backgroundBlur * 4,
			finalH + state.backgroundBlur * 4,
		);
		ctx.filter = 'none';
	} else if (state.backgroundType === 'image' && state.backgroundImage) {
		const bgImg = await loadImage(state.backgroundImage);
		ctx.drawImage(bgImg, 0, 0, finalW, finalH);
	}
	// transparent: do nothing, keep canvas transparent

	// Save state for transforms
	ctx.save();
	ctx.translate(finalW / 2, finalH / 2);

	// Apply rotation
	if (state.rotation) {
		ctx.rotate((state.rotation * Math.PI) / 180);
	}

	// Apply flips
	const scaleX = state.flipH ? -1 : 1;
	const scaleY = state.flipV ? -1 : 1;
	ctx.scale(scaleX, scaleY);

	// Draw processed image centered using scaled source crop coords so downscaled mobile/4K cutouts fill the frame
	ctx.drawImage(
		processed,
		cropX * procScaleX,
		cropY * procScaleY,
		cropW * procScaleX,
		cropH * procScaleY,
		-finalW / 2,
		-finalH / 2,
		finalW,
		finalH,
	);

	ctx.restore();

	return canvas.toDataURL(state.outputFormat, state.outputQuality);
}

// Embed metadata into PNG using tEXt chunks (synchronous for fresh share tap activation)
function embedPngMetadata(dataUrl: string): string {
	const metadata = {
		Software: 'PicEdit - Free Online Image Editor',
		Source: 'https://github.com/AriajSarkar/PicEdit',
		Author: 'AriajSarkar',
		Comment: 'Processed with PicEdit - Free online background remover and image editing tools',
		Copyright: 'PicEdit by AriajSarkar - Open Source',
		Keywords: 'PicEdit, background remover, image editor, free, online, AI, open source',
	};

	const base64 = dataUrl.split(',')[1];
	if (!base64) return dataUrl;
	const binary = atob(base64);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) {
		bytes[i] = binary.charCodeAt(i);
	}

	// PNG signature check
	const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
	for (let i = 0; i < 8; i++) {
		if (bytes[i] !== pngSignature[i]) return dataUrl;
	}

	// Create tEXt chunks for metadata
	const textChunks: Uint8Array[] = [];
	for (const [key, value] of Object.entries(metadata)) {
		const keyBytes = new TextEncoder().encode(key);
		const valueBytes = new TextEncoder().encode(value);
		const chunkData = new Uint8Array(keyBytes.length + 1 + valueBytes.length);
		chunkData.set(keyBytes, 0);
		chunkData[keyBytes.length] = 0; // null separator
		chunkData.set(valueBytes, keyBytes.length + 1);

		// Calculate CRC32
		const chunkType = new TextEncoder().encode('tEXt');
		const crcData = new Uint8Array(4 + chunkData.length);
		crcData.set(chunkType, 0);
		crcData.set(chunkData, 4);
		const crc = crc32(crcData);

		// Build chunk: length(4) + type(4) + data + crc(4)
		const chunk = new Uint8Array(12 + chunkData.length);
		const view = new DataView(chunk.buffer);
		view.setUint32(0, chunkData.length);
		chunk.set(chunkType, 4);
		chunk.set(chunkData, 8);
		view.setUint32(8 + chunkData.length, crc);
		textChunks.push(chunk);
	}

	// Find IHDR end (insert after IHDR)
	let insertPos = 8; // After signature
	const view = new DataView(bytes.buffer);
	const ihdrLength = view.getUint32(8);
	insertPos = 8 + 4 + 4 + ihdrLength + 4; // signature + length + type + data + crc

	// Build new PNG
	const totalMetaSize = textChunks.reduce((sum, c) => sum + c.length, 0);
	const newBytes = new Uint8Array(bytes.length + totalMetaSize);
	newBytes.set(bytes.subarray(0, insertPos), 0);
	let offset = insertPos;
	for (const chunk of textChunks) {
		newBytes.set(chunk, offset);
		offset += chunk.length;
	}
	newBytes.set(bytes.subarray(insertPos), offset);

	// Convert back to base64
	let newBinary = '';
	for (let i = 0; i < newBytes.length; i++) {
		newBinary += String.fromCharCode(newBytes[i] ?? 0);
	}
	return `data:image/png;base64,${btoa(newBinary)}`;
}

const FORMAT_EXTENSIONS: Record<OutputFormat, string> = {
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/webp': 'webp',
};

export function getBgExportFileName(originalFileName: string, format: OutputFormat): string {
	const ext = FORMAT_EXTENSIONS[format];
	return originalFileName ? `${originalFileName}-nobg.${ext}` : `image-nobg-${Date.now()}.${ext}`;
}

/**
 * Synchronously decode a data URL into a Blob.
 * Avoids `fetch(dataUrl)` which some CSP configurations block under `connect-src`.
 */
export function dataUrlToBlob(dataUrl: string): Blob {
	const commaIdx = dataUrl.indexOf(',');
	if (commaIdx === -1) {
		throw new Error('Invalid data URL');
	}
	const header = dataUrl.slice(0, commaIdx);
	const payload = dataUrl.slice(commaIdx + 1);
	const mimeMatch = header.match(/^data:([^;,]+)/i);
	const mimeType = mimeMatch?.[1] ?? 'application/octet-stream';

	if (/;base64/i.test(header)) {
		const binary = atob(payload);
		const bytes = new Uint8Array(binary.length);
		for (let i = 0; i < binary.length; i++) {
			bytes[i] = binary.charCodeAt(i);
		}
		return new Blob([bytes], { type: mimeType });
	}

	return new Blob([decodeURIComponent(payload)], { type: mimeType });
}

export function prepareExportDataUrl(dataUrl: string, format: OutputFormat): string {
	return format === 'image/png' ? embedPngMetadata(dataUrl) : dataUrl;
}

export function prepareExportBlob(
	dataUrl: string,
	format: OutputFormat,
	originalFileName: string,
): { blob: Blob; fileName: string; mimeType: OutputFormat } {
	const finalDataUrl = prepareExportDataUrl(dataUrl, format);
	const decoded = dataUrlToBlob(finalDataUrl);
	const blob = decoded.type === format ? decoded : new Blob([decoded], { type: format });
	return {
		blob,
		fileName: getBgExportFileName(originalFileName, format),
		mimeType: format,
	};
}

export async function downloadImage(
	dataUrl: string,
	format: OutputFormat,
	originalFileName: string,
): Promise<void> {
	const finalDataUrl = prepareExportDataUrl(dataUrl, format);
	const fileName = getBgExportFileName(originalFileName, format);

	const link = document.createElement('a');
	link.download = fileName;
	link.href = finalDataUrl;
	link.click();
}
