'use client';

import { memo } from 'react';
import type { ConverterConfig, PdfPageSize, PdfOrientation } from '@/features/img-converter/types';

interface PdfOptionsCardProps {
	config: ConverterConfig;
	onUpdateConfig: (patch: Partial<ConverterConfig>) => void;
	totalCount: number;
	pdfTargetedCount: number;
	scope: 'all' | 'pdf-only';
	onScopeChange: (scope: 'all' | 'pdf-only') => void;
}

const QUICK_PAGE_SIZES: readonly { value: PdfPageSize; label: string }[] = [
	{ value: 'fit', label: 'Fit' },
	{ value: 'a4', label: 'A4' },
	{ value: 'letter', label: 'Letter' },
];

const QUICK_ORIENTATIONS: readonly { value: PdfOrientation; label: string }[] = [
	{ value: 'auto', label: 'Auto' },
	{ value: 'portrait', label: 'Portrait' },
	{ value: 'landscape', label: 'Landscape' },
];

export const PdfOptionsCard = memo(function PdfOptionsCard({
	config,
	onUpdateConfig,
	totalCount,
	pdfTargetedCount,
	scope,
	onScopeChange,
}: PdfOptionsCardProps) {
	const isSmallPreset = config.pdfDpi <= 150;
	const showScopeToggle = pdfTargetedCount > 0 && pdfTargetedCount < totalCount;

	return (
		<div className="border-border bg-surface/70 space-y-3 rounded-xl border p-3">
			{showScopeToggle && (
				<div>
					<span className="text-foreground mb-1.5 block text-xs font-medium">
						Include
					</span>
					<div className="grid grid-cols-2 gap-2">
						<button
							type="button"
							aria-pressed={scope === 'all'}
							onClick={() => onScopeChange('all')}
							className={`min-h-10 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors ${
								scope === 'all'
									? 'bg-accent-soft text-accent-text border-accent/40 border'
									: 'bg-elevated text-secondary border-border hover:text-foreground border'
							}`}
						>
							All images ({totalCount})
						</button>
						<button
							type="button"
							aria-pressed={scope === 'pdf-only'}
							onClick={() => onScopeChange('pdf-only')}
							className={`min-h-10 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors ${
								scope === 'pdf-only'
									? 'bg-accent-soft text-accent-text border-accent/40 border'
									: 'bg-elevated text-secondary border-border hover:text-foreground border'
							}`}
						>
							PDF-only ({pdfTargetedCount})
						</button>
					</div>
				</div>
			)}

			<div>
				<div className="mb-1.5 flex items-center justify-between">
					<span className="text-foreground text-xs font-medium">Page Size</span>
					{(config.pdfPageSize === 'a3' || config.pdfPageSize === 'legal') && (
						<span className="text-accent-text font-mono text-[11px] uppercase">
							Current: {config.pdfPageSize}
						</span>
					)}
				</div>
				<div className="grid grid-cols-3 gap-2">
					{QUICK_PAGE_SIZES.map(({ value, label }) => {
						const isActive = config.pdfPageSize === value;
						return (
							<button
								key={value}
								type="button"
								aria-pressed={isActive}
								onClick={() => onUpdateConfig({ pdfPageSize: value })}
								className={`min-h-11 rounded-lg px-2 py-2 text-xs font-medium transition-colors ${
									isActive
										? 'bg-accent-soft text-accent-text border-accent/40 border'
										: 'bg-elevated text-secondary border-border hover:text-foreground border'
								}`}
							>
								{label}
							</button>
						);
					})}
				</div>
			</div>

			<div>
				<div className="mb-1.5 flex items-center justify-between">
					<span className="text-foreground text-xs font-medium">Quality</span>
					<span className="text-muted font-mono text-[11px] tabular-nums">
						{config.pdfDpi} DPI · {Math.round(config.quality * 100)}%
					</span>
				</div>
				<div className="grid grid-cols-2 gap-2">
					<button
						type="button"
						aria-pressed={isSmallPreset}
						onClick={() => onUpdateConfig({ pdfDpi: 150, quality: 0.72 })}
						className={`min-h-11 rounded-lg px-2.5 py-2 text-left transition-colors ${
							isSmallPreset
								? 'bg-accent-soft text-accent-text border-accent/40 border'
								: 'bg-elevated text-secondary border-border hover:text-foreground border'
						}`}
					>
						<span className="block text-xs leading-tight font-semibold">
							Small (150 DPI)
						</span>
						<span className="mt-0.5 block text-[10px] leading-none opacity-80">
							Best for messaging
						</span>
					</button>
					<button
						type="button"
						aria-pressed={!isSmallPreset}
						onClick={() => onUpdateConfig({ pdfDpi: 300, quality: 0.92 })}
						className={`min-h-11 rounded-lg px-2.5 py-2 text-left transition-colors ${
							!isSmallPreset
								? 'bg-accent-soft text-accent-text border-accent/40 border'
								: 'bg-elevated text-secondary border-border hover:text-foreground border'
						}`}
					>
						<span className="block text-xs leading-tight font-semibold">
							Print (300 DPI)
						</span>
						<span className="mt-0.5 block text-[10px] leading-none opacity-80">
							Crisp &amp; sharp
						</span>
					</button>
				</div>
			</div>

			{config.pdfPageSize !== 'fit' && (
				<div>
					<span className="text-foreground mb-1.5 block text-xs font-medium">
						Orientation
					</span>
					<div className="grid grid-cols-3 gap-2">
						{QUICK_ORIENTATIONS.map(({ value, label }) => {
							const isActive = config.pdfOrientation === value;
							return (
								<button
									key={value}
									type="button"
									aria-pressed={isActive}
									onClick={() => onUpdateConfig({ pdfOrientation: value })}
									className={`min-h-11 rounded-lg px-2 py-2 text-xs font-medium transition-colors ${
										isActive
											? 'bg-accent-soft text-accent-text border-accent/40 border'
											: 'bg-elevated text-secondary border-border hover:text-foreground border'
									}`}
								>
									{label}
								</button>
							);
						})}
					</div>
				</div>
			)}
		</div>
	);
});
