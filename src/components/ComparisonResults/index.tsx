'use client';

import { memo } from 'react';
import { AnimatePresence } from 'motion/react';
import type {
	CompressionComparisonItem,
	ConversionComparisonItem,
	ResizeComparisonItem,
} from '@/types/comparison';
import { ScrollContainer, MAX_VISIBLE, ITEM_HEIGHT, ITEM_GAP } from './ScrollContainer';
import { ResultRow } from './ResultRow';

type CompressProps<T extends CompressionComparisonItem = CompressionComparisonItem> = {
	mode: 'compress';
	items: T[];
	onRemove: (id: string) => void;
	onDownload: (id: string) => void;
	onShare?: ((id: string) => void) | undefined;
	canShare?: boolean | undefined;
	onCompress: (id: string) => void;
	onRetry: (id: string) => void;
	onCancel: (id: string) => void;
	getEstimate?: ((item: T) => number) | undefined;
};

type ResizeProps<T extends ResizeComparisonItem = ResizeComparisonItem> = {
	mode: 'resize';
	items: T[];
	onRemove: (id: string) => void;
	onDownload: (id: string) => void;
	onShare?: ((id: string) => void) | undefined;
	canShare?: boolean | undefined;
	onResize: (id: string) => void;
	onRetry: (id: string) => void;
	onCancel: (id: string) => void;
	getOutputDimensions: (item: T) => { width: number; height: number };
};

type ConvertProps<T extends ConversionComparisonItem = ConversionComparisonItem> = {
	mode: 'convert';
	items: T[];
	onRemove: (id: string) => void;
	onDownload: (id: string) => void;
	onShare?: ((id: string) => void) | undefined;
	canShare?: boolean | undefined;
	onConvert: (id: string) => void;
	onRetry: (id: string) => void;
	onCancel: (id: string) => void;
};

export type GlobalCompressionResultsProps<
	TCompress extends CompressionComparisonItem = CompressionComparisonItem,
	TResize extends ResizeComparisonItem = ResizeComparisonItem,
	TConvert extends ConversionComparisonItem = ConversionComparisonItem,
> = CompressProps<TCompress> | ResizeProps<TResize> | ConvertProps<TConvert>;

function ComparisonResultsInner<
	TCompress extends CompressionComparisonItem = CompressionComparisonItem,
	TResize extends ResizeComparisonItem = ResizeComparisonItem,
	TConvert extends ConversionComparisonItem = ConversionComparisonItem,
>(props: GlobalCompressionResultsProps<TCompress, TResize, TConvert>) {
	const { items } = props;
	if (items.length === 0) return null;

	const needsScroll = items.length > MAX_VISIBLE;
	const containerMaxHeight = MAX_VISIBLE * ITEM_HEIGHT + (MAX_VISIBLE - 1) * ITEM_GAP;

	const { doneCount, processingCount, errorCount } = items.reduce(
		(acc, item) => {
			if (item.status === 'done') acc.doneCount += 1;
			else if (item.status === 'processing') acc.processingCount += 1;
			else if (item.status === 'error') acc.errorCount += 1;
			return acc;
		},
		{ doneCount: 0, processingCount: 0, errorCount: 0 },
	);

	return (
		<div className="space-y-3">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h3 className="text-muted flex items-center gap-2 text-sm font-medium tracking-wider uppercase">
					<div className="bg-accent/60 h-4 w-1 rounded-full" />
					Images ({items.length})
				</h3>
				<div className="flex flex-wrap items-center gap-2">
					{processingCount > 0 && (
						<span className="bg-accent/10 text-accent-text inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs">
							<span className="bg-accent h-1.5 w-1.5 animate-pulse rounded-full [animation-iteration-count:3]" />
							{processingCount}{' '}
							{props.mode === 'resize'
								? 'resizing'
								: props.mode === 'convert'
									? 'converting'
									: 'processing'}
						</span>
					)}
					{doneCount > 0 && (
						<span className="inline-flex items-center gap-1 rounded-full bg-green-500/10 px-2 py-0.5 text-xs text-green-400">
							{doneCount} done
						</span>
					)}
					{errorCount > 0 && (
						<span className="inline-flex items-center gap-1 rounded-full bg-red-500/10 px-2 py-0.5 text-xs text-red-400">
							{errorCount} failed
						</span>
					)}
				</div>
			</div>

			<ScrollContainer
				needsScroll={needsScroll}
				maxHeight={containerMaxHeight}
				itemCount={items.length}
			>
				<div className="space-y-2">
					{items.length > 30 ? (
						items.map((item) => (
							<ResultRow
								key={item.id}
								item={item}
								props={props as unknown as GlobalCompressionResultsProps}
							/>
						))
					) : (
						<AnimatePresence initial={false}>
							{items.map((item) => (
								<ResultRow
									key={item.id}
									item={item}
									props={props as unknown as GlobalCompressionResultsProps}
								/>
							))}
						</AnimatePresence>
					)}
				</div>
			</ScrollContainer>

			{needsScroll && (
				<div className="text-muted flex items-center justify-center gap-1.5 text-xs">
					<svg
						className="h-3.5 w-3.5"
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
						strokeWidth={2}
						style={{ animation: 'bounce 1s ease-in-out 3' }}
					>
						<path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
					</svg>
					Scroll to see {items.length - MAX_VISIBLE} more
				</div>
			)}
		</div>
	);
}

export const ComparisonResults = memo(ComparisonResultsInner) as typeof ComparisonResultsInner;
