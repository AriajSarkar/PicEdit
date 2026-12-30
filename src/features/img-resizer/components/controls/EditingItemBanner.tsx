'use client';

import { memo } from 'react';

interface EditingItemBannerProps {
	fileName: string;
	isCustom: boolean;
	disabled?: boolean;
	onUseGlobal: () => void;
	onResetItem: () => void;
}

export const EditingItemBanner = memo(function EditingItemBanner({
	fileName,
	isCustom,
	disabled = false,
	onUseGlobal,
	onResetItem,
}: EditingItemBannerProps) {
	return (
		<div className="border-accent/35 bg-accent/10 space-y-2 rounded-xl border p-2.5">
			<div className="flex min-w-0 items-center justify-between gap-2">
				<div className="min-w-0 flex-1">
					<span className="text-muted block text-[10px] font-medium tracking-wider uppercase">
						Editing file
					</span>
					<p className="text-foreground truncate text-xs font-medium" title={fileName}>
						{fileName}
					</p>
				</div>
				<span
					className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
						isCustom
							? 'bg-accent/20 text-accent-text border-accent/30 border'
							: 'text-secondary border-border border bg-white/5'
					}`}
				>
					{isCustom ? 'Custom' : 'Global'}
				</span>
			</div>
			<div className="flex items-center gap-1.5">
				<button
					type="button"
					onClick={onUseGlobal}
					className="border-border bg-background/80 text-secondary hover:text-foreground min-h-8 flex-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors"
				>
					Use Global
				</button>
				{isCustom && (
					<button
						type="button"
						onClick={onResetItem}
						disabled={disabled}
						className="border-accent/30 bg-background/80 text-accent-text hover:bg-accent/15 min-h-8 flex-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-50"
					>
						Reset to Global
					</button>
				)}
			</div>
		</div>
	);
});
