'use client';

import { memo } from 'react';
import { AnimatePresence } from 'motion/react';
import type { PerImageDims, ResizerConfig, ResizeItem } from '@/features/img-resizer/types';
import {
	calculateOutputDimensions,
	hasItemOverride,
	resolveItemResizerConfig,
} from '@/features/img-resizer/lib/resizeUtils';
import { ResizeRow } from './ResizeRow';

const MAX_VISIBLE = 5;

interface ResizeResultsProps {
	items: ResizeItem[];
	globalConfig: ResizerConfig;
	itemOverrides: Map<string, Partial<ResizerConfig>>;
	perImageDims: PerImageDims;
	selectedItemId: string | null;
	onSelectItem: (id: string) => void;
	onOpenVisual?: (id: string) => void;
	onRemove: (id: string) => void;
	onDownload: (id: string) => void;
	onShare?: (id: string) => void;
	canShare?: boolean;
	onResize: (id: string) => void;
	onRetry: (id: string) => void;
	onCancel: (id: string) => void;
}

export const ResizeResults = memo(function ResizeResults({
	items,
	globalConfig,
	itemOverrides,
	perImageDims,
	selectedItemId,
	onSelectItem,
	onOpenVisual,
	onRemove,
	onDownload,
	onShare,
	canShare,
	onResize,
	onRetry,
	onCancel,
}: ResizeResultsProps) {
	if (items.length === 0) return null;

	const { doneCount, processingCount, errorCount } = items.reduce(
		(acc, item) => {
			if (item.status === 'done') acc.doneCount += 1;
			else if (item.status === 'processing') acc.processingCount += 1;
			else if (item.status === 'error') acc.errorCount += 1;
			return acc;
		},
		{ doneCount: 0, processingCount: 0, errorCount: 0 },
	);

	const needsScroll = items.length > MAX_VISIBLE;
	const rowElements = items.map((item) => {
		const rawOverride = itemOverrides.get(item.id);
		const resolvedConfig = resolveItemResizerConfig(globalConfig, rawOverride);
		const dimOverride = perImageDims.get(item.id);
		const outputDims =
			item.status === 'done' && item.result
				? { width: item.result.width, height: item.result.height }
				: item.originalWidth === 0
					? { width: 0, height: 0 }
					: dimOverride && dimOverride.width > 0 && dimOverride.height > 0
						? { width: dimOverride.width, height: dimOverride.height }
						: calculateOutputDimensions(
								item.originalWidth,
								item.originalHeight,
								resolvedConfig,
							);
		return (
			<ResizeRow
				key={item.id}
				item={item}
				resolvedConfig={resolvedConfig}
				outputDims={outputDims}
				isSelected={selectedItemId === item.id}
				hasOverride={hasItemOverride(rawOverride)}
				onSelect={onSelectItem}
				onOpenVisual={onOpenVisual}
				onRemove={onRemove}
				onDownload={onDownload}
				onShare={onShare}
				canShare={canShare}
				onResize={onResize}
				onRetry={onRetry}
				onCancel={onCancel}
			/>
		);
	});

	return (
		<div className="space-y-3">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex flex-wrap items-center gap-2">
					<h3 className="text-muted flex items-center gap-2 text-sm font-medium tracking-wider uppercase">
						<div className="bg-accent/60 h-4 w-1 rounded-full" />
						Images ({items.length})
					</h3>
					<span className="text-muted text-[11px]">Tap a file to customize</span>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					{processingCount > 0 && (
						<span className="bg-accent/10 text-accent-text inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs">
							<span className="bg-accent h-1.5 w-1.5 animate-pulse rounded-full [animation-iteration-count:3]" />
							{processingCount} resizing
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

			<div className={`space-y-2 ${needsScroll ? 'max-h-[452px] overflow-y-auto pr-1' : ''}`}>
				{items.length > 30 ? (
					rowElements
				) : (
					<AnimatePresence initial={false}>{rowElements}</AnimatePresence>
				)}
			</div>
		</div>
	);
});
