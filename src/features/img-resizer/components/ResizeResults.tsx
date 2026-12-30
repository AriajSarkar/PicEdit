'use client';

import { memo } from 'react';
import type { ResizeItem } from '@/features/img-resizer/types';
import { ComparisonResults } from '@/components/ComparisonResults';
import { formatBytes } from '@/lib/imageUtils';

interface ResizeResultsProps {
	items: ResizeItem[];
	onRemove: (id: string) => void;
	onDownload: (id: string) => void;
	onShare?: (id: string) => void;
	canShare?: boolean;
	onResize: (id: string) => void;
	onRetry: (id: string) => void;
	onCancel: (id: string) => void;
	getOutputDimensions: (item: ResizeItem) => { width: number; height: number };
}

export const ResizeResults = memo(function ResizeResults(props: ResizeResultsProps) {
	const complianceItems = props.items.filter(
		(i) => i.status === 'done' && i.result?.targetCompliance,
	);

	return (
		<div className="space-y-3">
			<ComparisonResults mode="resize" {...props} />
			{complianceItems.length > 0 && (
				<div className="flex flex-wrap gap-2">
					{complianceItems.map((item) => {
						const res = item.result!;
						const comp = res.targetCompliance!;
						const ok = comp.withinBudget;
						return (
							<div
								key={item.id}
								className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[11px] ${
									ok
										? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
										: 'border-amber-500/30 bg-amber-500/10 text-amber-300'
								}`}
							>
								<span className="max-w-32 truncate font-sans font-medium">
									{item.file.name}
								</span>
								<span>
									{formatBytes(res.newSize)} /{' '}
									{comp.targetMinBytes > 0
										? `${Math.round(comp.targetMinBytes / 1024)}–`
										: '≤'}
									{Math.round(comp.targetMaxBytes / 1024)} KB{' '}
									{ok ? 'OK' : comp.exceededMax ? 'OVER' : 'LOW'}
								</span>
							</div>
						);
					})}
				</div>
			)}
		</div>
	);
});
