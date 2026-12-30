'use client';

import { memo, useCallback, useRef, useEffect, useId } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import type { ResizerConfig, ResizeMethod, ResizePreset } from '@/features/img-resizer/types';
import { DimensionsFields } from './controls/DimensionsFields';
import { EditingItemBanner } from './controls/EditingItemBanner';
import { FitModeSelector } from './controls/FitModeSelector';
import { PresetPickerPanel } from './controls/PresetPickerPanel';
import { CarouselControls, PackControls } from './controls/PackCarouselControls';
import { AdvancedSettings } from './controls/AdvancedSettings';

interface ResizeControlsProps {
	config: ResizerConfig;
	onChange: (config: ResizerConfig) => void;
	onReset?: () => void;
	disabled?: boolean;
	sourceWidth?: number;
	sourceHeight?: number;
	editingFileName?: string | undefined;
	isCustomOverride?: boolean;
	onUseGlobal?: (() => void) | undefined;
	onResetItem?: (() => void) | undefined;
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
	editingFileName,
	isCustomOverride = false,
	onUseGlobal,
	onResetItem,
}: ResizeControlsProps) {
	const customPercentId = useId();
	const outputFormatId = useId();
	const qualityId = useId();

	const configRef = useRef(config);
	const onChangeRef = useRef(onChange);
	useEffect(() => {
		configRef.current = config;
		onChangeRef.current = onChange;
	}, [config, onChange]);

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

	const handleSelectPreset = useCallback(
		(preset: ResizePreset) => {
			const patch: Partial<ResizerConfig> = {
				presetId: preset.id,
				targetMaxKB: preset.targetMaxKB ?? 0,
				targetMinKB: preset.targetMinKB ?? 0,
			};
			if (preset.forceJpeg) patch.outputFormat = 'jpeg';
			if (preset.category === 'ID / Visa / Exam') patch.fit = 'cover';
			update(patch);
		},
		[update],
	);

	const showFitSelector =
		config.method === 'dimensions' || config.method === 'preset' || config.method === 'pack';

	return (
		<div className="space-y-4">
			{editingFileName && onUseGlobal && onResetItem && (
				<EditingItemBanner
					fileName={editingFileName}
					isCustom={isCustomOverride}
					disabled={disabled}
					onUseGlobal={onUseGlobal}
					onResetItem={onResetItem}
				/>
			)}

			{/* 5-Tab Variable-Width Method Switcher */}
			<div className="space-y-2">
				<span className="text-muted block text-xs font-medium tracking-wider uppercase">
					Resize Method
				</span>
				<div className="bg-background flex items-center gap-1 rounded-xl p-1">
					{METHOD_TABS.map((tab) => (
						<button
							type="button"
							key={tab.id}
							onClick={() => update({ method: tab.id })}
							disabled={disabled}
							aria-pressed={config.method === tab.id}
							className={`relative flex min-h-10 flex-auto items-center justify-center rounded-lg px-2 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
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
							<span className="relative z-10">{tab.label}</span>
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
					>
						<DimensionsFields
							config={config}
							disabled={disabled}
							sourceWidth={sourceWidth}
							sourceHeight={sourceHeight}
							onUpdate={update}
						/>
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

			{!editingFileName && onReset && (
				<div className="border-border border-t pt-2">
					<button
						type="button"
						onClick={onReset}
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
