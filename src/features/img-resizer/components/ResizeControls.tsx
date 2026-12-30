'use client';

import { memo, useState, useCallback, useRef, useEffect, useId } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import type { ResizerConfig, ResizeMethod, ResizePreset } from '@/features/img-resizer/types';
import { FitModeSelector } from './controls/FitModeSelector';
import { PresetPickerPanel } from './controls/PresetPickerPanel';
import { CarouselControls, PackControls } from './controls/PackCarouselControls';
import { AdvancedSettings } from './controls/AdvancedSettings';

const MIN_DIMENSION = 1;
const MAX_DIMENSION = 16384;

function clampDimension(value: number): number {
	return Math.max(MIN_DIMENSION, Math.min(MAX_DIMENSION, Math.round(value)));
}

interface ResizeControlsProps {
	config: ResizerConfig;
	onChange: (config: ResizerConfig) => void;
	onReset?: () => void;
	disabled?: boolean;
	sourceWidth?: number;
	sourceHeight?: number;
}

const METHOD_TABS: { id: ResizeMethod; label: string }[] = [
	{ id: 'dimensions', label: 'Size' },
	{ id: 'percentage', label: '%' },
	{ id: 'preset', label: 'Presets' },
	{ id: 'pack', label: 'Pack' },
	{ id: 'carousel', label: 'Carousel' },
];

const QUICK_PERCENTS = [25, 50, 75, 100, 150, 200];

