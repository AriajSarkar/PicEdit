'use client';

import { memo, useId, useMemo } from 'react';
import { ToggleSwitch } from '@/components/ToggleSwitch';
import type { CropMode, ResizeFilter, ResizerConfig } from '@/features/img-resizer/types';
import { formatFilenameTemplate } from '@/lib/filenameTemplate';

interface AdvancedSettingsProps {
	config: ResizerConfig;
	disabled: boolean;
	onUpdate: (partial: Partial<ResizerConfig>) => void;
}

const FILTERS: { id: ResizeFilter; label: string; desc: string }[] = [
	{ id: 0, label: 'Lanczos-3', desc: 'Sharp photo' },
	{ id: 1, label: 'Mitchell', desc: 'Text & UI' },
	{ id: 2, label: 'Catmull-Rom', desc: 'Crisp thumbs' },
	{ id: 3, label: 'Bilinear', desc: 'Fastest' },
];

const CROP_MODES: { id: CropMode; label: string }[] = [
	{ id: 'auto', label: 'Auto' },
	{ id: 'center', label: 'Center' },
	{ id: 'pin', label: 'Pin' },
];

const QUICK_TOKENS = [
	'{name}',
	'{preset}',
	'{platform}',
	'{ratio}',
	'{w}',
	'{h}',
	'{idx2}',
	'{date}',
	'{ext}',
] as const;

export const AdvancedSettings = memo(function AdvancedSettings({
	config,
	disabled,
	onUpdate,
}: AdvancedSettingsProps) {
	const maxKbId = useId();
	const minKbId = useId();
	const tplId = useId();

	const previewName = useMemo(
		() =>
			formatFilenameTemplate(config.filenameTemplate, {
				originalName: 'vacation.jpg',
				preset: config.presetId || 'ig-feed-34',
				platform: 'instagram',
				width: config.width,
				height: config.height,
				index: 1,
				total: 5,
				ext: config.outputFormat === 'preserve' ? 'jpg' : config.outputFormat,
			}),
		[
			config.filenameTemplate,
			config.presetId,
			config.width,
			config.height,
			config.outputFormat,
		],
	);

	return (
		<details className="border-border border-t pt-3" open>
			<summary className="text-muted hover:text-foreground cursor-pointer text-[11px] font-medium tracking-wider uppercase select-none">
				Quality, Smart Crop & Export
			</summary>

			<div className="mt-3 space-y-3.5">
				{/* WASM Filter Kernels */}
				<div className="space-y-1.5">
					<span className="text-muted block text-xs">Resampling Kernel</span>
					<div className="grid grid-cols-2 gap-1.5">
						{FILTERS.map((f) => (
							<button
								type="button"
								key={f.id}
								onClick={() => onUpdate({ filter: f.id })}
								disabled={disabled}
								aria-pressed={config.filter === f.id}
								className={`min-h-10 rounded-lg border px-2 py-1 text-left transition-colors ${
									config.filter === f.id
										? 'bg-accent/10 border-accent/30 text-accent-text'
										: 'bg-background border-border text-muted hover:text-foreground'
								} disabled:opacity-50`}
							>
								<div className="text-[11px] font-medium">{f.label}</div>
								<div className="text-[10px] opacity-80">{f.desc}</div>
							</button>
						))}
					</div>
				</div>

				{/* Auto-Sharpen */}
				<ToggleSwitch
					checked={config.autoSharpen}
					onChange={(autoSharpen) => onUpdate({ autoSharpen })}
					disabled={disabled}
					label="Adaptive auto-sharpen"
				/>

				{/* Smart Crop Mode */}
				<div className="space-y-1.5">
					<span className="text-muted block text-xs">Smart Crop Anchor</span>
					<div className="grid grid-cols-3 gap-1.5">
						{CROP_MODES.map((m) => (
							<button
								type="button"
								key={m.id}
								onClick={() => onUpdate({ cropMode: m.id })}
								disabled={disabled}
								aria-pressed={config.cropMode === m.id}
								className={`min-h-9 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
									config.cropMode === m.id
										? 'bg-accent/10 border-accent/30 text-accent-text'
										: 'bg-background border-border text-muted hover:text-foreground'
								} disabled:opacity-50`}
							>
								{m.label}
							</button>
						))}
					</div>
				</div>

				{/* Target KB Limits */}
				<div className="space-y-1.5">
					<span className="text-muted block text-xs">Target File Size (KB, 0 = off)</span>
					<div className="grid grid-cols-2 gap-2">
						<div>
							<label
								htmlFor={minKbId}
								className="text-muted mb-0.5 block text-[10px]"
							>
								Min KB
							</label>
							<input
								id={minKbId}
								type="number"
								min={0}
								max={51200}
								value={config.targetMinKB}
								onChange={(e) =>
									onUpdate({
										targetMinKB: Math.max(0, parseInt(e.target.value, 10) || 0),
									})
								}
								disabled={disabled}
								className="bg-background border-border text-foreground min-h-9 w-full rounded-lg border px-2 font-mono text-xs"
							/>
						</div>
						<div>
							<label
								htmlFor={maxKbId}
								className="text-muted mb-0.5 block text-[10px]"
							>
								Max KB
							</label>
							<input
								id={maxKbId}
								type="number"
								min={0}
								max={51200}
								value={config.targetMaxKB}
								onChange={(e) =>
									onUpdate({
										targetMaxKB: Math.max(0, parseInt(e.target.value, 10) || 0),
									})
								}
								disabled={disabled}
								className="bg-background border-border text-foreground min-h-9 w-full rounded-lg border px-2 font-mono text-xs"
							/>
						</div>
					</div>
				</div>

				{/* Filename Rename Template */}
				<div className="space-y-1.5">
					<label htmlFor={tplId} className="text-muted block text-xs">
						Filename Template
					</label>
					<input
						id={tplId}
						type="text"
						value={config.filenameTemplate}
						onChange={(e) => onUpdate({ filenameTemplate: e.target.value })}
						disabled={disabled}
						className="bg-background border-border text-foreground min-h-9 w-full rounded-lg border px-2 font-mono text-[11px]"
					/>
					<div className="flex flex-wrap gap-1">
						{QUICK_TOKENS.map((tok) => (
							<button
								type="button"
								key={tok}
								onClick={() =>
									onUpdate({
										filenameTemplate: config.filenameTemplate.includes('{ext}')
											? config.filenameTemplate.replace(
													'.{ext}',
													`-${tok}.{ext}`,
												)
											: `${config.filenameTemplate}-${tok}`,
									})
								}
								disabled={disabled}
								className="bg-elevated border-border text-secondary hover:text-accent-text rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors disabled:opacity-50"
							>
								{tok}
							</button>
						))}
					</div>
					<p className="text-muted truncate font-mono text-[10px]" title={previewName}>
						{previewName}
					</p>
				</div>
			</div>
		</details>
	);
});
