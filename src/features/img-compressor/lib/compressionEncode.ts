// Worker-safe encoding, metadata-stripping, and metric helpers for img-compressor.

import type { CompressorWasmModule } from '@/types/wasm';
import type { CompressorConfig, TargetBudgetInfo } from '@/features/img-compressor/types';
import { encodeToTargetBytes } from '@/lib/targetSizeEncode';

export function copyWasmBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
	const copy = new Uint8Array(bytes.byteLength);
	copy.set(bytes);
	return copy;
}

export async function decodeOrientedBitmap(source: File | Blob): Promise<ImageBitmap> {
	try {
		return await createImageBitmap(source, { imageOrientation: 'from-image' });
	} catch {
		return createImageBitmap(source);
	}
}

export async function stripEncodedBytes(
	bytes: Uint8Array,
	format: CompressorConfig['format'],
	mod: CompressorWasmModule,
	keepColorProfile: boolean,
): Promise<{ bytes: Uint8Array<ArrayBuffer>; stripped: boolean }> {
	if (format !== 'jpeg' && format !== 'png') {
		return { bytes: copyWasmBytes(bytes), stripped: false };
	}
	const out = mod.strip_image_metadata(bytes, keepColorProfile);
	if (out.byteLength === 0) {
		return { bytes: copyWasmBytes(bytes), stripped: false };
	}
	const copied = copyWasmBytes(out);
	return { bytes: copied, stripped: copied.byteLength < bytes.byteLength };
}

export async function encodeJpegOrWebp(
	canvas: OffscreenCanvas,
	config: CompressorConfig,
	mimeType: string,
	mod: CompressorWasmModule | null,
	keepColorProfile: boolean,
	throwIfCancelled: () => void,
): Promise<{
	bytes: Uint8Array<ArrayBuffer>;
	targetBudget?: TargetBudgetInfo | undefined;
	metadataStripped: boolean;
}> {
	const encodeCandidate = async (
		q: number,
	): Promise<{ blob: Blob; bytes: Uint8Array<ArrayBuffer>; stripped: boolean }> => {
		throwIfCancelled();
		const candidate = await canvas.convertToBlob({ type: mimeType, quality: q });
		if (candidate.size === 0) {
			throw new Error('Canvas encoding produced an empty file.');
		}
		const raw = new Uint8Array(await candidate.arrayBuffer());
		if (config.format === 'jpeg' && mod) {
			const cleaned = await stripEncodedBytes(raw, 'jpeg', mod, keepColorProfile);
			return {
				blob: new Blob([cleaned.bytes], { type: mimeType }),
				bytes: cleaned.bytes,
				stripped: cleaned.stripped || !keepColorProfile,
			};
		}
		return {
			blob: candidate,
			bytes: copyWasmBytes(raw),
			stripped: !keepColorProfile,
		};
	};

	if (config.targetSize > 0) {
		const candidateBytesMap = new WeakMap<
			Blob,
			{ bytes: Uint8Array<ArrayBuffer>; stripped: boolean }
		>();
		const targetRes = await encodeToTargetBytes(
			async (q) => {
				const cand = await encodeCandidate(q);
				candidateBytesMap.set(cand.blob, { bytes: cand.bytes, stripped: cand.stripped });
				return cand.blob;
			},
			{
				maxBytes: config.targetSize,
				minBytes: config.targetMinSize > 0 ? config.targetMinSize : 0,
				minQuality: 0.05,
				maxQuality: 0.98,
				maxIterations: 10,
				fillRatio: 0.9,
			},
		);
		const tracked = candidateBytesMap.get(targetRes.blob);
		const bytes = tracked
			? tracked.bytes
			: copyWasmBytes(new Uint8Array(await targetRes.blob.arrayBuffer()));
		return {
			bytes,
			metadataStripped: tracked ? tracked.stripped : !keepColorProfile,
			targetBudget: {
				withinBudget: targetRes.withinBudget,
				exceededMax: targetRes.exceededMax,
				belowMin: targetRes.belowMin,
				targetBytes: config.targetSize,
				minBytes: config.targetMinSize > 0 ? config.targetMinSize : undefined,
				quality: targetRes.quality,
			},
		};
	}

	const single = await encodeCandidate(config.quality);
	return { bytes: single.bytes, metadataStripped: single.stripped };
}

