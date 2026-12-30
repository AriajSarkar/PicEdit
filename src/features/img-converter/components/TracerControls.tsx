'use client';

import { memo, useState } from 'react';
import type {
	TracerConfig,
	TracerPreset,
	ColorMode,
	Hierarchical,
} from '@/features/img-converter/types';
import { TRACER_PRESETS } from '@/features/img-converter/types';

interface TracerControlsProps {
	config: TracerConfig;
	onChange: (config: TracerConfig) => void;
	onReset?: () => void;
	disabled?: boolean;
}

const PRESET_INFO: { key: TracerPreset; label: string; desc: string }[] = [
	{ key: 'photo', label: 'Photo', desc: 'Rich detail, many colors' },
	{ key: 'poster', label: 'Poster', desc: 'Bold shapes, fewer colors' },
	{ key: 'bw', label: 'B&W', desc: 'Black & white silhouette' },
	{ key: 'custom', label: 'Custom', desc: 'Tune all parameters' },
];

interface SliderDef {
	key: keyof TracerConfig;
	label: string;
	min: number;
	max: number;
	step: number;
	unit?: string;
	desc?: string;
}

const SLIDERS: SliderDef[] = [
	{
		key: 'filterSpeckle',
		label: 'Filter Speckle',
		min: 0,
		max: 128,
		step: 1,
		unit: 'px²',
		desc: 'Remove noise areas smaller than this',
	},
	{
		key: 'colorPrecision',
		label: 'Color Precision',
		min: 1,
		max: 8,
		step: 1,
		desc: 'Higher = more colors extracted',
	},
	{
		key: 'layerDifference',
		label: 'Layer Difference',
		min: 0,
		max: 128,
		step: 1,
		desc: 'Minimum color gap between layers',
	},
	{
		key: 'cornerThreshold',
		label: 'Corner Threshold',
		min: 0,
		max: 180,
		step: 1,
		unit: '°',
		desc: 'Angle sharpness for corners',
	},
	{
		key: 'lengthThreshold',
		label: 'Length Threshold',
		min: 0,
		max: 30,
		step: 0.5,
		desc: 'Minimum path segment length',
	},
	{
		key: 'spliceThreshold',
		label: 'Splice Threshold',
		min: 0,
		max: 180,
		step: 1,
		unit: '°',
		desc: 'Angle threshold for splicing paths',
	},
	{
		key: 'maxIterations',
		label: 'Max Iterations',
		min: 1,
		max: 30,
		step: 1,
		desc: 'Optimization passes for smoother paths',
	},
	{
		key: 'pathPrecision',
		label: 'Path Precision',
		min: 0,
		max: 8,
		step: 1,
		desc: 'SVG coordinate decimal places',
	},
];

