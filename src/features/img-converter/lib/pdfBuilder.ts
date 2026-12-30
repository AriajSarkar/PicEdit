/**
 * PDF Builder — generates single- and multi-page PDFs from JPEG images.
 *
 * Pure functions — no WASM dependency, no side effects.
 * `buildMultiPagePdfBlob()` avoids the contiguous full-PDF Uint8Array copy
 * by assembling `BlobPart[]` directly.
 *
 * Structure: PDF 1.4, N pages, each with an embedded JPEG via /DCTDecode.
 * Reference: PDF Reference 1.7 (ISO 32000-1:2008)
 */

import { type ConverterConfig } from './workerTypes';

// ── Constants ───────────────────────────────────────────────────────────────

const PDF_PAGES: Record<string, { w: number; h: number }> = {
	a4: { w: 595.28, h: 841.89 },
	letter: { w: 612, h: 792 },
	a3: { w: 841.89, h: 1190.55 },
	legal: { w: 612, h: 1008 },
};

const UTF8_ENCODER = new TextEncoder();

// ── Types ───────────────────────────────────────────────────────────────────

export interface PdfImagePage {
	jpegBytes: Uint8Array;
	pixelW: number;
	pixelH: number;
}

interface AssembledPdfParts {
	parts: BlobPart[];
	totalSize: number;
}

// ── Layout ──────────────────────────────────────────────────────────────────

function layoutPage(
	pxW: number,
	pxH: number,
	dpi: number,
	pageSize: string,
	fitMode: string,
	orientation: string,
): [number, number, number, number, number, number] {
	if (pageSize === 'fit') {
		const pw = (pxW * 72) / dpi;
		const ph = (pxH * 72) / dpi;
		return [pw, ph, 0, 0, pw, ph];
	}

	const pageDef = PDF_PAGES[pageSize] ?? { w: 595.28, h: 841.89 };
	let pageW = pageDef.w;
	let pageH = pageDef.h;

	const isLandscape = orientation === 'landscape' || (orientation === 'auto' && pxW > pxH);
	if (isLandscape) [pageW, pageH] = [pageH, pageW];

	const imgPtW = (pxW * 72) / dpi;
	const imgPtH = (pxH * 72) / dpi;

	let drawW: number;
	let drawH: number;

	switch (fitMode) {
		case 'fill': {
			const scale = Math.max(pageW / imgPtW, pageH / imgPtH);
			drawW = imgPtW * scale;
			drawH = imgPtH * scale;
			break;
		}
		case 'stretch': {
			drawW = pageW;
			drawH = pageH;
			break;
		}
		default: {
			const scale = Math.min(pageW / imgPtW, pageH / imgPtH);
			drawW = imgPtW * scale;
			drawH = imgPtH * scale;
			break;
		}
	}

	const x = (pageW - drawW) / 2;
	const y = (pageH - drawH) / 2;
	return [pageW, pageH, x, y, drawW, drawH];
}

function toBlobPart(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
	if (
		bytes.buffer instanceof ArrayBuffer &&
		bytes.byteOffset === 0 &&
		bytes.byteLength === bytes.buffer.byteLength
	) {
		return bytes as Uint8Array<ArrayBuffer>;
	}
	const copy = new Uint8Array(bytes.byteLength);
	copy.set(bytes);
	return copy;
}

