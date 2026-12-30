// ═══════════════════════════════════════════════════════════════════
// PicEdit — Converter Workspace Pure UI Helpers & Static Config
// ═══════════════════════════════════════════════════════════════════

import type { StepGuideItem } from '@/components';
import {
	FORMAT_INFO,
	type ConverterConfig,
	type ConvertOutputFormat,
	type TracerConfig,
} from '@/features/img-converter/types';
import type { PrimaryActionIcon, QueueCounts } from './converterActionUtils';

export const CONVERT_FORMATS: string[] = [
	'JPEG',
	'PNG',
	'WebP',
	'AVIF',
	'BMP',
	'TIFF',
	'SVG',
	'GIF',
];

export const TRACE_FORMATS: string[] = ['JPEG', 'PNG', 'WebP', 'BMP', 'TIFF', 'GIF'];

export const CONVERT_STEPS: readonly StepGuideItem[] = [
	{
		step: '1',
		label: 'Upload',
		icon: 'M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5',
	},
	{
		step: '2',
		label: 'Format / PDF',
		icon: 'M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4',
	},
	{
		step: '3',
		label: 'Share / Save',
		icon: 'M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3',
	},
];

export const TRACE_STEPS: readonly StepGuideItem[] = [
	{
		step: '1',
		label: 'Upload',
		icon: 'M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5',
	},
	{
		step: '2',
		label: 'Tune',
		icon: 'M10.5 6h9.75M10.5 6a1.5 1.5 0 11-3 0m3 0a1.5 1.5 0 10-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-9.75 0h9.75',
	},
	{
		step: '3',
		label: 'Share / SVG',
		icon: 'M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3',
	},
];

export const ACTION_ICON_PATHS: Record<PrimaryActionIcon, string> = {
	swap: 'M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4',
	pdf: 'M19 20H5a2 2 0 01-2-2V6a2 2 0 012-2h10a2 2 0 012 2v1m2 13a2 2 0 01-2-2V9a2 2 0 012-2h2a2 2 0 012 2v9a2 2 0 01-2 2h-2z',
	trace: 'M9.53 16.122a3 3 0 00-5.78 1.128 2.25 2.25 0 01-2.4 2.245 4.5 4.5 0 008.4-2.245c0-.399-.078-.78-.22-1.128z',
	share: 'M7.217 10.907a2.25 2.25 0 100 2.186m0-2.186c.18.324.283.696.283 1.093s-.103.77-.283 1.093m0-2.186l9.566-5.314m-9.566 7.5l9.566 5.314m0 0a2.25 2.25 0 103.935 2.186 2.25 2.25 0 00-3.935-2.186zm0-12.814a2.25 2.25 0 103.933-2.185 2.25 2.25 0 00-3.933 2.185z',
	stop: 'M6 6h12v12H6z',
	retry: 'M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15',
};

export function formatConverterSummary(config: ConverterConfig): string {
	const info = FORMAT_INFO[config.outputFormat];
	if (config.outputFormat === 'pdf') {
		const sizeLabel = config.pdfPageSize === 'fit' ? 'Fit' : config.pdfPageSize.toUpperCase();
		return `PDF · ${sizeLabel} · ${config.pdfDpi} DPI · ${Math.round(config.quality * 100)}%`;
	}
	if (config.outputFormat === 'ico') {
		return `ICO · ${config.icoSizes.length} ${config.icoSizes.length === 1 ? 'size' : 'sizes'}${config.grayscale ? ' · Gray' : ''}`;
	}
	const parts = [info.label];
	if (info.supportsQuality) parts.push(`${Math.round(config.quality * 100)}%`);
	if (config.grayscale) parts.push('Gray');
	return parts.join(' · ');
}

export function formatTracerSummary(config: TracerConfig): string {
	const presetLabel =
		config.preset === 'bw'
			? 'B&W'
			: config.preset.charAt(0).toUpperCase() + config.preset.slice(1);
	return `${presetLabel} · ${config.colorMode === 'color' ? 'Color' : 'B&W'} · ${config.hierarchical === 'stacked' ? 'Stacked' : 'Cutout'}`;
}

export function countQueueItems(items: readonly { status: string }[]): QueueCounts {
	let done = 0;
	let pending = 0;
	let retryable = 0;
	let processing = 0;
	for (const i of items) {
		if (i.status === 'done') {
			done++;
			retryable++;
		} else if (i.status === 'pending') {
			pending++;
		} else if (i.status === 'error') {
			pending++;
			retryable++;
		} else if (i.status === 'processing') {
			processing++;
		}
	}
	return {
		doneCount: done,
		pendingCount: pending,
		retryableCount: retryable,
		processingCount: processing,
	};
}

export function formatDoneOutputSummary(
	items: readonly { status: string; result?: { outputFormat: string } | undefined }[],
): string | undefined {
	const counts = new Map<string, number>();
	for (const item of items) {
		if (item.status !== 'done' || !item.result) continue;
		const raw = item.result.outputFormat;
		const label =
			raw in FORMAT_INFO ? FORMAT_INFO[raw as ConvertOutputFormat].label : raw.toUpperCase();
		counts.set(label, (counts.get(label) ?? 0) + 1);
	}
	return counts.size > 0
		? Array.from(counts.entries())
				.map(([label, n]) => `${n} ${label}`)
				.join(' · ')
		: undefined;
}
