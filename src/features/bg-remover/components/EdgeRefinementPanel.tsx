'use client';

import { memo, useId } from 'react';
import {
	DEFAULT_CLASSIC_CONFIG,
	DEFAULT_REFINEMENT_CONFIG,
	DEFAULT_SOFT_ALPHA_CONFIG,
	DEFAULT_WAND_CONFIG,
	type ClassicCutoutConfig,
	type RefinementConfig,
	type RemovalMode,
	type ResolvedRemovalMode,
	type SoftAlphaBgMode,
	type SoftAlphaConfig,
	type TouchUpTool,
	type WandConfig,
} from '@/features/bg-remover/types';

function shallowEqual<T extends object>(a: T, b: T): boolean {
	for (const key of Object.keys(b) as (keyof T)[]) {
		if (!Object.is(a[key], b[key])) return false;
	}
	return true;
}

interface SliderRowProps {
	label: string;
	valueLabel: string;
	min: number;
	max: number;
	step?: number;
	value: number;
	disabled?: boolean;
	onChange: (value: number) => void;
}

function SliderRow({
	label,
	valueLabel,
	min,
	max,
	step = 1,
	value,
	disabled,
	onChange,
}: SliderRowProps) {
	const id = useId();
	return (
		<div>
			<div className="mb-1 flex justify-between text-xs">
				<label htmlFor={id} className="text-muted">
					{label}
				</label>
				<span className="text-accent-text font-mono">{valueLabel}</span>
			</div>
			<input
				id={id}
				type="range"
				min={min}
				max={max}
				step={step}
				disabled={disabled}
				value={value}
				onChange={(e) => onChange(Number(e.target.value))}
				className="accent-accent w-full disabled:opacity-50"
			/>
		</div>
	);
}

interface ToggleRowProps {
	label: string;
	title?: string;
	checked: boolean;
	disabled?: boolean;
	onChange: (checked: boolean) => void;
}

function ToggleRow({ label, title, checked, disabled, onChange }: ToggleRowProps) {
	return (
		<label
			title={title}
			className="text-secondary flex min-h-10 cursor-pointer items-center justify-between gap-2 text-xs sm:min-h-9"
		>
			<span>{label}</span>
			<input
				type="checkbox"
				checked={checked}
				disabled={disabled}
				onChange={(e) => onChange(e.target.checked)}
				className="accent-accent h-4 w-4 rounded"
			/>
		</label>
	);
}

interface EdgeRefinementPanelProps {
	mode: RemovalMode;
	resolvedMode?: ResolvedRemovalMode | null;
	hasRawBuffers: boolean;
	isRefining: boolean;
	disabled: boolean;
	classic: ClassicCutoutConfig;
	onClassicChange: (patch: Partial<ClassicCutoutConfig>) => void;
	softAlpha: SoftAlphaConfig;
	onSoftAlphaChange: (patch: Partial<SoftAlphaConfig>) => void;
	refinement: RefinementConfig;
	onRefinementChange: (patch: Partial<RefinementConfig>) => void;
	wand: WandConfig;
	onWandChange: (patch: Partial<WandConfig>) => void;
	activeTool: TouchUpTool;
	onToolChange: (tool: TouchUpTool) => void;
	brushSize: number;
	onBrushSizeChange: (size: number) => void;
	canUndoLocks: boolean;
	hasLocks: boolean;
	onUndoLocks: () => void;
	onResetLocks: () => void;
	onResetDefaults?: () => void;
}

const SOFT_ALPHA_BG_OPTIONS: { id: SoftAlphaBgMode; label: string; title: string }[] = [
	{ id: 0, label: 'Auto', title: 'Automatically choose white or sampled border median' },
	{ id: 1, label: 'White', title: 'Pure white paper/canvas backdrop' },
	{ id: 2, label: 'Border', title: 'Sample median backdrop color from image borders' },
];

