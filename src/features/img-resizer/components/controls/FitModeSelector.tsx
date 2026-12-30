'use client';

import { memo } from 'react';
import type { ResizeFit } from '@/features/img-resizer/types';

interface FitModeSelectorProps {
	fit: ResizeFit;
	fillColor: string;
	disabled: boolean;
	onChange: (patch: { fit?: ResizeFit; fillColor?: string }) => void;
}

const CORE_FITS: { id: ResizeFit; label: string; desc: string }[] = [
	{ id: 'contain', label: 'Contain', desc: 'Fit inside' },
	{ id: 'cover', label: 'Cover', desc: 'Smart crop' },
	{ id: 'stretch', label: 'Stretch', desc: 'Exact size' },
];

const SMART_FILLS: { id: ResizeFit; label: string }[] = [
	{ id: 'contain-blur', label: 'Blur' },
	{ id: 'contain-gradient', label: 'Gradient' },
	{ id: 'contain-mirror', label: 'Mirror' },
	{ id: 'contain-solid', label: 'Solid' },
];

export const FitModeSelector = memo(function FitModeSelector({
	fit,
	fillColor,
	disabled,
	onChange,
}: FitModeSelectorProps) {
	return (
		<div className="space-y-2">
			<span className="text-muted block text-xs">Fit Mode</span>
			<div className="grid grid-cols-3 gap-1.5">
				{CORE_FITS.map((opt) => (
					<button
						type="button"
						key={opt.id}
						onClick={() => onChange({ fit: opt.id })}
						disabled={disabled}
						aria-pressed={fit === opt.id}
						className={`min-h-11 rounded-lg border px-2 py-2 text-xs transition-all ${
							fit === opt.id
								? 'bg-accent/10 border-accent/30 text-accent-text'
								: 'bg-background border-border text-muted hover:text-foreground'
						} disabled:opacity-50`}
					>
						<div className="font-medium">{opt.label}</div>
						<div className="mt-0.5 text-[10px] opacity-80">{opt.desc}</div>
					</button>
				))}
			</div>

			<div className="space-y-1.5">
				<span className="text-muted block text-[11px]">Smart Background Fill</span>
				<div className="grid grid-cols-4 gap-1">
					{SMART_FILLS.map((opt) => (
						<button
							type="button"
							key={opt.id}
							onClick={() => onChange({ fit: opt.id })}
							disabled={disabled}
							aria-pressed={fit === opt.id}
							className={`min-h-9 rounded-lg border px-1.5 py-1 text-[11px] font-medium transition-colors ${
								fit === opt.id
									? 'bg-accent/10 border-accent/30 text-accent-text'
									: 'bg-background border-border text-muted hover:text-foreground'
							} disabled:opacity-50`}
						>
							{opt.label}
						</button>
					))}
				</div>
			</div>

			{fit === 'contain-solid' && (
				<div className="flex items-center justify-between gap-2 pt-0.5">
					<label htmlFor="resizer-fill-color" className="text-muted text-[11px]">
						Fill color
					</label>
					<div className="flex items-center gap-1.5">
						<input
							id="resizer-fill-color"
							type="color"
							value={fillColor}
							onChange={(e) => onChange({ fillColor: e.target.value })}
							disabled={disabled}
							className="border-border h-7 w-9 cursor-pointer rounded border bg-transparent p-0.5"
						/>
						<span className="text-secondary font-mono text-[11px] uppercase">
							{fillColor}
						</span>
					</div>
				</div>
			)}
		</div>
	);
});
