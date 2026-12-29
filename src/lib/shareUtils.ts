'use client';

import { useSyncExternalStore } from 'react';

export type ShareStatus = 'shared' | 'aborted' | 'blocked' | 'unsupported' | 'error';

export interface ShareResult {
	status: ShareStatus;
	message?: string;
}

export interface ShareableItem {
	id: string;
	file: File;
	status: string;
	result?: {
		blob: Blob;
		format: string;
	};
}

/** Map a format or extension name to its canonical MIME type. */
export function getMimeTypeForFormat(format: string): string {
	switch (format.trim().toLowerCase().replace(/^\./, '')) {
		case 'jpeg':
		case 'jpg':
			return 'image/jpeg';
		case 'png':
			return 'image/png';
		case 'webp':
			return 'image/webp';
		case 'avif':
			return 'image/avif';
		case 'bmp':
			return 'image/bmp';
		case 'tiff':
		case 'tif':
			return 'image/tiff';
		case 'ico':
			return 'image/x-icon';
		case 'svg':
			return 'image/svg+xml';
		case 'pdf':
			return 'application/pdf';
		default:
			return 'application/octet-stream';
	}
}

/** Build an output filename by stripping any existing extension and appending suffix + format ext. */
export function getOutputFilename(originalName: string, suffix: string, format: string): string {
	const normalizedFormat = format.trim().toLowerCase().replace(/^\./, '');
	const ext = normalizedFormat === 'jpeg' ? 'jpg' : normalizedFormat || 'bin';
	const lastDot = originalName.lastIndexOf('.');
	const baseName = lastDot > 0 ? originalName.slice(0, lastDot) : originalName;
	const cleanSuffix = suffix ? (suffix.startsWith('-') ? suffix : `-${suffix}`) : '';
	return `${baseName || 'file'}${cleanSuffix}.${ext}`;
}

/** Wrap a Blob in a File with a proper MIME type derived from format (or blob fallback). */
export function buildOutputFile(blob: Blob, filename: string, format: string): File {
	const mappedMime = getMimeTypeForFormat(format);
	const mimeType =
		mappedMime !== 'application/octet-stream' ? mappedMime : blob.type || mappedMime;
	return new File([blob], filename, { type: mimeType, lastModified: Date.now() });
}

/** SSR-safe feature check for Web Share API file sharing. */
export function isFileShareSupported(): boolean {
	if (typeof navigator === 'undefined') return false;
	if (
		typeof navigator.share !== 'function' ||
		typeof navigator.canShare !== 'function' ||
		typeof File !== 'function'
	) {
		return false;
	}
	try {
		const probe = new File([''], 'probe.png', { type: 'image/png' });
		return navigator.canShare({ files: [probe] });
	} catch {
		return false;
	}
}

const subscribeNoop = () => () => {};

/**
 * Hydration-safe hook reporting whether the current browser supports Web Share with files.
 * Returns `false` during SSR and initial hydration render, then updates on the client.
 */
export function useCanShareFiles(): boolean {
	return useSyncExternalStore(
		subscribeNoop,
		() => isFileShareSupported(),
		() => false,
	);
}

/** Check whether the browser reports support for sharing the exact provided File array. */
export function canShareFiles(files: File[]): boolean {
	if (files.length === 0 || typeof navigator === 'undefined') return false;
	if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
		return false;
	}
	try {
		return navigator.canShare({ files });
	} catch {
		return false;
	}
}

/** Share one or more File objects using the system share sheet. */
export async function shareFiles(
	files: File[],
	options?: { title?: string; text?: string },
): Promise<ShareResult> {
	if (files.length === 0) {
		return { status: 'error', message: 'No files to share.' };
	}
	if (
		typeof navigator === 'undefined' ||
		typeof navigator.share !== 'function' ||
		typeof navigator.canShare !== 'function'
	) {
		return {
			status: 'unsupported',
			message: 'Sharing files is not supported on this browser.',
		};
	}
	if (!canShareFiles(files)) {
		return {
			status: 'unsupported',
			message:
				files.length > 1
					? 'Your browser cannot share multiple files at once. Try sharing individually or downloading.'
					: 'This file type cannot be shared on this browser.',
		};
	}

	const shareData: ShareData = {
		files,
		...(options?.title ? { title: options.title } : {}),
		...(options?.text ? { text: options.text } : {}),
	};

	try {
		await navigator.share(shareData);
		return { status: 'shared' };
	} catch (error) {
		const errName =
			error instanceof DOMException || error instanceof Error ? error.name : undefined;
		const errMessage =
			error instanceof DOMException || error instanceof Error ? error.message : undefined;
		if (errName === 'AbortError') {
			return { status: 'aborted' };
		}
		if (errName === 'NotAllowedError') {
			return {
				status: 'blocked',
				message: 'Share sheet was blocked. Tap Share again to open it.',
			};
		}
		return {
			status: 'error',
			message: errMessage || 'Failed to share files.',
		};
	}
}

/** Share an arbitrary Blob as a named File with an explicit MIME type. */
export async function shareBlob(
	blob: Blob,
	filename: string,
	mimeType: string,
	title?: string,
): Promise<ShareResult> {
	const type = mimeType || blob.type || 'application/octet-stream';
	const file = new File([blob], filename, { type, lastModified: Date.now() });
	return shareFiles([file], title ? { title } : undefined);
}

/** Share a single completed item from a tool queue. */
export async function shareOne<T extends ShareableItem>(
	items: T[],
	id: string,
	suffix: string,
	title?: string,
): Promise<ShareResult> {
	const item = items.find((i) => i.id === id);
	if (!item?.result) {
		return { status: 'error', message: 'Processed file is not ready to share.' };
	}
	const filename = getOutputFilename(item.file.name, suffix, item.result.format);
	const file = buildOutputFile(item.result.blob, filename, item.result.format);
	return shareFiles([file], { title: title || filename });
}

/** Share all completed items directly via the system share sheet. */
export async function shareAll<T extends ShareableItem>(
	items: T[],
	suffix: string,
	title?: string,
): Promise<ShareResult> {
	const done = items.filter((i) => i.status === 'done' && i.result);
	if (done.length === 0) {
		return { status: 'error', message: 'No completed files to share.' };
	}
	const files = done.map((item) => {
		const filename = getOutputFilename(item.file.name, suffix, item.result!.format);
		return buildOutputFile(item.result!.blob, filename, item.result!.format);
	});
	if (files.length > 1 && !canShareFiles(files)) {
		return {
			status: 'unsupported',
			message:
				'Your browser cannot share multiple files at once. Share items individually or download all.',
		};
	}
	return shareFiles(files, title ? { title } : undefined);
}

/**
 * Share a PDF Blob with explicit `application/pdf` MIME type and `.pdf` extension
 * so Android and WhatsApp share targets consistently recognize the document.
 */
export async function sharePdfBlob(
	blob: Blob,
	filename: string,
	title?: string,
): Promise<ShareResult> {
	const trimmed = filename.trim() || 'document.pdf';
	const pdfFilename = trimmed.toLowerCase().endsWith('.pdf') ? trimmed : `${trimmed}.pdf`;
	const pdfBlob =
		blob.type === 'application/pdf' ? blob : new Blob([blob], { type: 'application/pdf' });
	const file = new File([pdfBlob], pdfFilename, {
		type: 'application/pdf',
		lastModified: Date.now(),
	});
	return shareFiles([file], { title: title || pdfFilename });
}
