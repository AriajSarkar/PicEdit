// ═══════════════════════════════════════════════════════════════════
// PicEdit — Shared Download Utilities
// ═══════════════════════════════════════════════════════════════════

import { getOutputFilename } from './fileUtils';
import {
	DOWNLOAD_REVOKE_DELAY_MS,
	createZipFromBlobs,
	streamZipToFilePicker,
	triggerBlobDownload,
	type StreamingZipOptions,
} from './zipUtils';

export { DOWNLOAD_REVOKE_DELAY_MS, triggerBlobDownload };

interface DownloadableItem {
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

/**
 * Download a single processed item with delayed Object URL revocation.
 */
export function downloadOne<T extends DownloadableItem>(
	items: T[],
	id: string,
	suffix: string,
): void {
	const item = items.find((i) => i.id === id);
	if (!item?.result) return;
	const name = getOutputFilename(item.file.name, suffix, item.result.format);
	triggerBlobDownload(item.result.blob, name);
}

/**
 * Download all completed items — single file directly, or streaming/chunked ZIP for multiple.
 * Deduplicates filenames case-insensitively and sanitizes against zip-slip.
 */
export async function downloadAll<T extends DownloadableItem>(
	items: T[],
	suffix: string,
	zipPrefix: string,
	downloadOneFn: (id: string) => void,
	options?: StreamingZipOptions,
): Promise<void> {
	const done = items.filter((i) => i.status === 'done' && i.result);
	if (done.length === 0) return;

	if (done.length === 1) {
		const first = done[0];
		if (first) downloadOneFn(first.id);
		return;
	}

	const entries = done.map((item) => {
		const result = item.result!;
		return {
			name: getOutputFilename(item.file.name, suffix, result.format),
			blob: result.blob,
		};
	});

	const randomSuffix = Math.random().toString(36).substring(2, 8);
	const zipName = `${zipPrefix}-${randomSuffix}.zip`;

	const streamed = await streamZipToFilePicker(entries, zipName, options);
	if (streamed === 'saved' || streamed === 'cancelled') return;

	const zip = await createZipFromBlobs(entries, options);
	triggerBlobDownload(zip, zipName);
}
