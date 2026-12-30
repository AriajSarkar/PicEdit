'use client';

import { memo, useId, useState } from 'react';
import type { ResizerConfig } from '@/features/img-resizer/types';

const MIN_DIMENSION = 1;
const MAX_DIMENSION = 16384;

function clampDimension(value: number): number {
	return Math.max(MIN_DIMENSION, Math.min(MAX_DIMENSION, Math.round(value)));
}

interface DimensionsFieldsProps {
	config: ResizerConfig;
	disabled: boolean;
	sourceWidth: number;
	sourceHeight: number;
	onUpdate: (partial: Partial<ResizerConfig>) => void;
}

export const DimensionsFields = memo(function DimensionsFields({
	config,
	disabled,
	sourceWidth,
	sourceHeight,
	onUpdate,
}: DimensionsFieldsProps) {
	const widthInputId = useId();
	const heightInputId = useId();
	const [draftWidth, setDraftWidth] = useState<string | null>(null);
	const [draftHeight, setDraftHeight] = useState<string | null>(null);

	const commitWidth = (raw: number) => {
		const w = clampDimension(raw);
		if (config.lockAspectRatio && sourceWidth > 0 && sourceHeight > 0) {
			onUpdate({ width: w, height: clampDimension(w * (sourceHeight / sourceWidth)) });
		} else {
			onUpdate({ width: w });
		}
	};

	const commitHeight = (raw: number) => {
		const h = clampDimension(raw);
		if (config.lockAspectRatio && sourceWidth > 0 && sourceHeight > 0) {
			onUpdate({ height: h, width: clampDimension(h * (sourceWidth / sourceHeight)) });
		} else {
			onUpdate({ height: h });
		}
	};

	const handleSwap = () => {
		setDraftWidth(null);
		setDraftHeight(null);
		onUpdate({ width: config.height, height: config.width });
	};

	return (
		<div className="space-y-3">
			<div className="flex items-end gap-2">
				<div className="min-w-0 flex-1 space-y-1">
					<label htmlFor={widthInputId} className="text-muted block text-xs">
						Width (px)
					</label>
					<input
						id={widthInputId}
						type="text"
						inputMode="numeric"
						pattern="[0-9]*"
						value={draftWidth ?? String(config.width)}
						onFocus={() => setDraftWidth(String(config.width))}
						onChange={(e) => {
							const cleaned = e.target.value.replace(/\D/g, '');
							setDraftWidth(cleaned);
							const n = parseInt(cleaned, 10);
							if (cleaned && Number.isFinite(n) && n >= MIN_DIMENSION) commitWidth(n);
						}}
						onBlur={() => {
							if (draftWidth) {
								const n = parseInt(draftWidth, 10);
								if (Number.isFinite(n)) commitWidth(n);
							}
							setDraftWidth(null);
						}}
						onKeyDown={(e) => {
							if (e.key === 'Enter') e.currentTarget.blur();
						}}
						disabled={disabled}
						className="bg-background border-border text-foreground focus:border-accent min-h-11 w-full rounded-lg border px-2.5 py-2 font-mono text-sm focus:outline-none disabled:opacity-50"
					/>
				</div>

				<button
					type="button"
					onClick={() => onUpdate({ lockAspectRatio: !config.lockAspectRatio })}
					disabled={disabled}
					aria-label={
						config.lockAspectRatio ? 'Unlock aspect ratio' : 'Lock aspect ratio'
					}
					aria-pressed={config.lockAspectRatio}
					className={`flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg border transition-colors ${
						config.lockAspectRatio
							? 'bg-accent/10 border-accent/30 text-accent-text'
							: 'bg-background border-border text-muted'
					} disabled:opacity-50`}
				>
					<svg
						className="h-4 w-4"
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
						strokeWidth={2}
						aria-hidden="true"
					>
						{config.lockAspectRatio ? (
							<path
								strokeLinecap="round"
								strokeLinejoin="round"
								d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z"
							/>
						) : (
							<path
								strokeLinecap="round"
								strokeLinejoin="round"
								d="M13.5 10.5V6.75a4.5 4.5 0 119 0v3.75M3.75 21.75h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H3.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z"
							/>
						)}
					</svg>
				</button>

				<div className="min-w-0 flex-1 space-y-1">
					<label htmlFor={heightInputId} className="text-muted block text-xs">
						Height (px)
					</label>
					<input
						id={heightInputId}
						type="text"
						inputMode="numeric"
						pattern="[0-9]*"
						value={draftHeight ?? String(config.height)}
						onFocus={() => setDraftHeight(String(config.height))}
						onChange={(e) => {
							const cleaned = e.target.value.replace(/\D/g, '');
							setDraftHeight(cleaned);
							const n = parseInt(cleaned, 10);
							if (cleaned && Number.isFinite(n) && n >= MIN_DIMENSION)
								commitHeight(n);
						}}
						onBlur={() => {
							if (draftHeight) {
								const n = parseInt(draftHeight, 10);
								if (Number.isFinite(n)) commitHeight(n);
							}
							setDraftHeight(null);
						}}
						onKeyDown={(e) => {
							if (e.key === 'Enter') e.currentTarget.blur();
						}}
						disabled={disabled}
						className="bg-background border-border text-foreground focus:border-accent min-h-11 w-full rounded-lg border px-2.5 py-2 font-mono text-sm focus:outline-none disabled:opacity-50"
					/>
				</div>
			</div>

			<button
				type="button"
				onClick={handleSwap}
				disabled={disabled}
				className="bg-background border-border text-muted hover:text-foreground hover:border-accent/30 flex min-h-9 w-full items-center justify-center gap-2 rounded-lg border px-3 py-1.5 text-xs transition-colors disabled:opacity-50"
			>
				<span className="text-accent-text">Swap W ↔ H</span>
				<span className="font-mono text-[11px]">
					{config.height}×{config.width}
				</span>
			</button>
		</div>
	);
});
