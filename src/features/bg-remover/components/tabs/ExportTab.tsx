'use client';

import { type EditorState, type OutputFormat } from '@/types';
import { formatBytes } from '@/lib/imageUtils';

interface ExportTabProps {
	state: EditorState;
	updateState: (updates: Partial<EditorState>) => void;
	estimatedSize: number;
	originalSize: number;
}

const FORMAT_OPTIONS: { format: OutputFormat; label: string; ext: string }[] = [
	{ format: 'image/png', label: 'PNG', ext: 'Lossless, transparency' },
	{ format: 'image/jpeg', label: 'JPG', ext: 'Smaller, no transparency' },
	{ format: 'image/webp', label: 'WebP', ext: 'Best compression' },
];

const SCALE_PRESETS = [
	{ value: 1.0, label: '100%' },
	{ value: 0.75, label: '75%' },
	{ value: 0.5, label: '50%' },
	{ value: 0.25, label: '25%' },
];

export function ExportTab({ state, updateState, estimatedSize, originalSize }: ExportTabProps) {
	const showQuality = state.outputFormat !== 'image/png';
	const compressionPercent =
		originalSize > 0 ? Math.round((1 - estimatedSize / originalSize) * 100) : 0;

	// Calculate output dimensions
	const outputWidth = state.compressionEnabled
		? Math.round((state.width || state.originalWidth) * state.compressionScale)
		: state.width || state.originalWidth;
	const outputHeight = state.compressionEnabled
		? Math.round((state.height || state.originalHeight) * state.compressionScale)
		: state.height || state.originalHeight;

	return (
		<div className="space-y-5">
			{/* Format selector */}
			<div className="space-y-2">
				<label className="text-muted text-sm">Format</label>
				<div className="flex flex-wrap gap-2">
					{FORMAT_OPTIONS.map((option) => (
						<button
							key={option.format}
							onClick={() => updateState({ outputFormat: option.format })}
							className={`flex flex-col rounded-lg px-4 py-2 text-sm transition-all duration-150 ${
								state.outputFormat === option.format
									? 'bg-accent text-white'
									: 'bg-surface text-muted hover:text-foreground hover:bg-surface-hover'
							}`}
						>
							<span className="font-medium">{option.label}</span>
							<span className="text-xs opacity-70">{option.ext}</span>
						</button>
					))}
				</div>
			</div>

			{/* Quality slider */}
			{showQuality && (
				<div className="space-y-2">
					<div className="flex items-center justify-between">
						<label className="text-muted text-sm">Quality</label>
						<span className="text-sm font-medium">
							{Math.round(state.outputQuality * 100)}%
						</span>
					</div>
					<input
						type="range"
						min="10"
						max="100"
						value={Math.round(state.outputQuality * 100)}
						onChange={(e) =>
							updateState({ outputQuality: Number(e.target.value) / 100 })
						}
						className="w-full"
					/>
					<div className="text-muted flex justify-between text-xs">
						<span>Smaller file</span>
						<span>Better quality</span>
					</div>
				</div>
			)}

			{/* Compression toggle */}
			<div className="bg-surface space-y-4 rounded-lg p-4">
				<div className="flex items-center justify-between">
					<div>
						<p className="text-sm font-medium">Scale Down</p>
						<p className="text-muted text-xs">
							Reduce image dimensions for smaller file
						</p>
					</div>
					<button
						type="button"
						role="switch"
						aria-checked={state.compressionEnabled}
						aria-label="Toggle compression"
						onClick={() =>
							updateState({ compressionEnabled: !state.compressionEnabled })
						}
						className={`relative h-6 w-12 rounded-full transition-colors duration-200 ${
							state.compressionEnabled ? 'bg-accent' : 'bg-border'
						}`}
					>
						<div
							className={`absolute top-1 h-4 w-4 rounded-full bg-white transition-transform duration-200 ${
								state.compressionEnabled ? 'translate-x-7' : 'translate-x-1'
							}`}
						/>
					</button>
				</div>

				{state.compressionEnabled && (
					<div className="border-border space-y-3 border-t pt-2">
						{/* Scale presets */}
						<div className="flex gap-2">
							{SCALE_PRESETS.map((preset) => (
								<button
									key={preset.value}
									onClick={() => updateState({ compressionScale: preset.value })}
									className={`flex-1 rounded py-1.5 text-sm transition-all duration-150 ${
										Math.abs(state.compressionScale - preset.value) < 0.01
											? 'bg-accent text-white'
											: 'bg-background text-muted hover:text-foreground'
									}`}
								>
									{preset.label}
								</button>
							))}
						</div>

						{/* Scale slider */}
						<div className="space-y-2">
							<div className="flex items-center justify-between">
								<span className="text-muted text-sm">Scale</span>
								<span className="text-sm font-medium">
									{Math.round(state.compressionScale * 100)}%
								</span>
							</div>
							<input
								type="range"
								min="10"
								max="100"
								value={Math.round(state.compressionScale * 100)}
								onChange={(e) =>
									updateState({ compressionScale: Number(e.target.value) / 100 })
								}
								className="w-full"
							/>
						</div>
					</div>
				)}
			</div>

			{/* Output info */}
			<div className="grid grid-cols-2 gap-3">
				<div className="bg-surface rounded-lg p-3">
					<p className="text-muted mb-1 text-xs">Output Size</p>
					<p className="text-lg font-semibold">
						{outputWidth} × {outputHeight}
					</p>
					<p className="text-muted text-xs">pixels</p>
				</div>

				<div className="bg-surface rounded-lg p-3">
					<p className="text-muted mb-1 text-xs">Est. File Size</p>
					<p className="text-lg font-semibold">{formatBytes(estimatedSize)}</p>
					{compressionPercent > 0 && (
						<p className="text-xs text-green-400">
							-{compressionPercent}% from original
						</p>
					)}
				</div>
			</div>

			{/* Original file info */}
			{originalSize > 0 && (
				<div className="text-muted flex items-center gap-2 text-xs">
					<svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path
							strokeLinecap="round"
							strokeLinejoin="round"
							strokeWidth={2}
							d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
						/>
					</svg>
					Original: {formatBytes(originalSize)} • {state.originalWidth} ×{' '}
					{state.originalHeight}px
				</div>
			)}
		</div>
	);
}
