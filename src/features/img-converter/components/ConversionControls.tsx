'use client';

import { memo, useRef, useEffect, useCallback } from 'react';
import type {
	ConverterConfig,
	ConvertOutputFormat,
	PdfPageSize,
	PdfFitMode,
	PdfOrientation,
	PdfDpi,
} from '@/features/img-converter/types';
import { FORMAT_INFO, ICO_SIZES } from '@/features/img-converter/types';
import { ToggleSwitch } from '@/components/ToggleSwitch';

interface ConversionControlsProps {
	config: ConverterConfig;
	onChange: (config: ConverterConfig) => void;
	onReset?: () => void;
	disabled?: boolean;
}

export const ConversionControls = memo(function ConversionControls({
	config,
	onChange,
	onReset,
	disabled,
}: ConversionControlsProps) {
	// Ref-based stable callback — prevents child re-renders
	const configRef = useRef(config);
	useEffect(() => {
		configRef.current = config;
	}, [config]);
	const onChangeRef = useRef(onChange);
	useEffect(() => {
		onChangeRef.current = onChange;
	}, [onChange]);

	const update = useCallback((patch: Partial<ConverterConfig>) => {
		onChangeRef.current({ ...configRef.current, ...patch });
	}, []);

	// RAF-throttled range handler
	const rafRef = useRef(0);
	const handleQualityChange = useCallback(
		(e: React.ChangeEvent<HTMLInputElement>) => {
			cancelAnimationFrame(rafRef.current);
			const raw = Number(e.target.value);
			rafRef.current = requestAnimationFrame(() => {
				update({ quality: raw / 100 });
			});
		},
		[update],
	);
	useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

	const currentFormat = FORMAT_INFO[config.outputFormat];

	return (
		<div className="space-y-5">
			{/* Output format selector */}
			<div>
				<label className="text-foreground mb-2 block text-sm font-medium">
					Output Format
				</label>
				<div className="grid grid-cols-2 gap-2 min-[380px]:grid-cols-4">
					{(Object.keys(FORMAT_INFO) as ConvertOutputFormat[]).map((fmt) => {
						const info = FORMAT_INFO[fmt];
						const isActive = config.outputFormat === fmt;
						return (
							<button
								key={fmt}
								type="button"
								aria-pressed={isActive}
								onClick={() => update({ outputFormat: fmt })}
								disabled={disabled}
								className={`min-h-11 rounded-lg px-1.5 py-2 text-sm font-medium transition-all ${
									isActive
										? 'bg-accent shadow-accent/25 text-white shadow-lg'
										: 'bg-elevated text-muted hover:text-foreground border-border border'
								} disabled:opacity-50`}
							>
								<span className="block leading-tight">{info.label}</span>
								{info.needsWasm && (
									<span className="mt-0.5 block text-[10px] leading-none opacity-60">
										WASM
									</span>
								)}
							</button>
						);
					})}
				</div>
			</div>

			{/* Quality slider (JPEG / WebP / AVIF / PDF) */}
			{currentFormat.supportsQuality && (
				<div>
					<div className="mb-1.5 flex items-center justify-between">
						<label
							htmlFor="conv-quality-range"
							className="text-foreground text-sm font-medium"
						>
							Quality
						</label>
						<span className="text-accent-text font-mono text-sm tabular-nums">
							{Math.round(config.quality * 100)}%
						</span>
					</div>
					<div className="py-2">
						<input
							id="conv-quality-range"
							type="range"
							min={1}
							max={100}
							value={Math.round(config.quality * 100)}
							onChange={handleQualityChange}
							disabled={disabled}
							className="accent-accent w-full"
						/>
					</div>
					<div className="text-muted flex justify-between text-xs">
						<span>Smaller file</span>
						<span>Higher quality</span>
					</div>
				</div>
			)}

			{/* Transparency toggle */}
			{currentFormat.supportsAlpha && (
				<ToggleSwitch
					checked={config.preserveTransparency}
					onChange={(v) => update({ preserveTransparency: v })}
					label="Preserve Transparency"
					description="Keep alpha channel in output"
					disabled={disabled}
				/>
			)}

			{/* Background color picker */}
			{(!currentFormat.supportsAlpha || !config.preserveTransparency) && (
				<div>
					<label className="text-foreground mb-2 block text-sm font-medium">
						Background Color
					</label>
					<p className="text-muted mb-2 text-xs">
						Replaces transparent areas when alpha is removed
					</p>
					<div className="flex flex-wrap items-center gap-2.5">
						<input
							type="color"
							aria-label="Pick background color"
							value={config.backgroundColor}
							onChange={(e) => update({ backgroundColor: e.target.value })}
							disabled={disabled}
							className="border-border h-11 w-11 shrink-0 cursor-pointer rounded-lg border bg-transparent"
						/>
						<div className="flex flex-wrap gap-2">
							{['#ffffff', '#000000', '#f5f5f5', '#e0e0e0'].map((color) => (
								<button
									key={color}
									type="button"
									aria-label={`Set background color to ${color}`}
									aria-pressed={config.backgroundColor === color}
									onClick={() => update({ backgroundColor: color })}
									disabled={disabled}
									className={`h-9 w-9 rounded-lg border-2 transition-all ${
										config.backgroundColor === color
											? 'border-accent scale-105'
											: 'border-border hover:border-foreground/30'
									} `}
									style={{ backgroundColor: color }}
									title={color}
								/>
							))}
						</div>
						<span className="text-muted ml-auto font-mono text-xs">
							{config.backgroundColor}
						</span>
					</div>
				</div>
			)}

			{/* Grayscale toggle */}
			<ToggleSwitch
				checked={config.grayscale}
				onChange={(v) => update({ grayscale: v })}
				label="Grayscale"
				description="BT.709 perceptual luminance"
				disabled={disabled}
			/>

			{/* ICO sizes multi-select */}
			{config.outputFormat === 'ico' && (
				<div>
					<label className="text-foreground mb-2 block text-sm font-medium">
						ICO Sizes
					</label>
					<p className="text-muted mb-2 text-xs">
						Select which resolutions to embed in the .ico file. All sizes are packed
						into one file &mdash; apps pick the best size automatically.
					</p>
					<div className="grid grid-cols-3 gap-2 min-[400px]:grid-cols-4">
						{ICO_SIZES.map((size) => {
							const selected = config.icoSizes.includes(size);
							return (
								<button
									key={size}
									type="button"
									aria-pressed={selected}
									onClick={() => {
										const next = selected
											? config.icoSizes.filter((s) => s !== size)
											: [...config.icoSizes, size].sort((a, b) => a - b);
										// Ensure at least one size is always selected
										if (next.length > 0) update({ icoSizes: next });
									}}
									disabled={disabled}
									className={`min-h-11 rounded-lg px-1.5 py-2 font-mono text-xs transition-all sm:text-sm ${
										selected
											? 'bg-accent-soft text-accent-text border-accent/30 border'
											: 'bg-elevated text-muted border-border hover:text-foreground border'
									} disabled:opacity-50`}
								>
									{size}×{size}
								</button>
							);
						})}
					</div>
					{/* Custom size input */}
					<div className="mt-3 flex items-center gap-2">
						<input
							type="number"
							inputMode="numeric"
							min={1}
							max={1024}
							placeholder="Custom size"
							aria-label="Custom ICO size in pixels"
							disabled={disabled}
							className="bg-elevated border-border text-foreground placeholder:text-muted focus:border-accent/50 min-h-11 min-w-0 flex-1 rounded-lg border px-3 py-2 font-mono text-sm focus:outline-none disabled:opacity-50"
							onKeyDown={(e) => {
								if (e.key === 'Enter') {
									const val = parseInt((e.target as HTMLInputElement).value, 10);
									if (val >= 1 && val <= 1024 && !config.icoSizes.includes(val)) {
										update({
											icoSizes: [...config.icoSizes, val].sort(
												(a, b) => a - b,
											),
										});
										(e.target as HTMLInputElement).value = '';
									}
								}
							}}
						/>
						<span className="text-muted shrink-0 text-xs">1–1024 px</span>
					</div>
					{/* Custom sizes display */}
					{config.icoSizes.some((s) => !(ICO_SIZES as readonly number[]).includes(s)) && (
						<div className="mt-2 flex flex-wrap gap-1.5">
							{config.icoSizes
								.filter((s) => !(ICO_SIZES as readonly number[]).includes(s))
								.map((size) => (
									<button
										key={size}
										type="button"
										aria-label={`Remove custom size ${size} by ${size}`}
										onClick={() => {
											const next = config.icoSizes.filter((s) => s !== size);
											if (next.length > 0) update({ icoSizes: next });
										}}
										disabled={disabled}
										className="bg-accent-soft text-accent-text border-accent/20 hover:bg-accent/20 flex min-h-8 items-center gap-1 rounded border px-2.5 py-1 font-mono text-xs disabled:opacity-50"
									>
										{size}×{size}
										<span className="text-accent-text/75">×</span>
									</button>
								))}
						</div>
					)}
					<p className="text-muted mt-2 text-xs">
						{config.icoSizes.length} size{config.icoSizes.length !== 1 ? 's' : ''}{' '}
						selected
						{config.icoSizes.some((s) => s > 256) && (
							<span className="text-info"> · Sizes &gt;256 use PNG embedding</span>
						)}
					</p>
				</div>
			)}

			{/* PDF settings */}
			{config.outputFormat === 'pdf' && (
				<div className="space-y-4">
					{/* DPI */}
					<div>
						<label className="text-foreground mb-2 block text-sm font-medium">
							Resolution (DPI)
						</label>
						<p className="text-muted mb-2 text-xs">
							Higher DPI = sharper image, larger file
						</p>
						<div className="grid grid-cols-2 gap-2 min-[380px]:grid-cols-4">
							{([72, 150, 300, 600] as PdfDpi[]).map((dpi) => {
								const isActive = config.pdfDpi === dpi;
								return (
									<button
										key={dpi}
										type="button"
										aria-pressed={isActive}
										onClick={() => update({ pdfDpi: dpi })}
										disabled={disabled}
										className={`min-h-11 rounded-lg px-2 py-2 font-mono text-sm transition-all ${
											isActive
												? 'bg-accent-soft text-accent-text border-accent/30 border'
												: 'bg-elevated text-muted border-border hover:text-foreground border'
										} disabled:opacity-50`}
									>
										{dpi}
									</button>
								);
							})}
						</div>
						<p className="text-muted mt-1.5 text-xs">
							{config.pdfDpi === 72 && 'Screen quality — smallest file'}
							{config.pdfDpi === 150 && 'Balanced for digital sharing & messaging'}
							{config.pdfDpi === 300 && 'Print quality — recommended'}
							{config.pdfDpi === 600 && 'High-resolution print'}
						</p>
					</div>

					{/* Page Size */}
					<div>
						<label className="text-foreground mb-2 block text-sm font-medium">
							Page Size
						</label>
						<div className="grid grid-cols-2 gap-2 min-[380px]:grid-cols-3">
							{(
								[
									{ value: 'fit', label: 'Fit Image' },
									{ value: 'a4', label: 'A4' },
									{ value: 'letter', label: 'Letter' },
									{ value: 'a3', label: 'A3' },
									{ value: 'legal', label: 'Legal' },
								] as { value: PdfPageSize; label: string }[]
							).map(({ value, label }) => {
								const isActive = config.pdfPageSize === value;
								return (
									<button
										key={value}
										type="button"
										aria-pressed={isActive}
										onClick={() => update({ pdfPageSize: value })}
										disabled={disabled}
										className={`min-h-11 rounded-lg px-2 py-2 text-sm transition-all ${
											isActive
												? 'bg-accent-soft text-accent-text border-accent/30 border'
												: 'bg-elevated text-muted border-border hover:text-foreground border'
										} disabled:opacity-50`}
									>
										{label}
									</button>
								);
							})}
						</div>
					</div>

					{/* Fit Mode (only when not "fit") */}
					{config.pdfPageSize !== 'fit' && (
						<div>
							<label className="text-foreground mb-2 block text-sm font-medium">
								Fit Mode
							</label>
							<div className="grid grid-cols-3 gap-1.5 sm:gap-2">
								{(
									[
										{ value: 'contain', label: 'Contain', desc: 'Fit inside' },
										{ value: 'fill', label: 'Fill', desc: 'Cover page' },
										{ value: 'stretch', label: 'Stretch', desc: 'Exact fit' },
									] as { value: PdfFitMode; label: string; desc: string }[]
								).map(({ value, label, desc }) => {
									const isActive = config.pdfFitMode === value;
									return (
										<button
											key={value}
											type="button"
											aria-pressed={isActive}
											onClick={() => update({ pdfFitMode: value })}
											disabled={disabled}
											className={`min-h-11 rounded-lg px-1 py-2 transition-all ${
												isActive
													? 'bg-accent-soft text-accent-text border-accent/30 border'
													: 'bg-elevated text-muted border-border hover:text-foreground border'
											} disabled:opacity-50`}
										>
											<span className="block text-xs leading-tight font-medium sm:text-sm">
												{label}
											</span>
											<span className="mt-0.5 block text-[10px] leading-none opacity-60">
												{desc}
											</span>
										</button>
									);
								})}
							</div>
						</div>
					)}

					{/* Orientation (only when not "fit") */}
					{config.pdfPageSize !== 'fit' && (
						<div>
							<label className="text-foreground mb-2 block text-sm font-medium">
								Orientation
							</label>
							<div className="grid grid-cols-3 gap-1.5 sm:gap-2">
								{(
									[
										{ value: 'auto', label: 'Auto' },
										{ value: 'portrait', label: 'Portrait' },
										{ value: 'landscape', label: 'Landscape' },
									] as { value: PdfOrientation; label: string }[]
								).map(({ value, label }) => {
									const isActive = config.pdfOrientation === value;
									return (
										<button
											key={value}
											type="button"
											aria-pressed={isActive}
											onClick={() => update({ pdfOrientation: value })}
											disabled={disabled}
											className={`min-h-11 rounded-lg px-1 py-2 text-xs transition-all sm:text-sm ${
												isActive
													? 'bg-accent-soft text-accent-text border-accent/30 border'
													: 'bg-elevated text-muted border-border hover:text-foreground border'
											} disabled:opacity-50`}
										>
											{label}
										</button>
									);
								})}
							</div>
						</div>
					)}
				</div>
			)}

			{/* Format info */}
			<div className="bg-elevated border-border rounded-lg border px-3 py-2.5">
				<div className="mb-1 flex items-center gap-2">
					<svg
						className="text-accent-text h-3.5 w-3.5 shrink-0"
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
							d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
						/>
					</svg>
					<span className="text-foreground text-xs font-medium">
						{currentFormat.label} Info
					</span>
				</div>
				<p className="text-muted text-xs leading-relaxed">
					{config.outputFormat === 'jpeg' &&
						'Lossy compression. Best for photos. No transparency support.'}
					{config.outputFormat === 'png' &&
						'Lossless compression. Supports transparency. Ideal for graphics & screenshots.'}
					{config.outputFormat === 'webp' &&
						'Modern format with excellent compression. Supports transparency & lossy/lossless.'}
					{config.outputFormat === 'bmp' &&
						'Uncompressed bitmap. Large files. Useful for legacy applications.'}
					{config.outputFormat === 'tiff' &&
						'Professional format with PackBits compression. Supports alpha channel.'}
					{config.outputFormat === 'ico' &&
						'Windows icon format. Embeds multiple resolutions in one file. Sizes ≤256px use BMP encoding, larger sizes use PNG embedding. Add custom sizes up to 1024px.'}
					{config.outputFormat === 'avif' &&
						'Next-gen format with superior compression. Supports transparency & lossy/lossless. Requires modern browser.'}
					{config.outputFormat === 'pdf' &&
						'High-quality PDF with configurable DPI and page sizing. Supports standard page sizes (A4, Letter, A3, Legal) or pixel-perfect fit. Use "Export & Share" to merge 1 or more images, reorder pages, and Share or Save PDF.'}
				</p>
				{currentFormat.needsWasm && (
					<p className="text-accent-text/85 mt-1 text-xs">
						Encoded by Rust WASM for maximum performance
					</p>
				)}
			</div>

			{/* Reset defaults */}
			{onReset && (
				<button
					type="button"
					onClick={onReset}
					disabled={disabled}
					aria-label="Reset conversion settings to defaults"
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