export const TracerControls = memo(function TracerControls({
	config,
	onChange,
	onReset,
	disabled,
}: TracerControlsProps) {
	const [showAdvanced, setShowAdvanced] = useState(false);

	const update = (patch: Partial<TracerConfig>) => {
		const next = { ...config, ...patch };
		// Auto-switch to custom when parameters differ from current preset
		if (next.preset !== 'custom') {
			const presetVals = TRACER_PRESETS[next.preset as Exclude<TracerPreset, 'custom'>];
			if (presetVals) {
				const isMatch = (Object.keys(patch) as (keyof TracerConfig)[]).every(
					(k) => k === 'preset' || next[k] === presetVals[k],
				);
				if (!isMatch) next.preset = 'custom';
			}
		}
		onChange(next);
	};

	const applyPreset = (key: TracerPreset) => {
		if (key === 'custom') {
			onChange({ ...config, preset: 'custom' });
		} else {
			onChange({ ...TRACER_PRESETS[key] });
		}
	};

	// Show advanced sliders when preset is custom or user toggles
	const showSliders = config.preset === 'custom' || showAdvanced;

	return (
		<div className="space-y-5">
			{/* Preset selector */}
			<div>
				<label className="text-foreground mb-2 block text-sm font-medium">
					Tracing Preset
				</label>
				<div className="grid grid-cols-2 gap-2">
					{PRESET_INFO.map((p) => {
						const isActive = config.preset === p.key;
						return (
							<button
								key={p.key}
								type="button"
								aria-pressed={isActive}
								onClick={() => applyPreset(p.key)}
								disabled={disabled}
								className={`min-h-11 rounded-lg px-2.5 py-2.5 text-left text-sm font-medium transition-all ${
									isActive
										? 'bg-accent shadow-accent/25 text-white shadow-lg'
										: 'bg-elevated text-muted hover:text-foreground border-border border'
								} disabled:opacity-50`}
							>
								<span className="block leading-tight">{p.label}</span>
								<span
									className={`mt-0.5 block text-[10px] leading-snug ${
										isActive ? 'text-white/75' : 'text-muted'
									}`}
								>
									{p.desc}
								</span>
							</button>
						);
					})}
				</div>
			</div>

			{/* Color Mode */}
			<div>
				<label className="text-foreground mb-2 block text-sm font-medium">Color Mode</label>
				<div className="grid grid-cols-2 gap-2">
					{[
						{ key: 'color' as ColorMode, label: 'Color', icon: '🎨' },
						{ key: 'binary' as ColorMode, label: 'B&W', icon: '◑' },
					].map((m) => {
						const isActive = config.colorMode === m.key;
						return (
							<button
								key={m.key}
								type="button"
								aria-pressed={isActive}
								onClick={() => update({ colorMode: m.key })}
								disabled={disabled}
								className={`flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-all ${
									isActive
										? 'bg-accent-soft text-accent-text border-accent/30 border'
										: 'bg-elevated text-muted hover:text-foreground border-border border'
								} disabled:opacity-50`}
							>
								<span aria-hidden="true">{m.icon}</span>
								{m.label}
							</button>
						);
					})}
				</div>
			</div>

			{/* Hierarchical Mode */}
			<div>
				<label className="text-foreground mb-2 block text-sm font-medium">Layer Mode</label>
				<div className="grid grid-cols-2 gap-2">
					{[
						{
							key: 'stacked' as Hierarchical,
							label: 'Stacked',
							desc: 'Bottom-up layers',
						},
						{
							key: 'cutout' as Hierarchical,
							label: 'Cutout',
							desc: 'Overlapping shapes',
						},
					].map((h) => {
						const isActive = config.hierarchical === h.key;
						return (
							<button
								key={h.key}
								type="button"
								aria-pressed={isActive}
								onClick={() => update({ hierarchical: h.key })}
								disabled={disabled}
								className={`min-h-11 rounded-lg px-2.5 py-2 text-left text-sm font-medium transition-all ${
									isActive
										? 'bg-accent-soft text-accent-text border-accent/30 border'
										: 'bg-elevated text-muted hover:text-foreground border-border border'
								} disabled:opacity-50`}
							>
								<span className="block leading-tight">{h.label}</span>
								<span
									className={`mt-0.5 block text-[10px] leading-snug ${
										isActive ? 'text-accent-text/85' : 'text-muted'
									}`}
								>
									{h.desc}
								</span>
							</button>
						);
					})}
				</div>
			</div>

			{/* Advanced toggle */}
			{config.preset !== 'custom' && (
				<button
					type="button"
					aria-expanded={showAdvanced}
					onClick={() => setShowAdvanced((v) => !v)}
					className="text-muted hover:text-accent-text flex min-h-11 w-full items-center gap-2 rounded-lg px-1 text-xs font-medium transition-colors"
				>
					<svg
						className={`h-3.5 w-3.5 transition-transform ${showAdvanced ? 'rotate-90' : ''}`}
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
						strokeWidth={2}
						aria-hidden="true"
						focusable={false}
					>
						<path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
					</svg>
					{showAdvanced ? 'Hide' : 'Show'} advanced parameters
				</button>
			)}

			{/* Parameter sliders */}
			{showSliders && (
				<div className="space-y-4 pt-1">
					{SLIDERS.map((s) => {
						const val = config[s.key] as number;
						const inputId = `tracer-slider-${s.key}`;
						return (
							<div key={s.key}>
								<div className="mb-1 flex items-center justify-between">
									<label
										htmlFor={inputId}
										className="text-foreground text-xs font-medium"
									>
										{s.label}
									</label>
									<span className="text-accent-text font-mono text-xs tabular-nums">
										{val}
										{s.unit || ''}
									</span>
								</div>
								<div className="py-1.5">
									<input
										id={inputId}
										type="range"
										min={s.min}
										max={s.max}
										step={s.step}
										value={val}
										onChange={(e) =>
											update({
												[s.key]: Number(e.target.value),
											} as unknown as Partial<TracerConfig>)
										}
										disabled={disabled}
										className="accent-accent w-full"
									/>
								</div>
								{s.desc && (
									<p className="text-muted mt-0.5 text-[10px]">{s.desc}</p>
								)}
							</div>
						);
					})}
				</div>
			)}

			{/* Info note */}
			<div className="bg-elevated border-border rounded-lg border p-3">
				<p className="text-muted text-[11px] leading-relaxed">
					<span className="text-accent-text font-medium">SVG Tracer</span> — Converts
					raster images (JPEG, PNG, WebP, etc.) into scalable vector graphics using{' '}
					<span className="font-mono text-[10px]">vtracer</span> (Rust WASM). Output SVGs
					are resolution-independent and infinitely scalable.
				</p>
			</div>

			{/* Reset defaults */}
			{onReset && (
				<button
					type="button"
					onClick={onReset}
					disabled={disabled}
					aria-label="Reset tracer settings to defaults"
					className="text-muted hover:text-foreground border-border hover:border-border-light bg-elevated/60 hover:bg-elevated flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors disabled:opacity-50"
				>
					<svg
						className="h-3.5 w-3.5"
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
						strokeWidth={2}
						aria-hidden="true"
						focusable={false}
					>
						<path
							strokeLinecap="round"
							strokeLinejoin="round"
							d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
						/>
					</svg>
					Reset defaults
				</button>
			)}
		</div>
	);
});