export async function encodePngV2(
	file: File,
	canvas: OffscreenCanvas,
	rawRgba: Uint8Array,
	width: number,
	height: number,
	origWidth: number,
	origHeight: number,
	config: CompressorConfig,
	mod: CompressorWasmModule | null,
	keepColorProfile: boolean,
): Promise<{
	bytes: Uint8Array<ArrayBuffer>;
	keptOriginal: boolean;
	metadataStripped: boolean;
	usedNativePng: boolean;
}> {
	if (mod) {
		const denoiseStrength = config.denoisePng ? config.optimizeStrength : 0;
		const ditherStrength = config.maxColors > 0 ? config.ditherStrength : 0;
		const encoded = mod.compress_png_advanced(
			rawRgba,
			width,
			height,
			config.maxColors,
			denoiseStrength,
			config.alphaZero,
			ditherStrength,
			config.pngEffort,
		);
		if (encoded.byteLength > 0) {
			let best = copyWasmBytes(encoded);
			let keptOriginal = false;
			let metadataStripped = true;
			let usedNativePng = true;

			// Never inflate a lossless PNG when dimensions match the original PNG.
			const isLosslessSameDims =
				config.maxColors === 0 &&
				denoiseStrength === 0 &&
				width === origWidth &&
				height === origHeight;
			if (isLosslessSameDims) {
				const origBytes = new Uint8Array(await file.arrayBuffer());
				if (mod.sniff_image_format(origBytes) === 'png') {
					const strippedOrig = await stripEncodedBytes(
						origBytes,
						'png',
						mod,
						keepColorProfile,
					);
					if (strippedOrig.bytes.byteLength <= best.byteLength) {
						best = strippedOrig.bytes;
						keptOriginal = true;
						usedNativePng = false;
						metadataStripped = strippedOrig.stripped;
					}
				}
			}
			return { bytes: best, keptOriginal, metadataStripped, usedNativePng };
		}
	}

	const fallbackBlob = await canvas.convertToBlob({ type: 'image/png' });
	if (fallbackBlob.size === 0) {
		throw new Error('Canvas encoding produced an empty file.');
	}
	return {
		bytes: copyWasmBytes(new Uint8Array(await fallbackBlob.arrayBuffer())),
		keptOriginal: false,
		metadataStripped: !keepColorProfile,
		usedNativePng: false,
	};
}

export async function computePerceptualMetrics(
	mod: CompressorWasmModule,
	encodedBytes: Uint8Array<ArrayBuffer>,
	mimeType: string,
	sourceRgba: Uint8Array,
	width: number,
	height: number,
): Promise<{ ssim?: number | undefined; msSsim?: number | undefined }> {
	let compressedBitmap: ImageBitmap | null = null;
	let compCanvas: OffscreenCanvas | null = null;
	try {
		const blob = new Blob([encodedBytes], { type: mimeType });
		compressedBitmap = await decodeOrientedBitmap(blob);
		compCanvas = new OffscreenCanvas(width, height);
		const compCtx = compCanvas.getContext('2d');
		if (!compCtx) return {};
		compCtx.drawImage(compressedBitmap, 0, 0, width, height);
		const compData = compCtx.getImageData(0, 0, width, height);
		const compBytes = new Uint8Array(compData.data.buffer);
		const msSsim = mod.calculate_ms_ssim(sourceRgba, compBytes, width, height);
		const ssim = mod.calculate_ssim(sourceRgba, compBytes, width, height);
		return {
			msSsim: Number.isFinite(msSsim) ? msSsim : undefined,
			ssim: Number.isFinite(ssim) ? ssim : undefined,
		};
	} catch {
		return {};
	} finally {
		compressedBitmap?.close();
		if (compCanvas) {
			compCanvas.width = 0;
			compCanvas.height = 0;
		}
	}
}
