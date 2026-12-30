import { getOutputFilename } from './fileUtils';
import { getMimeType } from './imageUtils';

export type ShareStatus = 'shared' | 'aborted' | 'blocked' | 'unsupported' | 'error';

export interface ShareResult {
	status: ShareStatus;
	message?: string | undefined;
}

export interface ShareableItem {
	id: string;
	file: File;
	status: string;
	result?:
		| {
				blob: Blob;
				format: string;
		  }
		| undefined;
}

export { getOutputFilename };

/** Wrap a Blob in a File with a proper MIME type derived from format (or blob fallback). */
export function buildOutputFile(blob: Blob, filename: string, format: string): File {
	const mappedMime = getMimeType(format);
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
	options?: { title?: string | undefined; text?: string | undefined },
): Promise<ShareResult> {
	if (files.length === 0) {
		return { status: 'error', message: 'No files to share.' };
	}
	if (
		typeof navigator === 'undefined' ||
		typeof navigator.share !== 'function' ||
		typeof navigator.canShare !== 'function'
	) {
		const isInsecureHttp = typeof window !== 'undefined' && !window.isSecureContext;
		return {
			status: 'unsupported',
			message: isInsecureHttp
				? 'Direct sharing requires HTTPS (blocked on plain http:// links). Tap Download instead, or open the HTTPS site on your phone.'
				: 'Direct sharing is not supported on this browser — use Download instead.',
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
		const result = item.result!;
		const filename = getOutputFilename(item.file.name, suffix, result.format);
		return buildOutputFile(result.blob, filename, result.format);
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
