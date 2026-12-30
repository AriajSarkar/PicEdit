'use client';

import { memo, useRef, useEffect, useCallback } from 'react';
import { type EditorState, type BackgroundType, type OutputFormat } from '@/types';
import { formatBytes } from '@/lib/imageUtils';
// bg-remover-specific imports come from @/features/bg-remover/lib/

interface EditorToolbarProps {
	state: EditorState;
	updateState: (updates: Partial<EditorState>) => void;
	setScale: (scale: number) => void;
	currentScale: number;
	estimatedSize: number;
	onDownload: () => void;
	isProcessing: boolean;
}

// Constants moved OUTSIDE component body — zero allocation per render
const bgOptions: { type: BackgroundType; label: string }[] = [
	{ type: 'transparent', label: 'None' },
	{ type: 'solid', label: 'Color' },
	{ type: 'blur', label: 'Blur' },
];

const formatOptions: { format: OutputFormat; label: string }[] = [
	{ format: 'image/png', label: 'PNG' },
	{ format: 'image/jpeg', label: 'JPG' },
	{ format: 'image/webp', label: 'WebP' },
];

const SCALE_PRESETS = [0.25, 0.5, 0.75, 1] as const;

export const EditorToolbar = memo(function EditorToolbar({
	state,
	updateState,
	setScale,
	currentScale,
	estimatedSize,
	onDownload,
	isProcessing,
}: EditorToolbarProps) {
	// RAF-throttled range handler for blur & scale & quality sliders
	const rafRef = useRef(0);
	const handleBlurChange = useCallback(
		(e: React.ChangeEvent<HTMLInputElement>) => {
			cancelAnimationFrame(rafRef.current);
			const v = Number(e.target.value);
			rafRef.current = requestAnimationFrame(() => updateState({ backgroundBlur: v }));
		},
		[updateState],
	);
	const handleScaleChange = useCallback(
		(e: React.ChangeEvent<HTMLInputElement>) => {
			cancelAnimationFrame(rafRef.current);
			const v = Number(e.target.value) / 100;
			rafRef.current = requestAnimationFrame(() => setScale(v));
		},
		[setScale],
	);
	const handleQualityChange = useCallback(
		(e: React.ChangeEvent<HTMLInputElement>) => {
			cancelAnimationFrame(rafRef.current);
			const v = Number(e.target.value) / 100;
			rafRef.current = requestAnimationFrame(() => updateState({ outputQuality: v }));
		},
		[updateState],
	);
	useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

	return (
		<div className="bg-surface border-border space-y-4 rounded-2xl border p-4">
			{/* Background */}
			<div>
				<label className="mb-2 block text-xs text-white/40">Background</label>
				<div className="flex items-center gap-2">
					<div className="flex rounded-lg bg-white/5 p-0.5">
						{bgOptions.map((opt) => (
							<button
								key={opt.type}
								onClick={() => updateState({ backgroundType: opt.type })}
								className={`rounded-md px-3 py-2.5 text-xs font-medium transition-all sm:py-1.5 ${
									state.backgroundType === opt.type
										? 'bg-white/10 text-white'
										: 'text-white/40 hover:text-white/70'
								}`}
							>
								{opt.label}
							</button>
						))}
					</div>

					{state.backgroundType === 'solid' && (
						<input
							type="color"
							value={state.backgroundColor}
							onChange={(e) => updateState({ backgroundColor: e.target.value })}
							className="h-10 w-10 cursor-pointer rounded-lg border-0 bg-transparent sm:h-8 sm:w-8"
						/>
					)}

					{state.backgroundType === 'blur' && (
						<div className="flex items-center gap-2">
							<input
								type="range"
								min="0"
								max="50"
								value={state.backgroundBlur}
								onChange={handleBlurChange}
								className="w-full sm:w-20"
							/>
							<span className="text-xs text-white/40">{state.backgroundBlur}px</span>
						</div>
					)}
				</div>
			</div>

			{/* Transform */}
			<div>
				<label className="mb-2 block text-xs text-white/40">Transform</label>
				<div className="flex items-center gap-2">
					<div className="flex rounded-lg bg-white/5 p-0.5">
						<button
							aria-label="Rotate left"
							onClick={() =>
								updateState({ rotation: (state.rotation - 90 + 360) % 360 })
							}
							className="flex min-h-11 min-w-11 items-center justify-center rounded-md p-3 text-white/40 transition-all hover:bg-white/5 hover:text-white/80 sm:min-h-0 sm:min-w-0 sm:p-2"
							title="Rotate left"
						>
							<svg
								className="h-4 w-4"
								fill="none"
								stroke="currentColor"
								viewBox="0 0 24 24"
							>
								<path
									strokeLinecap="round"
									strokeLinejoin="round"
									strokeWidth={2}
									d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6"
								/>
							</svg>
						</button>
						<button
							aria-label="Rotate right"
							onClick={() => updateState({ rotation: (state.rotation + 90) % 360 })}
							className="flex min-h-11 min-w-11 items-center justify-center rounded-md p-3 text-white/40 transition-all hover:bg-white/5 hover:text-white/80 sm:min-h-0 sm:min-w-0 sm:p-2"
							title="Rotate right"
						>
							<svg
								className="h-4 w-4 scale-x-[-1]"
								fill="none"
								stroke="currentColor"
								viewBox="0 0 24 24"
							>
								<path
									strokeLinecap="round"
									strokeLinejoin="round"
									strokeWidth={2}
									d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6"
								/>
							</svg>
						</button>
						<button
							aria-label="Flip horizontal"
							onClick={() => updateState({ flipH: !state.flipH })}
							className={`flex min-h-11 min-w-11 items-center justify-center rounded-md p-3 transition-all sm:min-h-0 sm:min-w-0 sm:p-2 ${
								state.flipH
									? 'bg-white/10 text-white'
									: 'text-white/40 hover:bg-white/5 hover:text-white/80'
							}`}
							title="Flip horizontal"
						>
							<svg
								className="h-4 w-4"
								fill="none"
								stroke="currentColor"
								viewBox="0 0 24 24"
							>
								<path
									strokeLinecap="round"
									strokeLinejoin="round"
									strokeWidth={2}
									d="M8 7h12M8 7l4-4m-4 4l4 4M8 17h12M8 17l4 4m-4-4l4-4"
								/>
							</svg>
						</button>
						<button
							aria-label="Flip vertical"
							onClick={() => updateState({ flipV: !state.flipV })}
							className={`flex min-h-11 min-w-11 items-center justify-center rounded-md p-3 transition-all sm:min-h-0 sm:min-w-0 sm:p-2 ${
								state.flipV
									? 'bg-white/10 text-white'
									: 'text-white/40 hover:bg-white/5 hover:text-white/80'
							}`}
							title="Flip vertical"
						>
							<svg
								className="h-4 w-4 rotate-90"
								fill="none"
								stroke="currentColor"
								viewBox="0 0 24 24"
							>
								<path
									strokeLinecap="round"
									strokeLinejoin="round"
									strokeWidth={2}
									d="M8 7h12M8 7l4-4m-4 4l4 4M8 17h12M8 17l4 4m-4-4l4-4"
								/>
							</svg>
						</button>
					</div>

					{state.rotation !== 0 && (
						<span className="text-xs text-white/40">{state.rotation}°</span>
					)}
				</div>
			</div>

			{/* Scale */}
			<div>
				<div className="mb-2 flex items-center justify-between">
					<label className="text-xs text-white/40">Scale</label>
					<span className="text-xs text-white/60">{Math.round(currentScale * 100)}%</span>
				</div>
				<div className="mb-2 grid grid-cols-4 gap-1.5">
					{SCALE_PRESETS.map((s) => (
						<button
							key={s}
							onClick={() => setScale(s)}
							className={`min-h-11 rounded-md py-2.5 text-xs font-medium transition-all sm:min-h-0 sm:py-1.5 ${
								Math.abs(currentScale - s) < 0.01
									? 'bg-white/10 text-white'
									: 'bg-white/5 text-white/40 hover:text-white/70'
							}`}
						>
							{s * 100}%
						</button>
					))}
				</div>
				<input
					type="range"
					min="10"
					max="200"
					value={Math.round(currentScale * 100)}
					onChange={handleScaleChange}
					className="w-full"
				/>
			</div>

			{/* Export */}
			<div className="border-t border-white/5 pt-4">
				<div className="mb-3 flex items-center gap-2">
					{formatOptions.map((opt) => (
						<button
							key={opt.format}
							onClick={() => updateState({ outputFormat: opt.format })}
							className={`flex-1 rounded-lg py-3 text-xs font-medium transition-all sm:py-2 ${
								state.outputFormat === opt.format
									? 'bg-white/10 text-white ring-1 ring-white/20'
									: 'bg-white/5 text-white/40 hover:text-white/70'
							}`}
						>
							{opt.label}
						</button>
					))}
				</div>

				{state.outputFormat !== 'image/png' && (
					<div className="mb-3">
						<div className="mb-1 flex justify-between text-xs">
							<span className="text-white/40">Quality</span>
							<span className="text-white/60">
								{Math.round(state.outputQuality * 100)}%
							</span>
						</div>
						<input
							type="range"
							min="10"
							max="100"
							value={Math.round(state.outputQuality * 100)}
							onChange={handleQualityChange}
							className="w-full"
						/>
					</div>
				)}

				<div className="mb-3 flex items-center justify-between text-xs text-white/40">
					<span>Estimated size</span>
					<span className="font-medium text-white/60">{formatBytes(estimatedSize)}</span>
				</div>

				<button
					onClick={onDownload}
					disabled={isProcessing}
					className="btn-primary w-full rounded-xl py-3 text-sm disabled:opacity-50"
				>
					Download {formatOptions.find((f) => f.format === state.outputFormat)?.label}
				</button>
			</div>
		</div>
	);
});
