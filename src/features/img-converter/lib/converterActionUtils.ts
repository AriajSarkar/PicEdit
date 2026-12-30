// ═══════════════════════════════════════════════════════════════════
// PicEdit — Image Converter Pure Action & Queue Helpers
// ═══════════════════════════════════════════════════════════════════

import { getOutputFilename } from '@/lib/fileUtils';
import { createZip } from '@/lib/zipUtils';
import {
	FORMAT_INFO,
	type ConverterConfig,
	type ConvertOutputFormat,
	type PerFileOverride,
} from '@/features/img-converter/types';

export type PrimaryActionKind =
	| 'loading'
	| 'cancel'
	| 'convert'
	| 'create-pdf'
	| 'trace'
	| 'export'
	| 'retry';

export type PrimaryActionIcon = 'swap' | 'pdf' | 'trace' | 'share' | 'stop' | 'retry';

export interface PrimaryActionSpec {
	kind: PrimaryActionKind;
	label: string;
	shortLabel: string;
	subLabel?: string;
	icon: PrimaryActionIcon;
	disabled: boolean;
}

export interface QueueFormatBreakdown {
	counts: Partial<Record<ConvertOutputFormat, number>>;
	uniqueFormats: ConvertOutputFormat[];
	isMixed: boolean;
	allPdf: boolean;
	overrideCount: number;
}

export interface QueueCounts {
	pendingCount: number;
	doneCount: number;
	retryableCount: number;
	processingCount: number;
}

interface ItemWithOverride {
	status: string;
	override?: PerFileOverride | undefined;
}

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

const FORMAT_ORDER = Object.keys(FORMAT_INFO) as ConvertOutputFormat[];

/** Return the effective ConverterConfig for a single queue item. */
export function resolveItemConfig(
	item: Pick<ItemWithOverride, 'override'>,
	globalConfig: ConverterConfig,
): ConverterConfig {
	const fmt = item.override?.outputFormat;
	if (!fmt || fmt === globalConfig.outputFormat) return globalConfig;
	return { ...globalConfig, outputFormat: fmt };
}

/**
 * Compute per-format counts and override summary for queue items.
 * Complexity: O(n) over items, bounded O(1) over the 8 output formats.
 */
export function getQueueFormatBreakdown(
	items: readonly ItemWithOverride[],
	globalConfig: ConverterConfig,
	onlyPending = true,
): QueueFormatBreakdown {
	const counts: Partial<Record<ConvertOutputFormat, number>> = {};
	let overrideCount = 0;

	for (const item of items) {
		if (onlyPending && item.status !== 'pending' && item.status !== 'error') continue;
		const overrideFmt = item.override?.outputFormat;
		const fmt = overrideFmt ?? globalConfig.outputFormat;
		counts[fmt] = (counts[fmt] ?? 0) + 1;
		if (overrideFmt && overrideFmt !== globalConfig.outputFormat) {
			overrideCount++;
		}
	}

	const uniqueFormats = FORMAT_ORDER.filter((fmt) => (counts[fmt] ?? 0) > 0);
	return {
		counts,
		uniqueFormats,
		isMixed: uniqueFormats.length > 1,
		allPdf: uniqueFormats.length === 1 && uniqueFormats[0] === 'pdf',
		overrideCount,
	};
}

/** Format a compact summary such as "2 PDF · 1 PNG". */
export function formatBreakdownLabel(breakdown: QueueFormatBreakdown): string {
	return breakdown.uniqueFormats
		.map((fmt) => `${breakdown.counts[fmt]} ${FORMAT_INFO[fmt].label}`)
		.join(' · ');
}

