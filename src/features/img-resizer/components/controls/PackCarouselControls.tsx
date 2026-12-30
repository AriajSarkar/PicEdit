'use client';

import { memo, useId } from 'react';
import {
	CAROUSEL_PRESET_IDS,
	PLATFORM_PACKS,
	RESIZE_PRESETS,
	type ResizerConfig,
} from '@/features/img-resizer/types';
import { PlatformIcon } from './PlatformIcons';

interface PackControlsProps {
	config: ResizerConfig;
	disabled: boolean;
	onUpdate: (partial: Partial<ResizerConfig>) => void;
}

const CUSTOM_PACK_CANDIDATES = [
	'ig-feed-34',
	'ig-feed-45',
	'ig-story',
	'ig-avatar',
	'tt-vertical',
	'yt-shorts',
	'yt-thumb',
	'yt-banner',
	'tw-post',
	'li-post-45',
	'pin-pin',
	'fb-cover',
];

export const PackControls = memo(function PackControls({
	config,
	disabled,
	onUpdate,
}: PackControlsProps) {
	const toggleCustom = (presetId: string) => {
		const exists = config.packPresetIds.includes(presetId);
		const next = exists
			? config.packPresetIds.filter((id) => id !== presetId)
			: [...config.packPresetIds, presetId];
		if (next.length > 0) onUpdate({ packId: 'custom', packPresetIds: next });
	};

	return (
		<div className="space-y-2.5">
			<span className="text-muted block text-xs">Platform Pack</span>
			<div className="space-y-1.5">
				{PLATFORM_PACKS.map((pack) => {
					const active = config.packId === pack.id;
					const packPlatforms = Array.from(
						new Set(
							pack.presetIds
								.map((id) => RESIZE_PRESETS.find((p) => p.id === id)?.platform)
								.filter((p): p is string => Boolean(p)),
						),
					).slice(0, 4);
					return (
						<button
							type="button"
							key={pack.id}
							onClick={() => onUpdate({ packId: pack.id })}
							disabled={disabled}
							aria-pressed={active}
							className={`min-h-11 w-full rounded-lg border px-3 py-2 text-left transition-colors ${
								active
									? 'bg-accent/10 border-accent/30'
									: 'bg-background border-border hover:border-border-light'
							} disabled:opacity-50`}
						>
							<div className="flex items-center justify-between gap-2">
								<span
									className={`text-xs font-medium ${active ? 'text-accent-text' : 'text-foreground'}`}
								>
									{pack.label}
								</span>
								<span className="flex shrink-0 items-center gap-1.5">
									<span className="flex items-center gap-1">
										{packPlatforms.map((platform) => (
											<PlatformIcon
												key={platform}
												platform={platform}
												className={
													active
														? 'text-accent-text h-3.5 w-3.5 shrink-0'
														: 'text-muted h-3.5 w-3.5 shrink-0'
												}
											/>
										))}
									</span>
									<span className="text-muted font-mono text-[10px]">
										{pack.presetIds.length}
									</span>
								</span>
							</div>
							<p className="text-muted mt-0.5 text-[10px]">{pack.description}</p>
						</button>
					);
				})}
			</div>

			<details className="border-border rounded-lg border px-2.5 py-2">
				<summary className="text-secondary cursor-pointer text-[11px] font-medium">
					Custom subset (
					{config.packId === 'custom' ? config.packPresetIds.length : 'pick'})
				</summary>
				<div className="mt-2 grid grid-cols-2 gap-1">
					{CUSTOM_PACK_CANDIDATES.map((id) => {
						const p = RESIZE_PRESETS.find((x) => x.id === id);
						if (!p) return null;
						const checked = config.packPresetIds.includes(id);
						return (
							<label
								key={id}
								className="text-secondary flex cursor-pointer items-center gap-1.5 rounded px-1 py-1 text-[10px]"
							>
								<input
									type="checkbox"
									checked={checked}
									onChange={() => toggleCustom(id)}
									disabled={disabled}
									className="accent-accent"
								/>
								<span className="truncate">{p.label}</span>
							</label>
						);
					})}
				</div>
			</details>
		</div>
	);
});

export const CarouselControls = memo(function CarouselControls({
	config,
	disabled,
	onUpdate,
}: PackControlsProps) {
	const slidesId = useId();
	const options = CAROUSEL_PRESET_IDS.map((id) => RESIZE_PRESETS.find((p) => p.id === id)).filter(
		(p): p is (typeof RESIZE_PRESETS)[number] => p !== undefined,
	);

	return (
		<div className="space-y-3">
			<div className="space-y-1.5">
				<span className="text-muted block text-xs">Slide Format</span>
				<div className="grid grid-cols-2 gap-1.5">
					{options.map((p) => {
						const active = config.carouselPresetId === p.id;
						return (
							<button
								type="button"
								key={p.id}
								onClick={() => onUpdate({ carouselPresetId: p.id })}
								disabled={disabled}
								aria-pressed={active}
								className={`min-h-11 rounded-lg border px-2.5 py-1.5 text-left transition-colors ${
									active
										? 'bg-accent/10 border-accent/30 text-accent-text'
										: 'bg-background border-border text-muted hover:text-foreground'
								} disabled:opacity-50`}
							>
								<div className="flex items-center gap-1.5 truncate text-[11px] font-medium">
									<PlatformIcon
										platform={p.platform}
										className="h-3.5 w-3.5 shrink-0 opacity-85"
									/>
									<span className="truncate">{p.label}</span>
								</div>
								<div className="text-muted font-mono text-[10px]">
									{p.width}×{p.height}
								</div>
							</button>
						);
					})}
				</div>
			</div>

			<div className="space-y-1.5">
				<div className="flex items-center justify-between">
					<label htmlFor={slidesId} className="text-muted text-xs">
						Horizontal Slides
					</label>
					<span className="text-accent-text font-mono text-xs">
						{config.carouselSlides} slides
					</span>
				</div>
				<input
					id={slidesId}
					type="range"
					min={2}
					max={10}
					step={1}
					value={config.carouselSlides}
					onChange={(e) => onUpdate({ carouselSlides: parseInt(e.target.value, 10) })}
					disabled={disabled}
					className="w-full"
				/>
				<div className="text-muted flex justify-between text-[10px]">
					<span>2</span>
					<span>10</span>
				</div>
			</div>
		</div>
	);
});