function assemblePdfParts(pages: PdfImagePage[], config: ConverterConfig): AssembledPdfParts {
	const dpi = config.pdfDpi || 300;
	const pageSize = config.pdfPageSize || 'fit';
	const fitMode = config.pdfFitMode || 'contain';
	const orientation = config.pdfOrientation || 'auto';
	const n = pages.length;

	const encoded: Uint8Array<ArrayBuffer>[] = [];
	const pushText = (text: string) => {
		encoded.push(UTF8_ENCODER.encode(text) as Uint8Array<ArrayBuffer>);
	};

	pushText('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

	const pageRefs = Array.from({ length: n }, (_, i) => `${3 + i * 3} 0 R`).join(' ');
	pushText(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
	pushText(`2 0 obj\n<< /Type /Pages /Kids [${pageRefs}] /Count ${n} >>\nendobj\n`);

	for (let i = 0; i < n; i++) {
		const page = pages[i]!;
		const base = 3 + i * 3;
		const contentsObj = base + 1;
		const imageObj = base + 2;

		const [pageW, pageH, imgX, imgY, imgW, imgH] = layoutPage(
			page.pixelW,
			page.pixelH,
			dpi,
			pageSize,
			fitMode,
			orientation,
		);

		pushText(
			`${base} 0 obj\n<< /Type /Page /Parent 2 0 R ` +
				`/MediaBox [0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)}] ` +
				`/Contents ${contentsObj} 0 R ` +
				`/Resources << /XObject << /Im0 ${imageObj} 0 R >> >> ` +
				`>>\nendobj\n`,
		);

		const cs = `q ${imgW.toFixed(2)} 0 0 ${imgH.toFixed(2)} ${imgX.toFixed(2)} ${imgY.toFixed(2)} cm /Im0 Do Q`;
		pushText(
			`${contentsObj} 0 obj\n<< /Length ${cs.length} >>\nstream\n${cs}\nendstream\nendobj\n`,
		);

		pushText(
			`${imageObj} 0 obj\n<< /Type /XObject /Subtype /Image ` +
				`/Width ${page.pixelW} /Height ${page.pixelH} ` +
				`/ColorSpace /DeviceRGB /BitsPerComponent 8 ` +
				`/Filter /DCTDecode /Length ${page.jpegBytes.length} ` +
				`>>\nstream\n`,
		);
		encoded.push(toBlobPart(page.jpegBytes));
		pushText('\nendstream\nendobj\n');
	}

	let bytePos = 0;
	const actualOffsets: number[] = [0];

	bytePos = encoded[0]!.length;
	actualOffsets.push(bytePos);
	bytePos += encoded[1]!.length;
	actualOffsets.push(bytePos);
	bytePos += encoded[2]!.length;

	for (let i = 0; i < n; i++) {
		const base = 3 + i * 5;
		actualOffsets.push(bytePos);
		bytePos += encoded[base]!.length;
		actualOffsets.push(bytePos);
		bytePos += encoded[base + 1]!.length;
		actualOffsets.push(bytePos);
		bytePos +=
			encoded[base + 2]!.length + encoded[base + 3]!.length + encoded[base + 4]!.length;
	}

	const xrefOff = bytePos;
	const totalObjects = 2 + n * 3;
	const pad = (v: number) => v.toString().padStart(10, '0');

	let xrefStr = `xref\n0 ${totalObjects + 1}\n0000000000 65535 f \n`;
	for (let o = 1; o <= totalObjects; o++) {
		xrefStr += `${pad(actualOffsets[o] ?? 0)} 00000 n \n`;
	}

	const trailer = `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefOff}\n%%EOF`;
	const xrefBytes = UTF8_ENCODER.encode(xrefStr) as Uint8Array<ArrayBuffer>;
	const trailerBytes = UTF8_ENCODER.encode(trailer) as Uint8Array<ArrayBuffer>;

	encoded.push(xrefBytes, trailerBytes);

	return {
		parts: encoded,
		totalSize: bytePos + xrefBytes.length + trailerBytes.length,
	};
}

// ── Builders ────────────────────────────────────────────────────────────────

/**
 * Build a multi-page PDF directly as a `Blob` via `BlobPart[]`.
 * Avoids allocating a second contiguous `new Uint8Array(totalSize)` copy.
 */
export function buildMultiPagePdfBlob(pages: PdfImagePage[], config: ConverterConfig): Blob {
	const { parts } = assemblePdfParts(pages, config);
	return new Blob(parts, { type: 'application/pdf' });
}

/**
 * Build a single-page PDF as an `ArrayBuffer` (for transferable single-file worker output).
 */
export function buildPdf(
	jpegBuffer: ArrayBuffer,
	width: number,
	height: number,
	config: ConverterConfig,
): ArrayBuffer {
	return buildMultiPagePdf(
		[{ jpegBytes: new Uint8Array(jpegBuffer), pixelW: width, pixelH: height }],
		config,
	);
}

/**
 * Build a multi-page PDF as an `ArrayBuffer`.
 * Prefer `buildMultiPagePdfBlob()` for large merges to avoid extra full-size copies.
 */
export function buildMultiPagePdf(pages: PdfImagePage[], config: ConverterConfig): ArrayBuffer {
	const { parts, totalSize } = assemblePdfParts(pages, config);
	const final = new Uint8Array(totalSize);
	let pos = 0;
	for (const part of parts) {
		const chunk = part as Uint8Array;
		final.set(chunk, pos);
		pos += chunk.length;
	}
	return final.buffer;
}