/** Resolve the single primary CTA reflecting saved settings and per-file overrides. */
export function resolvePrimaryAction(params: {
	mode: 'convert' | 'trace';
	isHydrated: boolean;
	isProcessing: boolean;
	isBuildingPdf: boolean;
	pdfProgressPercent: number;
	convConfig: ConverterConfig;
	convItems: readonly ItemWithOverride[];
	counts: QueueCounts;
}): PrimaryActionSpec {
	const {
		mode,
		isHydrated,
		isProcessing,
		isBuildingPdf,
		pdfProgressPercent,
		convConfig,
		convItems,
		counts,
	} = params;

	if (isBuildingPdf) {
		return {
			kind: 'loading',
			label: `Building PDF ${pdfProgressPercent}%`,
			shortLabel: `PDF ${pdfProgressPercent}%`,
			icon: 'pdf',
			disabled: true,
		};
	}

	if (isProcessing) {
		return {
			kind: 'cancel',
			label: `Cancel (${counts.processingCount})`,
			shortLabel: 'Cancel',
			icon: 'stop',
			disabled: false,
		};
	}

	if (!isHydrated) {
		return {
			kind: 'loading',
			label: 'Loading settings…',
			shortLabel: 'Loading…',
			icon: 'swap',
			disabled: true,
		};
	}

	if (counts.pendingCount > 0) {
		if (mode === 'trace') {
			return {
				kind: 'trace',
				label: `Trace to SVG (${counts.pendingCount})`,
				shortLabel: `Trace SVG (${counts.pendingCount})`,
				icon: 'trace',
				disabled: false,
			};
		}

		const breakdown = getQueueFormatBreakdown(convItems, convConfig, true);

		if (breakdown.allPdf) {
			return {
				kind: 'create-pdf',
				label:
					counts.pendingCount === 1
						? 'Create PDF'
						: `Create PDF · ${counts.pendingCount} pages`,
				shortLabel:
					counts.pendingCount === 1 ? 'Create PDF' : `PDF (${counts.pendingCount})`,
				icon: 'pdf',
				disabled: false,
			};
		}

		if (breakdown.isMixed) {
			return {
				kind: 'convert',
				label: `Convert Queue (${counts.pendingCount})`,
				shortLabel: `Convert (${counts.pendingCount})`,
				subLabel: formatBreakdownLabel(breakdown),
				icon: 'swap',
				disabled: false,
			};
		}

		const targetFmt = breakdown.uniqueFormats[0] ?? convConfig.outputFormat;
		const fmtLabel = FORMAT_INFO[targetFmt].label;
		return {
			kind: 'convert',
			label: `Convert to ${fmtLabel} (${counts.pendingCount})`,
			shortLabel: `→ ${fmtLabel} (${counts.pendingCount})`,
			icon: 'swap',
			disabled: false,
		};
	}

	if (counts.doneCount > 0) {
		return {
			kind: 'export',
			label:
				counts.doneCount === 1 ? 'Export & Share' : `Export & Share (${counts.doneCount})`,
			shortLabel: counts.doneCount === 1 ? 'Export' : `Export (${counts.doneCount})`,
			icon: 'share',
			disabled: false,
		};
	}

	return {
		kind: 'retry',
		label: `Retry All (${counts.retryableCount})`,
		shortLabel: 'Retry All',
		icon: 'retry',
		disabled: counts.retryableCount === 0,
	};
}

/**
 * Deduplicate filenames case-insensitively (e.g. `photo.jpg`, `photo (2).jpg`).
 * Mutates `used` to reserve the returned filename.
 */
export function ensureUniqueFilename(filename: string, used: Set<string>): string {
	const key = filename.toLowerCase();
	if (!used.has(key)) {
		used.add(key);
		return filename;
	}

	const lastDot = filename.lastIndexOf('.');
	const base = lastDot > 0 ? filename.slice(0, lastDot) : filename;
	const ext = lastDot > 0 ? filename.slice(lastDot) : '';

	let counter = 2;
	while (true) {
		const candidate = `${base} (${counter})${ext}`;
		const candidateKey = candidate.toLowerCase();
		if (!used.has(candidateKey)) {
			used.add(candidateKey);
			return candidate;
		}
		counter++;
	}
}

/** Trigger a Blob download with delayed Object URL revocation for mobile browsers. */
export function triggerDelayedBlobDownload(blob: Blob, filename: string): void {
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	a.click();
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Download completed items directly (1 file) or as a deduplicated ZIP archive (2+ files). */
export async function downloadAllDeduped<T extends DownloadableItem>(
	items: readonly T[],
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

	const usedNames = new Set<string>();
	const entries = await Promise.all(
		done.map(async (item) => {
			const result = item.result!;
			const rawName = getOutputFilename(item.file.name, suffix, result.format);
			const name = ensureUniqueFilename(rawName, usedNames);
			const buf = await result.blob.arrayBuffer();
			return { name, data: new Uint8Array(buf) };
		}),
	);

	const randomSuffix = Math.random().toString(36).substring(2, 8);
	const zip = createZip(entries);
	triggerDelayedBlobDownload(zip, `${zipPrefix}-${randomSuffix}.zip`);
}
