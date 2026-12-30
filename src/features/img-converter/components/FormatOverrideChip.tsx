'use client';

import { memo } from 'react';
import { FORMAT_INFO, type ConvertOutputFormat } from '@/features/img-converter/types';

interface FormatOverrideChipProps {
	displayFormat: ConvertOutputFormat;
	isOverridden: boolean;
}

export const FormatOverrideChip = memo(function FormatOverrideChip({
	displayFormat,
	isOverridden,
}: FormatOverrideChipProps) {
	const label = FORMAT_INFO[displayFormat].label;

	return (
		<span
			title={isOverridden ? 'Custom settings — tap row to edit' : 'Global settings'}
			className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-medium ${
				isOverridden
					? 'bg-accent-soft text-accent-text border-accent/40'
					: 'text-secondary border-border bg-white/5'
			}`}
		>
			<span>→ {label}</span>
			{isOverridden && (
				<>
					<span aria-hidden="true" className="text-[10px]">
						★
					</span>
					<span className="sr-only"> (custom)</span>
				</>
			)}
		</span>
	);
});
