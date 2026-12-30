'use client';

import { memo, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
	RESIZE_PRESETS,
	type ResizerConfig,
	type ResizePreset,
} from '@/features/img-resizer/types';
import { PlatformIcon, categoryToPlatform } from './PlatformIcons';

interface PresetPickerPanelProps {
	config: ResizerConfig;
	disabled: boolean;
	onSelectPreset: (preset: ResizePreset) => void;
}

function formatLimitBadge(preset: ResizePreset): string | null {
	if (!preset.targetMaxKB) return null;
	if (preset.targetMinKB) {
		return `${preset.targetMinKB}–${preset.targetMaxKB >= 1024 ? `${Math.round(preset.targetMaxKB / 1024)}M` : `${preset.targetMaxKB}K`}`;
	}
	return `≤${preset.targetMaxKB >= 1024 ? `${Math.round(preset.targetMaxKB / 1024)}M` : `${preset.targetMaxKB}K`}`;
}

export const PresetPickerPanel = memo(function PresetPickerPanel({
	config,
	disabled,
	onSelectPreset,
}: PresetPickerPanelProps) {
	const presetCategories = useMemo(() => {
		const map = new Map<string, ResizePreset[]>();
		for (const p of RESIZE_PRESETS) {
			const list = map.get(p.category) ?? [];
			list.push(p);
			map.set(p.category, list);
		}
		return Array.from(map.entries());
	}, []);

	const selectedCategory = useMemo(() => {
		if (!config.presetId) return 'Instagram';
		return RESIZE_PRESETS.find((p) => p.id === config.presetId)?.category ?? 'Instagram';
	}, [config.presetId]);

	const [openCategory, setOpenCategory] = useState<string | null>(selectedCategory);

	return (
		<div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
			{presetCategories.map(([category, presets]) => {
				const isOpen = openCategory === category;
				return (
					<div key={category}>
						<button
							type="button"
							onClick={() => setOpenCategory(isOpen ? null : category)}
							aria-expanded={isOpen}
							className="bg-background hover:bg-elevated flex min-h-10 w-full items-center justify-between rounded-lg px-3 py-1.5 transition-colors sm:min-h-9"
						>
							<span className="text-foreground flex items-center gap-2 text-xs font-medium">
								<PlatformIcon
									platform={categoryToPlatform(category)}
									className="text-secondary h-4 w-4 shrink-0"
								/>
								<span>{category}</span>
							</span>
							<div className="flex items-center gap-1.5">
								<span className="text-muted font-mono text-[10px]">
									{presets.length}
								</span>
								<svg
									className={`text-muted h-3.5 w-3.5 transition-transform ${isOpen ? 'rotate-180' : ''}`}
									fill="none"
									viewBox="0 0 24 24"
									stroke="currentColor"
									strokeWidth={2}
								>
									<path
										strokeLinecap="round"
										strokeLinejoin="round"
										d="M19 9l-7 7-7-7"
									/>
								</svg>
							</div>
						</button>

						<AnimatePresence initial={false}>
							{isOpen && (
								<motion.div
									initial={{ height: 0, opacity: 0 }}
									animate={{ height: 'auto', opacity: 1 }}
									exit={{ height: 0, opacity: 0 }}
									transition={{ duration: 0.14 }}
									className="overflow-hidden"
								>
									<div className="grid grid-cols-2 gap-1 pt-1 pl-1">
										{presets.map((preset) => {
											const active = config.presetId === preset.id;
											const badge = formatLimitBadge(preset);
											return (
												<button
													type="button"
													key={preset.id}
													onClick={() => onSelectPreset(preset)}
													disabled={disabled}
													aria-pressed={active}
													className={`min-h-11 rounded-lg border px-2 py-1.5 text-left transition-colors ${
														active
															? 'bg-accent/10 border-accent/30'
															: 'bg-elevated hover:border-border border-transparent'
													} disabled:opacity-50`}
													title={
														preset.note ??
														`${preset.width}×${preset.height}`
													}
												>
													<div
														className={`truncate text-[11px] font-medium ${active ? 'text-accent-text' : 'text-foreground'}`}
													>
														{preset.label}
													</div>
													<div className="text-muted mt-0.5 flex items-center justify-between gap-1 font-mono text-[10px]">
														<span>
															{preset.width}×{preset.height}
														</span>
														{badge && (
															<span className="text-accent-text shrink-0 text-[9px]">
																{badge}
															</span>
														)}
													</div>
												</button>
											);
										})}
									</div>
								</motion.div>
							)}
						</AnimatePresence>
					</div>
				);
			})}
		</div>
	);
});
