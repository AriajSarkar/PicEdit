'use client';

import { memo, useRef, useEffect, useCallback, useId } from 'react';
import {
	PASSPORT_BG_PRESETS,
	type BackgroundType,
	type EditorState,
	type OutputFormat,
} from '@/features/bg-remover/types';
import { formatBytes } from '@/lib/imageUtils';
import { ShareButton } from '@/components/ShareButton';

interface EditorToolbarProps {
	state: EditorState;
	updateState: (updates: Partial<EditorState>) => void;
	onBackgroundImageSelect: (file: File) => void;
	setScale: (scale: number) => void;
	currentScale: number;
	estimatedSize: number;
	onDownload: () => void;
	onShare: () => void;
	canShare: boolean;
	onReset?: () => void;
	isHydrated?: boolean;
	isProcessing: boolean;
}

// Constants moved OUTSIDE component body — zero allocation per render
const bgOptions: { type: BackgroundType; label: string }[] = [
	{ type: 'transparent', label: 'None' },
	{ type: 'solid', label: 'Color' },
	{ type: 'image', label: 'Image' },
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
	onBackgroundImageSelect,
	setScale,
	currentScale,
	estimatedSize,
	onDownload,
	onShare,
	canShare,
	onReset,
	isHydrated = false,
	isProcessing,
}: EditorToolbarProps) {
	const colorInputId = useId();
	const blurSliderId = useId();
	const scaleSliderId = useId();
	const qualitySliderId = useId();
	const bgFileInputRef = useRef<HTMLInputElement>(null);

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

	const formatLabel = formatOptions.find((f) => f.format === state.outputFormat)?.label ?? 'PNG';

	return (
		<div className="bg-surface border-border space-y-4 rounded-2xl border p-4">
			<div className="flex items-center justify-between gap-2">
				<h2 className="text-foreground text-sm font-medium">Editor</h2>
				{isHydrated && (
					<span className="text-muted inline-flex items-center gap-1 text-[11px]">
						<svg
							className="h-3 w-3 shrink-0"
							fill="none"
							viewBox="0 0 24 24"
							stroke="currentColor"
							strokeWidth={2}
							aria-hidden="true"
						>
							<path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
						</svg>
						Saved locally
					</span>
				)}
			</div>

			{/* Background */}
			<div>
				<span className="text-secondary mb-2 block text-xs font-medium">Background</span>
				<div className="flex flex-wrap items-center gap-2">
					<div className="flex rounded-lg bg-white/5 p-0.5">
						{bgOptions.map((opt) => (
							<button
								type="button"
								key={opt.type}
								onClick={() => updateState({ backgroundType: opt.type })}
								aria-pressed={state.backgroundType === opt.type}
								className={`min-h-11 rounded-md border px-3 py-2 text-xs font-medium transition-all sm:min-h-0 sm:py-1.5 ${
									state.backgroundType === opt.type
										? 'bg-accent/15 text-accent-text border-accent/30'
										: 'text-muted hover:text-foreground border-transparent'
								}`}
							>
								{opt.label}
							</button>
						))}
					</div>

					{state.backgroundType === 'solid' && (
						<div className="flex flex-wrap items-center gap-1.5">
							<input
								id={colorInputId}
								type="color"
								aria-label="Background color"
								value={state.backgroundColor}
								onChange={(e) => updateState({ backgroundColor: e.target.value })}
								className="h-11 w-11 cursor-pointer rounded-lg border-0 bg-transparent sm:h-8 sm:w-8"
							/>
							{PASSPORT_BG_PRESETS.map((preset) => (
								<button
									type="button"
									key={preset.color}
									onClick={() => updateState({ backgroundColor: preset.color })}
									aria-label={`Set background to ${preset.label}`}
									aria-pressed={
										state.backgroundColor.toUpperCase() === preset.color
									}
									title={preset.label}
									className={`h-7 w-7 rounded-md border transition-transform ${
										state.backgroundColor.toUpperCase() === preset.color
											? 'border-accent scale-105 ring-2 ring-white/30'
											: 'border-border-light hover:scale-105'
									}`}
									style={{ backgroundColor: preset.color }}
								/>
							))}
						</div>
					)}

					{state.backgroundType === 'image' && (
						<div className="flex flex-wrap items-center gap-2">
							<input
								ref={bgFileInputRef}
								type="file"
								accept="image/*"
								className="hidden"
								onChange={(e) => {
									const file = e.target.files?.[0];
									if (file) onBackgroundImageSelect(file);
									e.target.value = '';
								}}
							/>
							<button
								type="button"
								onClick={() => bgFileInputRef.current?.click()}
								className="bg-elevated border-border hover:border-border-light text-foreground min-h-10 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors sm:min-h-8"
							>
								{state.backgroundImage ? 'Change image' : 'Upload image'}
							</button>
							{state.backgroundImage && (
								<>
									<img
										src={state.backgroundImage}
										alt="Custom background preview"
										className="border-border h-9 w-9 rounded-md border object-cover"
									/>
									<button
										type="button"
										aria-label="Clear custom background image"
										onClick={() =>
											updateState({
												backgroundImage: null,
												backgroundType: 'transparent',
											})
										}
										className="text-muted hover:text-foreground text-xs underline"
									>
										Remove
									</button>
								</>
							)}
						</div>
					)}

					{state.backgroundType === 'blur' && (
						<div className="flex flex-1 items-center gap-2">
							<input
								id={blurSliderId}
								type="range"
								aria-label="Background blur radius"
								min="0"
								max="50"
								value={state.backgroundBlur}
								onChange={handleBlurChange}
								className="accent-accent w-full sm:w-20"
							/>
							<span className="text-muted shrink-0 font-mono text-xs">
								{state.backgroundBlur}px
							</span>
						</div>
					)}
				</div>
			</div>

			{/* Transform */}
			<div>
				<span className="text-secondary mb-2 block text-xs font-medium">Transform</span>
				<div className="flex items-center gap-2">
					<div className="flex rounded-lg bg-white/5 p-0.5">
						<button
							type="button"
							aria-label="Rotate left"
							onClick={() =>
								updateState({ rotation: (state.rotation - 90 + 360) % 360 })
							}
							className="text-muted hover:text-foreground flex min-h-11 min-w-11 items-center justify-center rounded-md border border-transparent p-3 transition-all hover:bg-white/5 sm:min-h-0 sm:min-w-0 sm:p-2"
							title="Rotate left"
						>
							<svg
								className="h-4 w-4"
								fill="none"
								stroke="currentColor"
								viewBox="0 0 24 24"
								aria-hidden="true"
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
							type="button"
							aria-label="Rotate right"
							onClick={() => updateState({ rotation: (state.rotation + 90) % 360 })}
							className="text-muted hover:text-foreground flex min-h-11 min-w-11 items-center justify-center rounded-md border border-transparent p-3 transition-all hover:bg-white/5 sm:min-h-0 sm:min-w-0 sm:p-2"
							title="Rotate right"
						>
							<svg
								className="h-4 w-4 scale-x-[-1]"
								fill="none"
								stroke="currentColor"
								viewBox="0 0 24 24"
								aria-hidden="true"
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
							type="button"
							aria-label="Flip horizontal"
							aria-pressed={state.flipH}
							onClick={() => updateState({ flipH: !state.flipH })}
							className={`flex min-h-11 min-w-11 items-center justify-center rounded-md border p-3 transition-all sm:min-h-0 sm:min-w-0 sm:p-2 ${
								state.flipH
									? 'bg-accent/15 text-accent-text border-accent/30'
									: 'text-muted hover:text-foreground border-transparent hover:bg-white/5'
							}`}
							title="Flip horizontal"
						>
							<svg
								className="h-4 w-4"
								fill="none"
								stroke="currentColor"
								viewBox="0 0 24 24"
								aria-hidden="true"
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
							type="button"
							aria-label="Flip vertical"
							aria-pressed={state.flipV}
							onClick={() => updateState({ flipV: !state.flipV })}
							className={`flex min-h-11 min-w-11 items-center justify-center rounded-md border p-3 transition-all sm:min-h-0 sm:min-w-0 sm:p-2 ${
								state.flipV
									? 'bg-accent/15 text-accent-text border-accent/30'
									: 'text-muted hover:text-foreground border-transparent hover:bg-white/5'
							}`}
							title="Flip vertical"
						>
							<svg
								className="h-4 w-4 rotate-90"
								fill="none"
								stroke="currentColor"
								viewBox="0 0 24 24"
								aria-hidden="true"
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
						<span className="text-muted font-mono text-xs">{state.rotation}°</span>
					)}
				</div>
			</div>

			{/* Scale */}
			<div>
				<div className="mb-2 flex items-center justify-between">
					<label htmlFor={scaleSliderId} className="text-secondary text-xs font-medium">
						Scale
					</label>
					<span className="text-accent-text font-mono text-xs">
						{Math.round(currentScale * 100)}%
					</span>
				</div>
				<div className="mb-2 grid grid-cols-4 gap-1.5">
					{SCALE_PRESETS.map((s) => (
						<button
							type="button"
							key={s}
							onClick={() => setScale(s)}
							aria-label={`Set scale to ${s * 100}%`}
							aria-pressed={Math.abs(currentScale - s) < 0.01}
							className={`min-h-11 rounded-md border py-2 text-xs font-medium transition-all sm:min-h-0 sm:py-1.5 ${
								Math.abs(currentScale - s) < 0.01
									? 'bg-accent/15 text-accent-text border-accent/30'
									: 'text-muted hover:text-foreground border-transparent bg-white/5'
							}`}
						>
							{s * 100}%
						</button>
					))}
				</div>
				<input
					id={scaleSliderId}
					type="range"
					min="10"
					max="200"
					value={Math.round(currentScale * 100)}
					onChange={handleScaleChange}
					className="accent-accent w-full"
				/>
			</div>

			{/* Export */}
			<div className="border-t border-white/5 pt-4">
				<span className="text-secondary mb-2 block text-xs font-medium">Export Format</span>
				<div className="mb-3 flex items-center gap-2">
					{formatOptions.map((opt) => (
						<button
							type="button"
							key={opt.format}
							onClick={() => updateState({ outputFormat: opt.format })}
							aria-label={`Export as ${opt.label}`}
							aria-pressed={state.outputFormat === opt.format}
							className={`min-h-11 flex-1 rounded-lg border py-2.5 text-xs font-medium transition-all sm:min-h-0 sm:py-2 ${
								state.outputFormat === opt.format
									? 'bg-accent/15 text-accent-text border-accent/30'
									: 'text-muted hover:text-foreground border-transparent bg-white/5'
							}`}
						>
							{opt.label}
						</button>
					))}
				</div>

				{state.outputFormat !== 'image/png' && (
					<div className="mb-3">
						<div className="mb-1 flex justify-between text-xs">
							<label htmlFor={qualitySliderId} className="text-secondary">
								Quality
							</label>
							<span className="text-accent-text font-mono">
								{Math.round(state.outputQuality * 100)}%
							</span>
						</div>
						<input
							id={qualitySliderId}
							type="range"
							min="10"
							max="100"
							value={Math.round(state.outputQuality * 100)}
							onChange={handleQualityChange}
							className="accent-accent w-full"
						/>
					</div>
				)}

				<div className="text-muted mb-3 flex items-center justify-between text-xs">
					<span>Estimated size</span>
					<span className="text-secondary font-mono font-medium">
						{formatBytes(estimatedSize)}
					</span>
				</div>

				<div className="flex flex-col gap-2 sm:flex-row">
					<button
						type="button"
						onClick={onDownload}
						disabled={isProcessing}
						className={`${canShare ? 'btn-secondary' : 'btn-primary'} min-h-11 flex-1 rounded-xl px-4 py-2.5 text-sm disabled:opacity-50`}
					>
						Download {formatLabel}
					</button>
					<ShareButton
						onClick={onShare}
						label="Share"
						disabled={isProcessing}
						variant={canShare ? 'primary' : 'secondary'}
						size="md"
					/>
				</div>

				{onReset && (
					<button
						type="button"
						onClick={onReset}
						disabled={isProcessing}
						aria-label="Reset editor settings to defaults"
						className="text-muted hover:text-foreground hover:border-border mt-3 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg border border-transparent px-3 py-1.5 text-xs transition-colors hover:bg-white/5 disabled:opacity-50 sm:min-h-9"
					>
						<svg
							className="h-3.5 w-3.5"
							fill="none"
							viewBox="0 0 24 24"
							stroke="currentColor"
							strokeWidth={2}
							aria-hidden="true"
						>
							<path
								strokeLinecap="round"
								strokeLinejoin="round"
								d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99"
							/>
						</svg>
						Reset defaults
					</button>
				)}
			</div>
		</div>
	);
});