export const ResizeControls = memo(function ResizeControls({
	config,
	onChange,
	onReset,
	disabled = false,
	sourceWidth = 0,
	sourceHeight = 0,
}: ResizeControlsProps) {
	const widthInputId = useId();
	const heightInputId = useId();
	const customPercentId = useId();
	const outputFormatId = useId();
	const qualityId = useId();

	const [draftWidth, setDraftWidth] = useState<string | null>(null);
	const [draftHeight, setDraftHeight] = useState<string | null>(null);

	const configRef = useRef(config);
	const onChangeRef = useRef(onChange);
	const sourceRef = useRef({ sourceWidth, sourceHeight });
	useEffect(() => {
		configRef.current = config;
		onChangeRef.current = onChange;
		sourceRef.current = { sourceWidth, sourceHeight };
	}, [config, onChange, sourceWidth, sourceHeight]);

	const update = useCallback((partial: Partial<ResizerConfig>) => {
		onChangeRef.current({ ...configRef.current, ...partial });
	}, []);

	const rafRef = useRef(0);
	const handlePercentageChange = useCallback(
		(e: React.ChangeEvent<HTMLInputElement>) => {
			cancelAnimationFrame(rafRef.current);
			const v = parseInt(e.target.value, 10);
			rafRef.current = requestAnimationFrame(() => update({ percentage: v }));
		},
		[update],
	);
	const handleQualityChange = useCallback(
		(e: React.ChangeEvent<HTMLInputElement>) => {
			cancelAnimationFrame(rafRef.current);
			const v = parseInt(e.target.value, 10) / 100;
			rafRef.current = requestAnimationFrame(() => update({ quality: v }));
		},
		[update],
	);
	useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

	const commitWidth = useCallback(
		(raw: number) => {
			const w = clampDimension(raw);
			const { sourceWidth: sw, sourceHeight: sh } = sourceRef.current;
			if (configRef.current.lockAspectRatio && sw > 0 && sh > 0) {
				update({ width: w, height: clampDimension(w * (sh / sw)) });
			} else {
				update({ width: w });
			}
		},
		[update],
	);

	const commitHeight = useCallback(
		(raw: number) => {
			const h = clampDimension(raw);
			const { sourceWidth: sw, sourceHeight: sh } = sourceRef.current;
			if (configRef.current.lockAspectRatio && sw > 0 && sh > 0) {
				update({ height: h, width: clampDimension(h * (sw / sh)) });
			} else {
				update({ height: h });
			}
		},
		[update],
	);

	const handleSelectPreset = useCallback(
		(preset: ResizePreset) => {
			const patch: Partial<ResizerConfig> = {
				presetId: preset.id,
				targetMaxKB: preset.targetMaxKB ?? 0,
				targetMinKB: preset.targetMinKB ?? 0,
			};
			if (preset.forceJpeg) {
				patch.outputFormat = 'jpeg';
			}
			if (preset.category === 'ID / Visa / Exam') {
				patch.fit = 'cover';
			}
			update(patch);
		},
		[update],
	);

	const handleSwapDimensions = useCallback(() => {
		setDraftWidth(null);
		setDraftHeight(null);
		update({ width: configRef.current.height, height: configRef.current.width });
	}, [update]);

	const handleReset = useCallback(() => {
		setDraftWidth(null);
		setDraftHeight(null);
		onReset?.();
	}, [onReset]);

	const showFitSelector =
		config.method === 'dimensions' || config.method === 'preset' || config.method === 'pack';

	return (
		<div className="space-y-4">
			{/* 5-Tab Method Switcher */}
			<div className="space-y-2">
				<span className="text-muted block text-xs font-medium tracking-wider uppercase">
					Resize Method
				</span>
				<div className="bg-background grid grid-cols-5 gap-1 rounded-xl p-1">
					{METHOD_TABS.map((tab) => (
						<button
							type="button"
							key={tab.id}
							onClick={() => update({ method: tab.id })}
							disabled={disabled}
							aria-pressed={config.method === tab.id}
							className={`relative flex min-h-10 items-center justify-center rounded-lg px-1 py-1.5 text-[11px] font-medium transition-colors ${
								config.method === tab.id
									? 'text-foreground'
									: 'text-muted hover:text-foreground'
							} disabled:opacity-50`}
						>
							{config.method === tab.id && (
								<motion.div
									layoutId="resizer-method-tab"
									className="bg-elevated border-border absolute inset-0 rounded-lg border"
									transition={{ type: 'spring', stiffness: 420, damping: 32 }}
								/>
							)}
							<span className="relative z-10 truncate">{tab.label}</span>
						</button>
					))}
				</div>
			</div>

			<AnimatePresence mode="wait">
				{config.method === 'dimensions' && (
					<motion.div
						key="dimensions"
						initial={{ opacity: 0, y: 6 }}
						animate={{ opacity: 1, y: 0 }}
						exit={{ opacity: 0, y: -6 }}
						transition={{ duration: 0.14 }}
						className="space-y-3"
					>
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
										if (cleaned && Number.isFinite(n) && n >= MIN_DIMENSION) {
											commitWidth(n);
										}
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
								onClick={() => update({ lockAspectRatio: !config.lockAspectRatio })}
								disabled={disabled}
								aria-label={
									config.lockAspectRatio
										? 'Unlock aspect ratio'
										: 'Lock aspect ratio'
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
										if (cleaned && Number.isFinite(n) && n >= MIN_DIMENSION) {
											commitHeight(n);
										}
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
							onClick={handleSwapDimensions}
							disabled={disabled}
							className="bg-background border-border text-muted hover:text-foreground hover:border-accent/30 flex min-h-9 w-full items-center justify-center gap-2 rounded-lg border px-3 py-1.5 text-xs transition-colors disabled:opacity-50"
						>
							<span className="text-accent-text">Swap W ↔ H</span>
							<span className="font-mono text-[11px]">
								{config.height}×{config.width}
							</span>
						</button>
					</motion.div>
				)}

				{config.method === 'percentage' && (
					<motion.div
						key="percentage"
						initial={{ opacity: 0, y: 6 }}
						animate={{ opacity: 1, y: 0 }}
						exit={{ opacity: 0, y: -6 }}
						transition={{ duration: 0.14 }}
						className="space-y-3"
					>
						<div className="grid grid-cols-3 gap-1.5">
							{QUICK_PERCENTS.map((p) => (
								<button
									type="button"
									key={p}
									onClick={() => update({ percentage: p })}
									disabled={disabled}
									aria-pressed={config.percentage === p}
									className={`min-h-11 rounded-lg border px-2 py-2 font-mono text-xs font-medium transition-colors ${
										config.percentage === p
											? 'bg-accent/10 border-accent/30 text-accent-text'
											: 'bg-background border-border text-muted hover:text-foreground'
									} disabled:opacity-50`}
								>
									{p}%
								</button>
							))}
						</div>
						<div className="space-y-1.5">
							<div className="flex items-center justify-between">
								<label htmlFor={customPercentId} className="text-muted text-xs">
									Custom
								</label>
								<span className="text-accent-text font-mono text-xs">
									{config.percentage}%
								</span>
							</div>
							<input
								id={customPercentId}
								type="range"
								min={1}
								max={500}
								value={config.percentage}
								onChange={handlePercentageChange}
								disabled={disabled}
								className="w-full"
							/>
						</div>
					</motion.div>
				)}

				{config.method === 'preset' && (
					<motion.div
						key="preset"
						initial={{ opacity: 0, y: 6 }}
						animate={{ opacity: 1, y: 0 }}
						exit={{ opacity: 0, y: -6 }}
						transition={{ duration: 0.14 }}
					>
						<PresetPickerPanel
							config={config}
							disabled={disabled}
							onSelectPreset={handleSelectPreset}
						/>
					</motion.div>
				)}

				{config.method === 'pack' && (
					<motion.div
						key="pack"
						initial={{ opacity: 0, y: 6 }}
						animate={{ opacity: 1, y: 0 }}
						exit={{ opacity: 0, y: -6 }}
						transition={{ duration: 0.14 }}
					>
						<PackControls config={config} disabled={disabled} onUpdate={update} />
					</motion.div>
				)}

				{config.method === 'carousel' && (
					<motion.div
						key="carousel"
						initial={{ opacity: 0, y: 6 }}
						animate={{ opacity: 1, y: 0 }}
						exit={{ opacity: 0, y: -6 }}
						transition={{ duration: 0.14 }}
					>
						<CarouselControls config={config} disabled={disabled} onUpdate={update} />
					</motion.div>
				)}
			</AnimatePresence>

			{showFitSelector && (
				<FitModeSelector
					fit={config.fit}
					fillColor={config.fillColor}
					disabled={disabled}
					onChange={update}
				/>
			)}

			<div className="border-border border-t" />

			{/* Output Format & Quality */}
			<div className="space-y-2.5">
				<div className="space-y-1">
					<label
						htmlFor={outputFormatId}
						className="text-muted block text-xs font-medium tracking-wider uppercase"
					>
						Output Format
					</label>
					<select
						id={outputFormatId}
						value={config.outputFormat}
						onChange={(e) =>
							update({
								outputFormat: e.target.value as ResizerConfig['outputFormat'],
							})
						}
						disabled={disabled}
						className="min-h-11 w-full"
					>
						<option value="preserve">Same as original</option>
						<option value="jpeg">JPEG</option>
						<option value="png">PNG</option>
						<option value="webp">WebP</option>
					</select>
				</div>

				{config.outputFormat !== 'png' && (
					<div className="space-y-1">
						<div className="flex items-center justify-between">
							<label htmlFor={qualityId} className="text-muted text-xs">
								Quality
							</label>
							<span className="text-accent-text font-mono text-xs">
								{Math.round(config.quality * 100)}%
							</span>
						</div>
						<input
							id={qualityId}
							type="range"
							min={10}
							max={100}
							value={Math.round(config.quality * 100)}
							onChange={handleQualityChange}
							disabled={disabled}
							className="w-full"
						/>
					</div>
				)}
			</div>

			<AdvancedSettings config={config} disabled={disabled} onUpdate={update} />

			{onReset && (
				<div className="border-border border-t pt-2">
					<button
						type="button"
						onClick={handleReset}
						disabled={disabled}
						className="text-muted hover:text-foreground hover:border-border flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-transparent px-3 py-1.5 text-xs transition-colors hover:bg-white/5 disabled:opacity-50"
					>
						Reset defaults
					</button>
				</div>
			)}
		</div>
	);
});
