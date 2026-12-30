'use client';

import { memo, useId } from 'react';
import type { CompressorConfig, PngEffort } from '@/features/img-compressor/types';
import { ToggleSwitch } from '@/components/ToggleSwitch';
import { SegmentedButtons, type SegmentedOption } from '@/components/SegmentedButtons';

interface PngOptionsSectionProps {
	config: CompressorConfig;
	onUpdate: (patch: Partial<CompressorConfig>) => void;
	onRangeChange: (
		key: keyof CompressorConfig,
		divisor?: number,
	) => (e: React.ChangeEvent<HTMLInputElement>) => void;
	disabled?: boolean | undefined;
}

const MAX_COLOR_PRESETS = [
	{ value: 0, label: 'Off' },
	{ value: 256, label: '256' },
	{ value: 128, label: '128' },
	{ value: 64, label: '64' },
	{ value: 32, label: '32' },
] as const;

const EFFORT_OPTIONS: SegmentedOption<'0' | '1' | '2'>[] = [
	{ value: '0', label: 'Fast' },
	{ value: '1', label: 'Balanced' },
	{ value: '2', label: 'Max' },
];

export const PngOptionsSection = memo(function PngOptionsSection({
	config,
	onUpdate,
	onRangeChange,
	disabled,
}: PngOptionsSectionProps) {
	const ditherId = useId();
	const denoiseStrengthId = useId();

	return (
		<div className="space-y-4">
			{/* Palette max colors presets */}
			<div>
				<div className="mb-2 flex items-center justify-between">
					<span className="text-foreground text-sm font-medium">Max Colors</span>
					<span className="text-muted font-mono text-xs">
						{config.maxColors > 0 ? `${config.maxColors} palette` : 'Lossless'}
					</span>
				</div>
				<div className="grid grid-cols-5 gap-1.5" role="group" aria-label="Max PNG colors">
					{MAX_COLOR_PRESETS.map((preset) => {
						const active = config.maxColors === preset.value;
						return (
							<button
								key={preset.value}
								type="button"
								onClick={() => onUpdate({ maxColors: preset.value })}
								disabled={disabled}
								aria-pressed={active}
								className={`min-h-10 rounded-lg border px-1.5 py-2 font-mono text-xs font-medium transition-colors disabled:opacity-50 sm:min-h-9 ${
									active
										? 'bg-accent border-accent text-white'
										: 'bg-elevated border-border text-muted hover:text-foreground'
								}`}
							>
								{preset.label}
							</button>
						);
					})}
				</div>
			</div>

			{/* Dither slider (only relevant when palette quantization is enabled) */}
			{config.maxColors > 0 && (
				<div>
					<div className="mb-2 flex items-center justify-between">
						<label htmlFor={ditherId} className="text-foreground text-sm font-medium">
							Dither Strength
						</label>
						<span className="text-accent-text font-mono text-sm">
							{Math.round(config.ditherStrength * 100)}%
						</span>
					</div>
					<input
						id={ditherId}
						type="range"
						min={0}
						max={100}
						value={Math.round(config.ditherStrength * 100)}
						onChange={onRangeChange('ditherStrength', 100)}
						disabled={disabled}
						className="accent-accent w-full"
					/>
					<div className="text-muted mt-1 flex justify-between text-xs">
						<span>Crisp flats</span>
						<span>Smooth gradients</span>
					</div>
				</div>
			)}

			{/* Compression effort */}
			<div>
				<span className="text-foreground mb-2 block text-sm font-medium">PNG Effort</span>
				<SegmentedButtons
					options={EFFORT_OPTIONS}
					value={String(config.pngEffort) as '0' | '1' | '2'}
					onChange={(val) => onUpdate({ pngEffort: Number(val) as PngEffort })}
					disabled={disabled}
				/>
				<p className="text-muted mt-1.5 text-[11px]">
					Native Rust PLTE/tRNS encoder with 1–8 bit reduction and trial-deflate.
				</p>
			</div>

			{/* Zero hidden alpha RGB */}
			<ToggleSwitch
				checked={config.alphaZero}
				onChange={(v) => onUpdate({ alphaZero: v })}
				label="Zero hidden alpha RGB"
				description="Clears invisible pixels (safe for display)"
				disabled={disabled}
			/>

			{/* Opt-in PNG denoise (OFF by default) */}
			<ToggleSwitch
				checked={config.denoisePng}
				onChange={(v) => onUpdate({ denoisePng: v })}
				label="Pre-denoise PNG"
				description="Off by default to keep text & UI sharp"
				disabled={disabled}
			/>

			{config.denoisePng && (
				<div>
					<div className="mb-2 flex items-center justify-between">
						<label
							htmlFor={denoiseStrengthId}
							className="text-foreground text-sm font-medium"
						>
							Denoise Strength
						</label>
						<span className="text-accent-text font-mono text-sm">
							{Math.round(config.optimizeStrength * 100)}%
						</span>
					</div>
					<input
						id={denoiseStrengthId}
						type="range"
						min={0}
						max={100}
						value={Math.round(config.optimizeStrength * 100)}
						onChange={onRangeChange('optimizeStrength', 100)}
						disabled={disabled}
						className="accent-accent w-full"
					/>
				</div>
			)}
		</div>
	);
});
