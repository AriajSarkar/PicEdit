'use client';

import { memo, useState, useMemo, useCallback, useRef, useEffect, useId } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import type { ResizerConfig, ResizeMethod, ResizeFit } from '@/features/img-resizer/types';
import { RESIZE_PRESETS } from '@/features/img-resizer/types';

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
	/** Source image dimensions for aspect-ratio calculations */
	sourceWidth?: number;
	sourceHeight?: number;
}

const METHOD_TABS: { id: ResizeMethod; label: string; icon: string }[] = [
	{
		id: 'dimensions',
		label: 'Dimensions',
		icon: 'M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4',
	},
	{
		id: 'percentage',
		label: 'Percentage',
		icon: 'M9 14l2-2m4-4l2-2M9 8a1 1 0 11-2 0 1 1 0 012 0zm8 8a1 1 0 11-2 0 1 1 0 012 0z',
	},
	{
		id: 'preset',
		label: 'Presets',
		icon: 'M4 5a1 1 0 011-1h14a1 1 0 011 1v2a1 1 0 01-1 1H5a1 1 0 01-1-1V5zm0 8a1 1 0 011-1h6a1 1 0 011 1v6a1 1 0 01-1 1H5a1 1 0 01-1-1v-6zm10 0a1 1 0 011-1h4a1 1 0 011 1v6a1 1 0 01-1 1h-4a1 1 0 01-1-1v-6z',
	},
];

