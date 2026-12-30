'use client';

import { memo, useRef, useEffect, useCallback, useId } from 'react';
import type { CompressorConfig } from '@/features/img-compressor/types';
import { ToggleSwitch } from '@/components/ToggleSwitch';
import { SegmentedButtons, type SegmentedOption } from '@/components/SegmentedButtons';

interface CompressionControlsProps {
	config: CompressorConfig;
	onChange: (config: CompressorConfig) => void;
	onReset?: () => void;
	disabled?: boolean;
}

const FORMAT_OPTIONS: SegmentedOption<'jpeg' | 'png' | 'webp'>[] = [
	{ value: 'jpeg', label: 'JPEG' },
	{ value: 'png', label: 'PNG' },
	{ value: 'webp', label: 'WebP' },
];

export const CompressionControls = memo(function CompressionControls({
	config,
	onChange,
	onReset,
	disabled,
}: CompressionControlsProps) {
	const qualityId = useId();
	const maxDimensionId = useId();
	const optimizeStrengthId = useId();
	const maxColorsId = useId();
	const targetSizeId = useId();

	// Ref-based stable callback — avoids re-creating update() on every config/onChange change
	const configRef = useRef(config);
	useEffect(() => {
		configRef.current = config;
	}, [config]);
	const onChangeRef = useRef(onChange);
	useEffect(() => {
		onChangeRef.current = onChange;
	}, [onChange]);

	const update = useCallback((patch: Partial<CompressorConfig>) => {
		onChangeRef.current({ ...configRef.current, ...patch });
	}, []);

	// RAF-throttled range handler — prevents 200+ setState calls during slider drag
	const rafRef = useRef(0);
	const makeRangeHandler = useCallback(
		(key: keyof CompressorConfig, divisor = 1) =>
			(e: React.ChangeEvent<HTMLInputElement>) => {
				cancelAnimationFrame(rafRef.current);
				const raw = Number(e.target.value);
				rafRef.current = requestAnimationFrame(() => {
					update({
						[key]: divisor === 1 ? raw : raw / divisor,
					} as Partial<CompressorConfig>);
				});
			},
		[update],
	);

	// Cleanup RAF on unmount
	useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

	return (
		<div className="space-y-5">
			{/* Format selector */}
			<div>
				<span className="text-foreground mb-2 block text-sm font-medium">
					Output Format
				</span>
				<SegmentedButtons
					options={FORMAT_OPTIONS}
					value={config.format}
					onChange={(fmt) => update({ format: fmt })}
					disabled={disabled}
				/>
			</div>

			{/* Quality slider (not for PNG) */}
			{config.format !== 'png' && (
				<div>
					<div className="mb-2 flex items-center justify-between">
						<label htmlFor={qualityId} className="text-foreground text-sm font-medium">
							Quality
						</label>
						<span className="text-accent-text font-mono text-sm">
							{Math.round(config.quality * 100)}%
						</span>
					</div>
					<input
						id={qualityId}
						type="range"
						min={1}
						max={100}
						value={Math.round(config.quality * 100)}
						onChange={makeRangeHandler('quality', 100)}
						disabled={disabled}
						className="accent-accent w-full"
					/>
					<div className="text-muted mt-1 flex justify-between text-xs">
						<span>Smaller file</span>
						<span>Higher quality</span>
					</div>
				</div>
			)}

			{/* Max Dimension */}
			<div>
				<div className="mb-2 flex items-center justify-between">
					<label htmlFor={maxDimensionId} className="text-foreground text-sm font-medium">
						Max Dimension
					</label>
					<span className="text-muted font-mono text-sm">
						{config.maxDimension > 0 ? `${config.maxDimension}px` : 'Original'}
					</span>
				</div>
				<select
					id={maxDimensionId}
					value={config.maxDimension}
					onChange={(e) => update({ maxDimension: Number(e.target.value) })}
					disabled={disabled}
					className="bg-elevated border-border text-foreground min-h-11 w-full rounded-lg border p-3 text-sm sm:min-h-0 sm:p-2"
				>
					<option value={0}>Original size</option>
					<option value={3840}>4K (3840px)</option>
					<option value={1920}>Full HD (1920px)</option>
					<option value={1280}>HD (1280px)</option>
					<option value={800}>Web (800px)</option>
					<option value={400}>Thumbnail (400px)</option>
				</select>
			</div>

			{/* WASM optimization toggle */}
			<ToggleSwitch
				checked={config.enableWasmOptimize}
				onChange={(v) => update({ enableWasmOptimize: v })}
				label="WASM Optimization"
				description="Perceptual pre-processing via Rust"
				disabled={disabled}
			/>

			{/* Optimization strength */}
			{config.enableWasmOptimize && (
				<div>
					<div className="mb-2 flex items-center justify-between">
						<label
							htmlFor={optimizeStrengthId}
							className="text-foreground text-sm font-medium"
						>
							Optimization Strength
						</label>
						<span className="text-accent-text font-mono text-sm">
							{Math.round(config.optimizeStrength * 100)}%
						</span>
					</div>
					<input
						id={optimizeStrengthId}
						type="range"
						min={0}
						max={100}
						value={Math.round(config.optimizeStrength * 100)}
						onChange={makeRangeHandler('optimizeStrength', 100)}
						disabled={disabled}
						className="accent-accent w-full"
					/>
				</div>
			)}

			{/* PNG quantization */}
			{config.format === 'png' && (
				<div>
					<div className="mb-2 flex items-center justify-between">
						<label
							htmlFor={maxColorsId}
							className="text-foreground text-sm font-medium"
						>
							Color Quantization
						</label>
						<span className="text-muted font-mono text-sm">
							{config.maxColors > 0 ? `${config.maxColors} colors` : 'Off'}
						</span>
					</div>
					<select
						id={maxColorsId}
						value={config.maxColors}
						onChange={(e) => update({ maxColors: Number(e.target.value) })}
						disabled={disabled}
						className="bg-elevated border-border text-foreground min-h-11 w-full rounded-lg border p-3 text-sm sm:min-h-0 sm:p-2"
					>
						<option value={0}>Disabled (lossless)</option>
						<option value={256}>256 colors</option>
						<option value={128}>128 colors</option>
						<option value={64}>64 colors</option>
						<option value={32}>32 colors</option>
					</select>
				</div>
			)}

			{/* Target file size */}
			{config.format !== 'png' && (
				<div>
					<div className="mb-2 flex items-center justify-between">
						<label
							htmlFor={targetSizeId}
							className="text-foreground text-sm font-medium"
						>
							Target File Size
						</label>
						<span className="text-muted font-mono text-sm">
							{config.targetSize > 0
								? config.targetSize >= 1024 * 1024
									? `${(config.targetSize / (1024 * 1024)).toFixed(1)} MB`
									: `${Math.round(config.targetSize / 1024)} KB`
								: 'Auto'}
						</span>
					</div>
					<select
						id={targetSizeId}
						value={config.targetSize}
						onChange={(e) => update({ targetSize: Number(e.target.value) })}
						disabled={disabled}
						className="bg-elevated border-border text-foreground min-h-11 w-full rounded-lg border p-3 text-sm sm:min-h-0 sm:p-2"
					>
						<option value={0}>Auto (use quality slider)</option>
						<option value={50 * 1024}>50 KB</option>
						<option value={100 * 1024}>100 KB</option>
						<option value={200 * 1024}>200 KB</option>
						<option value={500 * 1024}>500 KB</option>
						<option value={1024 * 1024}>1 MB</option>
						<option value={2 * 1024 * 1024}>2 MB</option>
					</select>
				</div>
			)}

			{/* SSIM verification */}
			{config.enableWasmOptimize && (
				<ToggleSwitch
					checked={config.verifySsim}
					onChange={(v) => update({ verifySsim: v })}
					label="Quality Verification"
					description="Calculate SSIM after compression"
					disabled={disabled}
				/>
			)}

			{/* Reset defaults */}
			{onReset && (
				<div className="border-border border-t pt-2">
					<button
						type="button"
						onClick={onReset}
						disabled={disabled}
						aria-label="Reset compression settings to defaults"
						className="text-muted hover:text-foreground hover:border-border flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg border border-transparent px-3 py-1.5 text-xs transition-colors hover:bg-white/5 disabled:opacity-50 sm:min-h-9"
					>
						<svg
							className="h-3.5 w-3.5"
							fill="none"
							viewBox="0 0 24 24"
							stroke="currentColor"
							strokeWidth={2}
							aria-hidden="true"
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
