'use client';

import { memo, useRef, useEffect, useCallback, useId } from 'react';
import type { CompressorConfig, MetadataPolicy } from '@/features/img-compressor/types';
import { ToggleSwitch } from '@/components/ToggleSwitch';
import { SegmentedButtons, type SegmentedOption } from '@/components/SegmentedButtons';
import { PngOptionsSection } from './PngOptionsSection';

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

const METADATA_OPTIONS: SegmentedOption<MetadataPolicy>[] = [
	{ value: 'strip-all', label: 'Strip all (private)' },
	{ value: 'keep-color-profile', label: 'Keep color profile' },
];

const TARGET_SIZE_PRESETS = [
	{ value: 0, label: 'Auto' },
	{ value: 50 * 1024, label: '50 KB' },
	{ value: 100 * 1024, label: '100 KB' },
	{ value: 200 * 1024, label: '200 KB' },
	{ value: 500 * 1024, label: '500 KB' },
	{ value: 1024 * 1024, label: '1 MB' },
	{ value: 2 * 1024 * 1024, label: '2 MB' },
] as const;

const MIN_SIZE_OPTIONS = [
	{ value: 0, label: 'No minimum' },
	{ value: 20 * 1024, label: '20 KB' },
	{ value: 40 * 1024, label: '40 KB' },
	{ value: 50 * 1024, label: '50 KB' },
	{ value: 100 * 1024, label: '100 KB' },
	{ value: 200 * 1024, label: '200 KB' },
] as const;

function formatTargetLabel(bytes: number): string {
	if (bytes <= 0) return 'Auto';
	if (bytes >= 1024 * 1024)
		return `${(bytes / (1024 * 1024)).toFixed(bytes % (1024 * 1024) === 0 ? 0 : 1)} MB`;
	return `${Math.round(bytes / 1024)} KB`;
}

export const CompressionControls = memo(function CompressionControls({
	config,
	onChange,
	onReset,
	disabled,
}: CompressionControlsProps) {
	const qualityId = useId();
	const maxDimensionId = useId();
	const optimizeStrengthId = useId();
	const targetMinId = useId();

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
		const next = { ...configRef.current, ...patch };
		if (next.targetSize > 0 && next.targetMinSize > next.targetSize) {
			next.targetMinSize = next.targetSize;
		}
		if (next.targetSize === 0 && patch.targetSize === 0) {
			next.targetMinSize = 0;
		}
		onChangeRef.current(next);
	}, []);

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

	useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

	const validMinOptions = MIN_SIZE_OPTIONS.filter(
		(opt) => opt.value === 0 || opt.value < config.targetSize,
	);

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
				{config.format !== 'png' && (
					<p className="text-muted mt-1.5 text-[11px] leading-relaxed">
						JPEG/WebP encode uses the browser encoder with Rust pre-opt &amp; metadata
						stripping. Native mozjpeg / jpegli / libwebp / libjxl WASM codecs are
						planned as optional lazy modules.
					</p>
				)}
			</div>

			{/* Quality slider (lossy formats when Target-KB is Auto) */}
			{config.format !== 'png' && (
				<div className={config.targetSize > 0 ? 'opacity-65' : ''}>
					<div className="mb-2 flex items-center justify-between">
						<label htmlFor={qualityId} className="text-foreground text-sm font-medium">
							Quality
						</label>
						<span className="text-accent-text font-mono text-sm">
							{config.targetSize > 0
								? 'Target-KB'
								: `${Math.round(config.quality * 100)}%`}
						</span>
					</div>
					<input
						id={qualityId}
						type="range"
						min={1}
						max={100}
						value={Math.round(config.quality * 100)}
						onChange={makeRangeHandler('quality', 100)}
						disabled={disabled || config.targetSize > 0}
						className="accent-accent w-full"
					/>
					<div className="text-muted mt-1 flex justify-between text-xs">
						<span>
							{config.targetSize > 0
								? 'Controlled by Target File Size'
								: 'Smaller file'}
						</span>
						{config.targetSize === 0 && <span>Higher quality</span>}
					</div>
				</div>
			)}

			{/* Target-KB budget presets (lossy formats) */}
			{config.format !== 'png' && (
				<div className="space-y-2.5">
					<div className="flex items-center justify-between">
						<span className="text-foreground text-sm font-medium">
							Target File Size
						</span>
						<span className="text-muted font-mono text-xs">
							{formatTargetLabel(config.targetSize)}
						</span>
					</div>
					<div
						className="flex flex-wrap gap-1.5"
						role="group"
						aria-label="Target file size presets"
					>
						{TARGET_SIZE_PRESETS.map((preset) => {
							const active = config.targetSize === preset.value;
							return (
								<button
									key={preset.value}
									type="button"
									onClick={() => update({ targetSize: preset.value })}
									disabled={disabled}
									aria-pressed={active}
									className={`min-h-9 rounded-lg border px-2.5 py-1.5 font-mono text-xs font-medium transition-colors disabled:opacity-50 ${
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

					{config.targetSize > 0 && validMinOptions.length > 1 && (
						<div className="flex items-center justify-between gap-2">
							<label htmlFor={targetMinId} className="text-muted text-xs">
								Optional minimum
							</label>
							<select
								id={targetMinId}
								value={config.targetMinSize}
								onChange={(e) => update({ targetMinSize: Number(e.target.value) })}
								disabled={disabled}
								className="bg-elevated border-border text-foreground min-h-9 rounded-lg border px-2 py-1 font-mono text-xs"
							>
								{validMinOptions.map((opt) => (
									<option key={opt.value} value={opt.value}>
										{opt.label}
									</option>
								))}
							</select>
						</div>
					)}
				</div>
			)}

			{/* PNG v2 controls */}
			{config.format === 'png' && (
				<PngOptionsSection
					config={config}
					onUpdate={update}
					onRangeChange={makeRangeHandler}
					disabled={disabled}
				/>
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

			{/* Metadata stripping policy */}
			<div>
				<span className="text-foreground mb-2 block text-sm font-medium">Metadata</span>
				<SegmentedButtons
					options={METADATA_OPTIONS}
					value={config.metadataPolicy}
					onChange={(policy) => update({ metadataPolicy: policy })}
					disabled={disabled}
				/>
				<p className="text-muted mt-1.5 text-[11px]">
					EXIF orientation is always applied before stripping GPS/camera tags.
				</p>
			</div>

			{/* Lossy WASM pre-optimization toggle */}
			{config.format !== 'png' && (
				<>
					<ToggleSwitch
						checked={config.enableWasmOptimize}
						onChange={(v) => update({ enableWasmOptimize: v })}
						label="WASM Optimization"
						description="Tile-gated bilateral pre-processing via Rust"
						disabled={disabled}
					/>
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
				</>
			)}

			{/* 5-scale MS-SSIM verification */}
			<ToggleSwitch
				checked={config.verifySsim}
				onChange={(v) => update({ verifySsim: v })}
				label="Quality Verification"
				description="Measure 5-scale MS-SSIM after compression"
				disabled={disabled}
			/>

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
