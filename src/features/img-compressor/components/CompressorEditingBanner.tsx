'use client';

import { memo } from 'react';

interface CompressorEditingBannerProps {
	filename: string;
	isCustom: boolean;
	onUseGlobal: () => void;
	onResetToGlobal: () => void;
}

export const CompressorEditingBanner = memo(function CompressorEditingBanner({
	filename,
	isCustom,
	onUseGlobal,
	onResetToGlobal,
}: CompressorEditingBannerProps) {
	return (
		<div className="border-accent/30 bg-accent-soft mb-4 rounded-xl border p-3">
			<div className="flex items-start justify-between gap-2">
				<p className="text-foreground min-w-0 flex-1 text-xs leading-snug">
					<span className="text-muted">Editing: </span>
					<span className="font-medium break-all">{filename}</span>
				</p>
				<span
					className={`shrink-0 rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-medium ${
						isCustom
							? 'border-accent/40 bg-accent/20 text-accent-text'
							: 'border-border text-secondary bg-elevated'
					}`}
				>
					{isCustom ? 'Custom' : 'Global'}
				</span>
			</div>
			<div className="mt-2.5 flex flex-wrap gap-2">
				<button
					type="button"
					onClick={onUseGlobal}
					className="border-border bg-elevated text-foreground hover:border-border-light inline-flex min-h-9 items-center justify-center rounded-lg border px-2.5 text-xs font-medium transition-colors"
				>
					Use Global
				</button>
				{isCustom && (
					<button
						type="button"
						onClick={onResetToGlobal}
						className="text-accent-text hover:text-foreground inline-flex min-h-9 items-center justify-center rounded-lg px-2 text-xs font-medium transition-colors"
					>
						Reset to Global
					</button>
				)}
			</div>
		</div>
	);
});
