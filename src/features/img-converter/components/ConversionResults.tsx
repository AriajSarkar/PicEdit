'use client';

import { memo, useMemo } from 'react';
import { AnimatePresence } from 'motion/react';
import type { ConversionItem } from '@/features/img-converter/hooks/useConversion';
import { FORMAT_INFO, type ConvertOutputFormat } from '@/features/img-converter/types';
import { ConversionItemRow } from '@/features/img-converter/components/ConversionItemRow';
import {
	ScrollContainer,
	MAX_VISIBLE,
	ITEM_HEIGHT,
	ITEM_GAP,
} from '@/components/ComparisonResults/ScrollContainer';

interface ConversionResultsProps {
	items: ConversionItem[];
	globalFormat: ConvertOutputFormat;
	onSetItemFormat: (id: string, format: ConvertOutputFormat | null) => void;
	onClearOverrides: () => void;
	onRemove: (id: string) => void;
	onDownload: (id: string) => void;
	onConvert: (id: string) => void;
	onRetry: (id: string) => void;
	onCancel: (id: string) => void;
	onShare?: ((id: string) => void) | undefined;
	canShare?: boolean | undefined;
}

export const ConversionResults = memo(function ConversionResults({
	items,
	globalFormat,
	onSetItemFormat,
	onClearOverrides,
	onRemove,
	onDownload,
	onConvert,
	onRetry,
	onCancel,
	onShare,
	canShare,
}: ConversionResultsProps) {
	const counts = useMemo(() => {
		let done = 0;
		let processing = 0;
		let error = 0;
		let custom = 0;
		for (const item of items) {
			if (item.status === 'done') done++;
			else if (item.status === 'processing') processing++;
			else if (item.status === 'error') error++;
			if (
				item.override?.outputFormat !== undefined &&
				item.override.outputFormat !== globalFormat
			) {
				custom++;
			}
		}
		return { done, processing, error, custom };
	}, [items, globalFormat]);

	if (items.length === 0) return null;

	const needsScroll = items.length > MAX_VISIBLE;
	const maxHeight = MAX_VISIBLE * ITEM_HEIGHT + (MAX_VISIBLE - 1) * ITEM_GAP;
	const globalLabel = FORMAT_INFO[globalFormat].label;

	return (
		<div className="space-y-3">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h3 className="text-muted flex items-center gap-2 text-sm font-medium tracking-wider uppercase">
					<span className="bg-accent/60 h-4 w-1 rounded-full" />
					Images ({items.length})
				</h3>
				<div className="flex flex-wrap items-center gap-2">
					{counts.processing > 0 && (
						<span className="bg-accent-soft text-accent-text inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs">
							<span className="bg-accent h-1.5 w-1.5 animate-pulse rounded-full" />
							{counts.processing} converting
						</span>
					)}
					{counts.done > 0 && (
						<span className="inline-flex items-center gap-1 rounded-full bg-green-500/10 px-2 py-0.5 text-xs text-green-400">
							{counts.done} done
						</span>
					)}
					{counts.error > 0 && (
						<span className="inline-flex items-center gap-1 rounded-full bg-red-500/10 px-2 py-0.5 text-xs text-red-400">
							{counts.error} failed
						</span>
					)}
				</div>
			</div>

			{counts.custom > 0 && (
				<div className="border-accent/25 bg-accent-soft flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs">
					<span className="text-secondary">
						{counts.custom} {counts.custom === 1 ? 'file uses' : 'files use'} a custom
						format
					</span>
					<button
						type="button"
						onClick={onClearOverrides}
						className="text-accent-text hover:text-foreground font-medium transition-colors"
					>
						Apply {globalLabel} to all
					</button>
				</div>
			)}

			<ScrollContainer needsScroll={needsScroll} maxHeight={maxHeight}>
				<div className="space-y-2">
					<AnimatePresence initial={false}>
						{items.map((item) => (
							<ConversionItemRow
								key={item.id}
								item={item}
								globalFormat={globalFormat}
								onSetItemFormat={onSetItemFormat}
								onRemove={onRemove}
								onDownload={onDownload}
								onConvert={onConvert}
								onRetry={onRetry}
								onCancel={onCancel}
								onShare={onShare}
								canShare={canShare}
							/>
						))}
					</AnimatePresence>
				</div>
			</ScrollContainer>

			{needsScroll && (
				<p className="text-muted text-center text-xs">
					Scroll to see {items.length - MAX_VISIBLE} more
				</p>
			)}
		</div>
	);
});
