'use client';

import { memo, useRef, useEffect, useCallback } from 'react';
import type {
	ConverterConfig,
	ConvertOutputFormat,
	PdfPageSize,
	PdfFitMode,
	PdfOrientation,
	PdfDpi,
} from '@/img-converter/types';
import { FORMAT_INFO, ICO_SIZES } from '@/img-converter/types';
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
				<label className="block text-sm font-medium text-foreground mb-2">
					Output Format
				</label>
				<div className="grid grid-cols-2 min-[380px]:grid-cols-4 gap-2">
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
								className={`
									min-h-11 py-2 px-1.5 rounded-lg text-sm font-medium transition-all
									${
										isActive
											? 'bg-accent text-white shadow-lg shadow-accent/25'
											: 'bg-elevated text-muted hover:text-foreground border border-border'
									}
									disabled:opacity-50
								`}
							>
								<span className="block leading-tight">{info.label}</span>
								{info.needsWasm && (
									<span className="block text-[10px] opacity-60 mt-0.5 leading-none">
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
					<div className="flex items-center justify-between mb-1.5">
						<label htmlFor="conv-quality-range" className="text-sm font-medium text-foreground">
							Quality
						</label>
						<span className="text-sm text-accent font-mono tabular-nums">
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
							className="w-full accent-accent"
						/>
					</div>
					<div className="flex justify-between text-xs text-muted">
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
					<label className="block text-sm font-medium text-foreground mb-2">
						Background Color
					</label>
					<p className="text-xs text-muted mb-2">
						Replaces transparent areas when alpha is removed
					</p>
					<div className="flex flex-wrap items-center gap-2.5">
						<input
							type="color"
							aria-label="Pick background color"
							value={config.backgroundColor}
							onChange={(e) => update({ backgroundColor: e.target.value })}
							disabled={disabled}
							className="w-11 h-11 rounded-lg border border-border cursor-pointer bg-transparent shrink-0"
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
									className={`
										w-9 h-9 rounded-lg border-2 transition-all
										${
											config.backgroundColor === color
												? 'border-accent scale-105'
												: 'border-border hover:border-foreground/30'
										}
									`}
									style={{ backgroundColor: color }}
									title={color}
								/>
							))}
						</div>
						<span className="text-xs text-muted font-mono ml-auto">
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
					<label className="block text-sm font-medium text-foreground mb-2">
						ICO Sizes
					</label>
					<p className="text-xs text-muted mb-2">
						Select which resolutions to embed in the .ico file.
						All sizes are packed into one file &mdash; apps pick
						the best size automatically.
					</p>
					<div className="grid grid-cols-3 min-[400px]:grid-cols-4 gap-2">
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
									className={`
										min-h-11 py-2 px-1.5 rounded-lg text-xs sm:text-sm font-mono transition-all
										${
											selected
												? 'bg-accent/15 text-accent border border-accent/30'
												: 'bg-elevated text-muted border border-border hover:text-foreground'
										}
										disabled:opacity-50
									`}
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
							className="flex-1 min-w-0 min-h-11 px-3 py-2 rounded-lg text-sm font-mono
								bg-elevated border border-border text-foreground
								placeholder:text-muted focus:outline-none focus:border-accent/50
								disabled:opacity-50"
							onKeyDown={(e) => {
								if (e.key === 'Enter') {
									const val = parseInt((e.target as HTMLInputElement).value, 10);
									if (val >= 1 && val <= 1024 && !config.icoSizes.includes(val)) {
										update({
											icoSizes: [...config.icoSizes, val].sort((a, b) => a - b),
										});
										(e.target as HTMLInputElement).value = '';
									}
								}
							}}
						/>
						<span className="text-xs text-muted shrink-0">1–1024 px</span>
					</div>
					{/* Custom sizes display */}
					{config.icoSizes.some((s) => !(ICO_SIZES as readonly number[]).includes(s)) && (
						<div className="flex flex-wrap gap-1.5 mt-2">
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
										className="min-h-8 flex items-center gap-1 px-2.5 py-1 rounded text-xs font-mono
											bg-accent/10 text-accent border border-accent/20 hover:bg-accent/20
											disabled:opacity-50"
									>
										{size}×{size}
										<span className="text-accent/60">×</span>
									</button>
								))}
						</div>
					)}
					<p className="text-xs text-muted mt-2">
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
						<label className="block text-sm font-medium text-foreground mb-2">
							Resolution (DPI)
						</label>
						<p className="text-xs text-muted mb-2">
							Higher DPI = sharper image, larger file
						</p>
						<div className="grid grid-cols-2 min-[380px]:grid-cols-4 gap-2">
							{([72, 150, 300, 600] as PdfDpi[]).map((dpi) => {
								const isActive = config.pdfDpi === dpi;
								return (
									<button
										key={dpi}
										type="button"
										aria-pressed={isActive}
										onClick={() => update({ pdfDpi: dpi })}
										disabled={disabled}
										className={`
											min-h-11 py-2 px-2 rounded-lg text-sm font-mono transition-all
											${
												isActive
													? 'bg-accent/15 text-accent border border-accent/30'
													: 'bg-elevated text-muted border border-border hover:text-foreground'
											}
											disabled:opacity-50
										`}
									>
										{dpi}
									</button>
								);
							})}
						</div>
						<p className="text-xs text-muted mt-1.5">
							{config.pdfDpi === 72 && 'Screen quality — smallest file'}
							{config.pdfDpi === 150 && 'Balanced for digital sharing & messaging'}
							{config.pdfDpi === 300 && 'Print quality — recommended'}
							{config.pdfDpi === 600 && 'High-resolution print'}
						</p>
					</div>

					{/* Page Size */}
					<div>
						<label className="block text-sm font-medium text-foreground mb-2">
							Page Size
						</label>
						<div className="grid grid-cols-2 min-[380px]:grid-cols-3 gap-2">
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
										className={`
											min-h-11 py-2 px-2 rounded-lg text-sm transition-all
											${
												isActive
													? 'bg-accent/15 text-accent border border-accent/30'
													: 'bg-elevated text-muted border border-border hover:text-foreground'
											}
											disabled:opacity-50
										`}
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
							<label className="block text-sm font-medium text-foreground mb-2">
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
											className={`
												min-h-11 py-2 px-1 rounded-lg transition-all
												${
													isActive
														? 'bg-accent/15 text-accent border border-accent/30'
														: 'bg-elevated text-muted border border-border hover:text-foreground'
												}
												disabled:opacity-50
											`}
										>
											<span className="block text-xs sm:text-sm font-medium leading-tight">
												{label}
											</span>
											<span className="block text-[10px] opacity-60 mt-0.5 leading-none">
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
							<label className="block text-sm font-medium text-foreground mb-2">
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
											className={`
												min-h-11 py-2 px-1 rounded-lg text-xs sm:text-sm transition-all
												${
													isActive
														? 'bg-accent/15 text-accent border border-accent/30'
														: 'bg-elevated text-muted border border-border hover:text-foreground'
												}
												disabled:opacity-50
											`}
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
			<div className="px-3 py-2.5 rounded-lg bg-elevated border border-border">
				<div className="flex items-center gap-2 mb-1">
					<svg
						className="w-3.5 h-3.5 text-accent shrink-0"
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
					<span className="text-xs font-medium text-foreground">
						{currentFormat.label} Info
					</span>
				</div>
				<p className="text-xs text-muted leading-relaxed">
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
						'High-quality PDF with configurable DPI and page sizing. Supports standard page sizes (A4, Letter, A3, Legal) or pixel-perfect fit. Use "Create PDF" to merge 1 or more images, reorder pages, and Download or Share PDF directly.'}
				</p>
				{currentFormat.needsWasm && (
					<p className="text-xs text-accent/70 mt-1">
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
					className="w-full min-h-10 py-2 px-3 rounded-lg text-xs font-medium text-muted hover:text-foreground border border-border hover:border-border-light bg-elevated/60 hover:bg-elevated transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50"
				>
					<svg
						className="w-3.5 h-3.5"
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
