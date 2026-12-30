'use client';

import { memo } from 'react';
import { AnimatePresence } from 'motion/react';
import type { CompressionItem } from '@/features/img-compressor/hooks/useCompression';
import { CompressionRow } from './CompressionRow';

interface CompressionResultsProps {
	items: CompressionItem[];
	onRemove: (id: string) => void;
	onDownload: (id: string) => void;
	onShare?: (id: string) => void;
	canShare?: boolean;
	onCompress: (id: string) => void;
	onRetry: (id: string) => void;
	onCancel: (id: string) => void;
	getEstimate?: (item: CompressionItem) => number;
}

const MAX_VISIBLE = 5;
const ITEM_HEIGHT = 88;
const ITEM_GAP = 8;

export const CompressionResults = memo(function CompressionResults({
	items,
	onRemove,
	onDownload,
	onShare,
	canShare,
	onCompress,
	onRetry,
	onCancel,
	getEstimate,
}: CompressionResultsProps) {
	if (items.length === 0) return null;

	const needsScroll = items.length > MAX_VISIBLE;
	const maxHeight = MAX_VISIBLE * ITEM_HEIGHT + (MAX_VISIBLE - 1) * ITEM_GAP;

	const { doneCount, processingCount, errorCount } = items.reduce(
		(acc, item) => {
			if (item.status === 'done') acc.doneCount += 1;
			else if (item.status === 'processing') acc.processingCount += 1;
			else if (item.status === 'error') acc.errorCount += 1;
			return acc;
		},
		{ doneCount: 0, processingCount: 0, errorCount: 0 },
	);

	const rows = items.map((item) => (
		<CompressionRow
			key={item.id}
			item={item}
			onRemove={onRemove}
			onDownload={onDownload}
			onShare={onShare}
			canShare={canShare}
			onCompress={onCompress}
			onRetry={onRetry}
			onCancel={onCancel}
			getEstimate={getEstimate}
		/>
	));

	return (
		<div className="space-y-3">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h3 className="text-muted flex items-center gap-2 text-sm font-medium tracking-wider uppercase">
					<span className="bg-accent/60 h-4 w-1 rounded-full" />
					Images ({items.length})
				</h3>
				<div className="flex flex-wrap items-center gap-2">
					{processingCount > 0 && (
						<span className="bg-accent-soft text-accent-text inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs">
							{processingCount} processing
						</span>
					)}
					{doneCount > 0 && (
						<span className="bg-success-soft text-success inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs">
							{doneCount} done
						</span>
					)}
					{errorCount > 0 && (
						<span className="bg-error-soft text-error inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs">
							{errorCount} failed
						</span>
					)}
				</div>
			</div>

			<div
				className={needsScroll ? 'overflow-y-auto pr-1' : undefined}
				style={needsScroll ? { maxHeight } : undefined}
			>
				<div className="space-y-2">
					{items.length > 30 ? (
						rows
					) : (
						<AnimatePresence initial={false}>{rows}</AnimatePresence>
					)}
				</div>
			</div>

			{needsScroll && (
				<p className="text-muted text-center text-xs">
					Scroll to see {items.length - MAX_VISIBLE} more
				</p>
			)}
		</div>
	);
});