const FIT_OPTIONS: { id: ResizeFit; label: string; desc: string }[] = [
	{ id: 'contain', label: 'Contain', desc: 'Fit inside' },
	{ id: 'cover', label: 'Cover', desc: 'Fill & crop' },
	{ id: 'stretch', label: 'Stretch', desc: 'Exact size' },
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

	// Draft strings allow clearing width/height fields before typing a new value
	const [draftWidth, setDraftWidth] = useState<string | null>(null);
	const [draftHeight, setDraftHeight] = useState<string | null>(null);

	// Refs for stable callbacks — avoids re-creating handlers on every config change
	const configRef = useRef(config);
	useEffect(() => {
		configRef.current = config;
	}, [config]);

	const onChangeRef = useRef(onChange);
	useEffect(() => {
		onChangeRef.current = onChange;
	}, [onChange]);

	const sourceRef = useRef({ sourceWidth, sourceHeight });
	useEffect(() => {
		sourceRef.current = { sourceWidth, sourceHeight };
	}, [sourceWidth, sourceHeight]);

	const update = useCallback((partial: Partial<ResizerConfig>) => {
		onChangeRef.current({ ...configRef.current, ...partial });
	}, []);

	// RAF-throttled range handler — prevents excess setState during slider drag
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

	// Group presets by category
	const presetCategories = useMemo(() => {
		const cats = new Map<string, typeof RESIZE_PRESETS>();
		RESIZE_PRESETS.forEach((p) => {
			const list = cats.get(p.category) || [];
			list.push(p);
			cats.set(p.category, list);
		});
		return Array.from(cats.entries());
	}, []);

	// Automatically expand the category of the selected preset unless the user toggled it
	const selectedPresetCategory = useMemo(() => {
		if (!config.presetId) return null;
		return RESIZE_PRESETS.find((p) => p.id === config.presetId)?.category ?? null;
	}, [config.presetId]);

	const [expandedState, setExpandedState] = useState<{
		category: string | null;
		forPresetId: string;
	}>(() => ({
		category: selectedPresetCategory,
		forPresetId: config.presetId,
	}));

	const expandedCategory =
		expandedState.forPresetId === config.presetId
			? expandedState.category
			: selectedPresetCategory;

	// Calculate locked dimension when aspect ratio is locked
	const commitWidth = useCallback(
		(raw: number) => {
			const w = clampDimension(raw);
			const { sourceWidth: sw, sourceHeight: sh } = sourceRef.current;
			if (configRef.current.lockAspectRatio && sw > 0 && sh > 0) {
				const ratio = sh / sw;
				update({ width: w, height: clampDimension(w * ratio) });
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
				const ratio = sw / sh;
				update({ height: h, width: clampDimension(h * ratio) });
			} else {
				update({ height: h });
			}
		},
		[update],
	);

	const handleWidthInput = useCallback(
		(e: React.ChangeEvent<HTMLInputElement>) => {
			const cleaned = e.target.value.replace(/\D/g, '');
			setDraftWidth(cleaned);
			if (cleaned === '') return;
			const parsed = parseInt(cleaned, 10);
			if (Number.isFinite(parsed) && parsed >= MIN_DIMENSION) {
				commitWidth(parsed);
			}
		},
		[commitWidth],
	);

	const handleWidthBlur = useCallback(() => {
		if (draftWidth !== null && draftWidth !== '') {
			const parsed = parseInt(draftWidth, 10);
			if (Number.isFinite(parsed)) {
				commitWidth(Math.max(MIN_DIMENSION, parsed));
			}
		}
		setDraftWidth(null);
	}, [draftWidth, commitWidth]);

	const handleHeightInput = useCallback(
		(e: React.ChangeEvent<HTMLInputElement>) => {
			const cleaned = e.target.value.replace(/\D/g, '');
			setDraftHeight(cleaned);
			if (cleaned === '') return;
			const parsed = parseInt(cleaned, 10);
			if (Number.isFinite(parsed) && parsed >= MIN_DIMENSION) {
				commitHeight(parsed);
			}
		},
		[commitHeight],
	);

	const handleHeightBlur = useCallback(() => {
		if (draftHeight !== null && draftHeight !== '') {
			const parsed = parseInt(draftHeight, 10);
			if (Number.isFinite(parsed)) {
				commitHeight(Math.max(MIN_DIMENSION, parsed));
			}
		}
		setDraftHeight(null);
	}, [draftHeight, commitHeight]);

	const handleInputKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
		if (e.key === 'Enter') {
			e.currentTarget.blur();
		}
	}, []);

	const handleSwapDimensions = useCallback(() => {
		setDraftWidth(null);
		setDraftHeight(null);
		const { width, height } = configRef.current;
		update({ width: height, height: width });
	}, [update]);

	const handleReset = useCallback(() => {
		setDraftWidth(null);
		setDraftHeight(null);
		setExpandedState({ category: null, forPresetId: '' });
		onReset?.();
	}, [onReset]);

	return (
		<div className="space-y-5">
			{/* Method Tabs */}
			<div className="space-y-2">
				<span className="text-muted block text-xs font-medium tracking-wider uppercase">
					Resize Method
				</span>
				<div className="bg-background grid grid-cols-3 gap-1 rounded-xl p-1">
					{METHOD_TABS.map((tab) => (
						<button
							type="button"
							key={tab.id}
							onClick={() => update({ method: tab.id })}
							disabled={disabled}
							aria-pressed={config.method === tab.id}
							className={`relative flex min-h-11 flex-col items-center justify-center gap-1 rounded-lg px-1.5 py-2 text-[11px] leading-tight font-medium transition-all min-[380px]:flex-row min-[380px]:gap-1.5 min-[380px]:px-2.5 min-[380px]:text-xs ${
								config.method === tab.id
									? 'text-foreground'
									: 'text-muted hover:text-foreground'
							} disabled:opacity-50`}
						>
							{config.method === tab.id && (
								<motion.div
									layoutId="method-tab"
									className="bg-elevated border-border absolute inset-0 rounded-lg border"
									transition={{ type: 'spring', stiffness: 400, damping: 30 }}
								/>
							)}
							<svg
								className="relative z-10 h-3.5 w-3.5 shrink-0"
								fill="none"
								viewBox="0 0 24 24"
								stroke="currentColor"
								strokeWidth={1.5}
							>
								<path strokeLinecap="round" strokeLinejoin="round" d={tab.icon} />
							</svg>
							<span className="relative z-10 max-w-full truncate">{tab.label}</span>
						</button>
					))}
				</div>
			</div>

			{/* Dimensions Panel */}
			<AnimatePresence mode="wait">
				{config.method === 'dimensions' && (
					<motion.div
						key="dimensions"
						initial={{ opacity: 0, y: 8 }}
						animate={{ opacity: 1, y: 0 }}
						exit={{ opacity: 0, y: -8 }}
						transition={{ duration: 0.15 }}
						className="space-y-3"
					>
						<div className="flex items-end gap-2">
							{/* Width */}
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
									onChange={handleWidthInput}
									onBlur={handleWidthBlur}
									onKeyDown={handleInputKeyDown}
									disabled={disabled}
									aria-label="Width in pixels"
									className="bg-background border-border text-foreground focus:border-accent focus:ring-accent/30 min-h-11 w-full rounded-lg border px-2.5 py-2 font-mono text-base focus:ring-1 focus:outline-none disabled:opacity-50 sm:px-3 sm:text-sm"
								/>
							</div>

							{/* Aspect ratio lock toggle */}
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
								className={`flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg border transition-all ${
									config.lockAspectRatio
										? 'bg-accent/10 border-accent/30 text-accent-text'
										: 'bg-background border-border text-muted'
								} hover:bg-accent/15 disabled:opacity-50`}
								title={
									config.lockAspectRatio
										? 'Aspect ratio locked'
										: 'Aspect ratio unlocked'
								}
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

							{/* Height */}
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
									onChange={handleHeightInput}
									onBlur={handleHeightBlur}
									onKeyDown={handleInputKeyDown}
									disabled={disabled}
									aria-label="Height in pixels"
									className="bg-background border-border text-foreground focus:border-accent focus:ring-accent/30 min-h-11 w-full rounded-lg border px-2.5 py-2 font-mono text-base focus:ring-1 focus:outline-none disabled:opacity-50 sm:px-3 sm:text-sm"
								/>
							</div>
						</div>

						{/* Quick swap W <-> H */}
						<button
							type="button"
							onClick={handleSwapDimensions}
							disabled={disabled}
							aria-label="Swap width and height"
							className="bg-background border-border text-muted hover:text-foreground hover:border-accent/30 flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border px-3 py-1.5 text-xs transition-colors disabled:opacity-50 sm:min-h-9"
						>
							<svg
								className="text-accent-text h-3.5 w-3.5 shrink-0"
								fill="none"
								viewBox="0 0 24 24"
								stroke="currentColor"
								strokeWidth={2}
							>
								<path
									strokeLinecap="round"
									strokeLinejoin="round"
									d="M7.5 21L3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5"
								/>
							</svg>
							<span>Swap W ↔ H</span>
							<span className="text-muted/80 font-mono text-[11px]">
								{config.height}×{config.width}
							</span>
						</button>

						{/* Fit mode */}
						<div className="space-y-1.5">
							<span className="text-muted block text-xs">Fit Mode</span>
							<div className="grid grid-cols-3 gap-1.5">
								{FIT_OPTIONS.map((opt) => (
									<button
										type="button"
										key={opt.id}
										onClick={() => update({ fit: opt.id })}
										disabled={disabled}
										aria-pressed={config.fit === opt.id}
										className={`min-h-11 rounded-lg border px-2 py-2 text-xs transition-all ${
											config.fit === opt.id
												? 'bg-accent/10 border-accent/30 text-accent-text'
												: 'bg-background border-border text-muted hover:text-foreground'
										} disabled:opacity-50`}
									>
										<div className="font-medium">{opt.label}</div>
										<div className="mt-0.5 text-[10px] opacity-70">
											{opt.desc}
										</div>
									</button>
								))}
							</div>
						</div>
					</motion.div>
				)}

				{/* Percentage Panel */}
				{config.method === 'percentage' && (
					<motion.div
						key="percentage"
						initial={{ opacity: 0, y: 8 }}
						animate={{ opacity: 1, y: 0 }}
						exit={{ opacity: 0, y: -8 }}
						transition={{ duration: 0.15 }}
						className="space-y-3"
					>
						{/* Quick select buttons */}
						<div className="grid grid-cols-3 gap-1.5">
							{QUICK_PERCENTS.map((p) => (
								<button
									type="button"
									key={p}
									onClick={() => update({ percentage: p })}
									disabled={disabled}
									aria-pressed={config.percentage === p}
									className={`min-h-11 rounded-lg border px-2 py-2 font-mono text-xs font-medium transition-all ${
										config.percentage === p
											? 'bg-accent/10 border-accent/30 text-accent-text'
											: 'bg-background border-border text-muted hover:text-foreground'
									} disabled:opacity-50`}
								>
									{p}%
								</button>
							))}
						</div>

						{/* Custom slider */}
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
							<div className="text-muted flex justify-between text-[10px]">
								<span>1%</span>
								<span>500%</span>
							</div>
						</div>
					</motion.div>
				)}

				{/* Presets Panel */}
				{config.method === 'preset' && (
					<motion.div
						key="preset"
						initial={{ opacity: 0, y: 8 }}
						animate={{ opacity: 1, y: 0 }}
						exit={{ opacity: 0, y: -8 }}
						transition={{ duration: 0.15 }}
						className="max-h-80 space-y-2 overflow-y-auto pr-1"
					>
						{presetCategories.map(([category, presets]) => (
							<div key={category}>
								<button
									type="button"
									onClick={() =>
										setExpandedState({
											category:
												expandedCategory === category ? null : category,
											forPresetId: config.presetId,
										})
									}
									aria-expanded={expandedCategory === category}
									className="bg-background hover:bg-surface-hover flex min-h-11 w-full items-center justify-between rounded-lg px-3 py-2 transition-colors sm:min-h-9"
								>
									<span className="text-foreground text-xs font-medium">
										{category}
									</span>
									<svg
										className={`text-muted h-3.5 w-3.5 transition-transform ${expandedCategory === category ? 'rotate-180' : ''}`}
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
								</button>

								<AnimatePresence>
									{expandedCategory === category && (
										<motion.div
											initial={{ height: 0, opacity: 0 }}
											animate={{ height: 'auto', opacity: 1 }}
											exit={{ height: 0, opacity: 0 }}
											transition={{ duration: 0.15 }}
											className="overflow-hidden"
										>
											<div className="grid grid-cols-2 gap-1 pt-1 pl-1">
												{presets.map((preset) => (
													<button
														type="button"
														key={preset.id}
														onClick={() =>
															update({ presetId: preset.id })
														}
														disabled={disabled}
														aria-pressed={config.presetId === preset.id}
														className={`min-h-11 rounded-lg border px-2.5 py-2 text-left transition-all ${
															config.presetId === preset.id
																? 'bg-accent/10 border-accent/30'
																: 'bg-elevated hover:border-border border-transparent'
														} disabled:opacity-50`}
													>
														<div
															className={`text-xs font-medium ${config.presetId === preset.id ? 'text-accent-text' : 'text-foreground'}`}
														>
															{preset.label}
														</div>
														<div className="text-muted mt-0.5 font-mono text-[10px]">
															{preset.width}×{preset.height}
														</div>
													</button>
												))}
											</div>
										</motion.div>
									)}
								</AnimatePresence>
							</div>
						))}

						{/* Fit mode for presets */}
						<div className="border-border space-y-1.5 border-t pt-2">
							<span className="text-muted block text-xs">Fit Mode</span>
							<div className="grid grid-cols-3 gap-1.5">
								{FIT_OPTIONS.map((opt) => (
									<button
										type="button"
										key={opt.id}
										onClick={() => update({ fit: opt.id })}
										disabled={disabled}
										aria-pressed={config.fit === opt.id}
										className={`min-h-11 rounded-lg border px-2 py-1.5 text-xs transition-all sm:min-h-9 ${
											config.fit === opt.id
												? 'bg-accent/10 border-accent/30 text-accent-text'
												: 'bg-background border-border text-muted hover:text-foreground'
										} disabled:opacity-50`}
									>
										{opt.label}
									</button>
								))}
							</div>
						</div>
					</motion.div>
				)}
			</AnimatePresence>

			{/* Divider */}
			<div className="border-border border-t" />

			{/* Output Format */}
			<div className="space-y-1.5">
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
						update({ outputFormat: e.target.value as ResizerConfig['outputFormat'] })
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

			{/* Quality (for JPEG/WebP) */}
			{config.outputFormat !== 'png' && (
				<div className="space-y-1.5">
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

			{/* Reset defaults */}
			{onReset && (
				<div className="border-border border-t pt-2">
					<button
						type="button"
						onClick={handleReset}
						disabled={disabled}
						aria-label="Reset resize settings to defaults"
						className="text-muted hover:text-foreground hover:border-border flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg border border-transparent px-3 py-1.5 text-xs transition-colors hover:bg-white/5 disabled:opacity-50 sm:min-h-9"
					>
						<svg
							className="h-3.5 w-3.5"
							fill="none"
							viewBox="0 0 24 24"
							stroke="currentColor"
							strokeWidth={2}
						>
							<path
								strokeLinecap="round"
								strokeLinejoin="round"
								d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99"
							/>
						</svg>
						Reset defaults
					</button>
				</div>
			)}
		</div>
	);
});
