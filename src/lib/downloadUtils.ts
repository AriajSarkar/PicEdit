// ═══════════════════════════════════════════════════════════════════
// PicEdit — Shared Download Utilities
// ═══════════════════════════════════════════════════════════════════

import { getOutputFilename } from './fileUtils';
import { createZip, downloadBlob } from './zipUtils';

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
 * Download a single processed item.
 */
export function downloadOne<T extends DownloadableItem>(
	items: T[],
	id: string,
	suffix: string,
): void {
	const item = items.find((i) => i.id === id);
	if (!item?.result) return;
	const name = getOutputFilename(item.file.name, suffix, item.result.format);
	downloadBlob(item.result.blob, name);
}

/**
 * Download all completed items — single file directly, or ZIP for multiple.
 */
export async function downloadAll<T extends DownloadableItem>(
	items: T[],
	suffix: string,
	zipPrefix: string,
	downloadOneFn: (id: string) => void,
): Promise<void> {
	const done = items.filter((i) => i.status === 'done' && i.result);
	if (done.length === 0) return;

	if (done.length === 1) {
		const first = done[0];
		if (first) downloadOneFn(first.id);
		return;
	}

	const entries = await Promise.all(
		done.map(async (item) => {
			const result = item.result!;
			const name = getOutputFilename(item.file.name, suffix, result.format);
			const buf = await result.blob.arrayBuffer();
			return { name, data: new Uint8Array(buf) };
		}),
	);

	const randomSuffix = Math.random().toString(36).substring(2, 8);
	const zip = createZip(entries);
	downloadBlob(zip, `${zipPrefix}-${randomSuffix}.zip`);
}