const TOOL_OPTIONS: { id: TouchUpTool; label: string; title: string }[] = [
	{ id: 'none', label: 'Split', title: 'Compare before and after' },
	{ id: 'keep', label: 'Keep', title: 'Paint pixels to force keep (foreground)' },
	{ id: 'erase', label: 'Erase', title: 'Paint pixels to force erase (background)' },
	{ id: 'wand', label: 'Wand', title: 'Click a color region to erase matching pixels' },
];

export const EdgeRefinementPanel = memo(function EdgeRefinementPanel({
	mode,
	resolvedMode = null,
	hasRawBuffers,
	isRefining,
	disabled,
	classic,
	onClassicChange,
	softAlpha,
	onSoftAlphaChange,
	refinement,
	onRefinementChange,
	wand,
	onWandChange,
	activeTool,
	onToolChange,
	brushSize,
	onBrushSizeChange,
	canUndoLocks,
	hasLocks,
	onUndoLocks,
	onResetLocks,
	onResetDefaults,
}: EdgeRefinementPanelProps) {
	const effectiveMode = mode === 'auto' ? resolvedMode : mode;
	const isSoftAlpha = effectiveMode === 'soft-alpha';
	const isInstant = effectiveMode === 'instant';
	const isLocalZeroMb = isSoftAlpha || isInstant;
	const controlsDisabled = disabled || !hasRawBuffers;
	const hasCustomSettings =
		!shallowEqual(classic, DEFAULT_CLASSIC_CONFIG) ||
		!shallowEqual(softAlpha, DEFAULT_SOFT_ALPHA_CONFIG) ||
		!shallowEqual(refinement, DEFAULT_REFINEMENT_CONFIG) ||
		!shallowEqual(wand, DEFAULT_WAND_CONFIG);

	return (
		<div className="bg-surface border-border space-y-4 rounded-2xl border p-4">
			<div className="flex items-center justify-between gap-2">
				<h2 className="text-foreground text-sm font-medium">Refinement & Touch-Up</h2>
				<div className="flex items-center gap-2">
					{isRefining && <span className="text-accent-text text-[11px]">Updating…</span>}
					{onResetDefaults && (
						<button
							type="button"
							disabled={disabled || !hasCustomSettings}
							onClick={onResetDefaults}
							title="Reset all refinement sliders and toggles to recommended defaults"
							className="text-muted hover:text-foreground border-border min-h-10 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-7 sm:px-2"
						>
							Reset defaults
						</button>
					)}
				</div>
			</div>

			{!hasRawBuffers && (
				<p className="text-muted bg-elevated border-border rounded-lg border px-3 py-2 text-[11px] leading-relaxed">
					Re-process this image to unlock non-destructive sliders and Keep / Erase / Wand
					tools.
				</p>
			)}

			{isSoftAlpha && (
				<div className="border-border/70 space-y-3 border-b pb-4">
					<span className="text-secondary block text-xs font-medium">
						Soft Alpha Cutout (0 MB)
					</span>
					<SliderRow
						label="Tolerance"
						valueLabel={`${Math.round(softAlpha.tolerance)}`}
						min={0}
						max={40}
						value={softAlpha.tolerance}
						disabled={controlsDisabled}
						onChange={(tolerance) => onSoftAlphaChange({ tolerance })}
					/>
					<SliderRow
						label="Edge softness"
						valueLabel={`${Math.round(softAlpha.softness)}`}
						min={0}
						max={40}
						value={softAlpha.softness}
						disabled={controlsDisabled}
						onChange={(softness) => onSoftAlphaChange({ softness })}
					/>
					<ToggleRow
						label="Protect interior whites"
						title="Preserves enclosed white regions (flag stripes, eyes, teeth, shirts) via border-connected flood fill"
						checked={softAlpha.protectInteriorWhites}
						disabled={controlsDisabled}
						onChange={(protectInteriorWhites) =>
							onSoftAlphaChange({ protectInteriorWhites })
						}
					/>
					<div className="space-y-1.5">
						<span className="text-muted block text-xs">Backdrop</span>
						<div
							className="grid grid-cols-3 gap-1 rounded-lg bg-white/5 p-0.5"
							role="group"
							aria-label="Soft Alpha backdrop mode"
						>
							{SOFT_ALPHA_BG_OPTIONS.map((opt) => (
								<button
									type="button"
									key={opt.id}
									disabled={controlsDisabled}
									onClick={() => onSoftAlphaChange({ bgMode: opt.id })}
									aria-pressed={softAlpha.bgMode === opt.id}
									title={opt.title}
									className={`min-h-10 rounded-md border px-2 py-1.5 text-xs font-medium transition-colors disabled:opacity-40 sm:min-h-8 ${
										softAlpha.bgMode === opt.id
											? 'bg-accent/15 text-accent-text border-accent/30'
											: 'text-muted hover:text-foreground border-transparent'
									}`}
								>
									{opt.label}
								</button>
							))}
						</div>
					</div>
				</div>
			)}

			{isInstant && (
				<div className="border-border/70 space-y-3 border-b pb-4">
					<span className="text-secondary block text-xs font-medium">
						Instant Classic Cutout (0 MB)
					</span>
					<SliderRow
						label="Tolerance"
						valueLabel={`${Math.round(classic.tolerance)} ΔE`}
						min={2}
						max={60}
						value={classic.tolerance}
						disabled={controlsDisabled}
						onChange={(tolerance) => onClassicChange({ tolerance })}
					/>
					<SliderRow
						label="Edge softness"
						valueLabel={`${Math.round(classic.softness)}`}
						min={0}
						max={40}
						value={classic.softness}
						disabled={controlsDisabled}
						onChange={(softness) => onClassicChange({ softness })}
					/>
					<SliderRow
						label="Chroma despill"
						valueLabel={`${Math.round(classic.despillStrength * 100)}%`}
						min={0}
						max={100}
						step={5}
						value={Math.round(classic.despillStrength * 100)}
						disabled={controlsDisabled}
						onChange={(v) => onClassicChange({ despillStrength: v / 100 })}
					/>
					<ToggleRow
						label="Remove interior holes (O, A, loops)"
						checked={classic.removeHoles}
						disabled={controlsDisabled}
						onChange={(removeHoles) => onClassicChange({ removeHoles })}
					/>
				</div>
			)}

			<div className="space-y-3">
				<span className="text-secondary block text-xs font-medium">Edge Refinement</span>
				{!isLocalZeroMb && (
					<SliderRow
						label="Color decontamination"
						valueLabel={`${Math.round(refinement.decontamStrength * 100)}%`}
						min={0}
						max={100}
						step={5}
						value={Math.round(refinement.decontamStrength * 100)}
						disabled={controlsDisabled}
						onChange={(v) => onRefinementChange({ decontamStrength: v / 100 })}
					/>
				)}
				<SliderRow
					label="Edge smooth (band only)"
					valueLabel={`${refinement.featherRadius}px`}
					min={0}
					max={5}
					value={refinement.featherRadius}
					disabled={controlsDisabled}
					onChange={(featherRadius) => onRefinementChange({ featherRadius })}
				/>
				<SliderRow
					label="Expand / Choke"
					valueLabel={`${refinement.chokePx > 0 ? `+${refinement.chokePx}` : refinement.chokePx}px`}
					min={-5}
					max={5}
					value={refinement.chokePx}
					disabled={controlsDisabled}
					onChange={(chokePx) => onRefinementChange({ chokePx })}
				/>
				<div className="space-y-1 pt-1">
					<ToggleRow
						label="Hard Edge / Logo mode"
						title="Snaps mid-alpha edges for logos and graphics — keep off for hair and portraits"
						checked={refinement.hardEdgeLogo}
						disabled={controlsDisabled}
						onChange={(hardEdgeLogo) => onRefinementChange({ hardEdgeLogo })}
					/>
					<ToggleRow
						label="Shared Matting (coarse masks)"
						title="Legacy 3-sample color heuristic for coarse masks (auto-bypassed on Ultra AI so neural hair mattes stay sharp)"
						checked={refinement.useSharedMatting}
						disabled={controlsDisabled}
						onChange={(useSharedMatting) => onRefinementChange({ useSharedMatting })}
					/>
					{!isLocalZeroMb && (
						<ToggleRow
							label="Low-light pre-enhance (re-run AI)"
							title="Denoise + CLAHE for dark or noisy photos only — blurs thin hair strands on well-lit portraits"
							checked={refinement.enablePreProcess}
							disabled={disabled}
							onChange={(enablePreProcess) =>
								onRefinementChange({ enablePreProcess })
							}
						/>
					)}
				</div>
				{(effectiveMode === 'birefnet_lite' || effectiveMode === 'studio') &&
					(refinement.featherRadius > 0 ||
						refinement.hardEdgeLogo ||
						refinement.enablePreProcess) && (
						<p className="border-warning/30 bg-warning/10 text-warning rounded-lg border px-2.5 py-1.5 text-[11px] leading-snug">
							For sharpest hair on Ultra AI / Studio Mix, keep Edge smooth at 0px and
							turn off Hard Edge and Low-light pre-enhance.
						</p>
					)}
			</div>

			<div className="border-border/70 space-y-3 border-t pt-4">
				<div className="flex items-center justify-between gap-2">
					<span className="text-secondary text-xs font-medium">Touch-Up Tools</span>
					<div className="flex items-center gap-1.5">
						<button
							type="button"
							disabled={controlsDisabled || !canUndoLocks}
							onClick={onUndoLocks}
							className="text-muted hover:text-foreground border-border min-h-10 rounded-md border px-2.5 py-1 text-[11px] transition-colors hover:bg-white/5 disabled:opacity-40 sm:min-h-8 sm:px-2"
						>
							Undo
						</button>
						<button
							type="button"
							disabled={controlsDisabled || !hasLocks}
							onClick={onResetLocks}
							className="text-muted hover:text-foreground border-border min-h-10 rounded-md border px-2.5 py-1 text-[11px] transition-colors hover:bg-white/5 disabled:opacity-40 sm:min-h-8 sm:px-2"
						>
							Reset
						</button>
					</div>
				</div>

				<div
					className="grid grid-cols-4 gap-1 rounded-lg bg-white/5 p-0.5"
					role="group"
					aria-label="Touch-up tool"
				>
					{TOOL_OPTIONS.map((tool) => (
						<button
							type="button"
							key={tool.id}
							disabled={tool.id !== 'none' && controlsDisabled}
							onClick={() => onToolChange(tool.id)}
							aria-pressed={activeTool === tool.id}
							title={tool.title}
							className={`min-h-10 rounded-md border px-2 py-1.5 text-xs font-medium transition-colors disabled:opacity-40 sm:min-h-8 ${
								activeTool === tool.id
									? 'bg-accent/15 text-accent-text border-accent/30'
									: 'text-muted hover:text-foreground border-transparent'
							}`}
						>
							{tool.label}
						</button>
					))}
				</div>

				{(activeTool === 'keep' || activeTool === 'erase') && (
					<SliderRow
						label="Brush radius"
						valueLabel={`${brushSize}px`}
						min={4}
						max={80}
						step={2}
						value={brushSize}
						onChange={onBrushSizeChange}
					/>
				)}

				{activeTool === 'wand' && (
					<div className="space-y-2">
						<SliderRow
							label="Wand tolerance"
							valueLabel={`${Math.round(wand.tolerance)} ΔE`}
							min={4}
							max={60}
							value={wand.tolerance}
							onChange={(tolerance) => onWandChange({ tolerance })}
						/>
						<ToggleRow
							label="Contiguous region only"
							checked={wand.contiguous}
							onChange={(contiguous) => onWandChange({ contiguous })}
						/>
					</div>
				)}
			</div>
		</div>
	);
});
