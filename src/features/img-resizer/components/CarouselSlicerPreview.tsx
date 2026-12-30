'use client';

import { memo, useState } from 'react';
import { ShareButton } from '@/components/ShareButton';
import type { CarouselSliceOutput, ResizerConfig } from '@/features/img-resizer/types';
import { findPreset } from '@/features/img-resizer/lib/resizeUtils';
import { formatBytes } from '@/lib/imageUtils';

interface CarouselSlicerPreviewProps {
	config: ResizerConfig;
	sourceFilename: string;
	outputs: CarouselSliceOutput[];
	busy: boolean;
	progress: { stage: string; percent: number };
	error: string | null;
	onGenerate: () => void;
	onDownloadZip: () => void;
	onShare: () => void;
}

export const CarouselSlicerPreview = memo(function CarouselSlicerPreview({
	config,
	sourceFilename,
	outputs,
	busy,
	progress,
	error,
	onGenerate,
	onDownloadZip,
	onShare,
}: CarouselSlicerPreviewProps) {
	const [gridPeek, setGridPeek] = useState(true);
	const preset = findPreset(config.carouselPresetId) ?? findPreset('ig-feed-34');

	return (
		<section className="glass-panel space-y-4 p-4 sm:p-5">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="min-w-0">
					<h2 className="text-foreground text-sm font-medium">
						Seamless Carousel Slicer ({config.carouselSlides} slides)
					</h2>
					<p className="text-muted truncate text-xs">
						{sourceFilename} · {preset?.width ?? 1080}×{preset?.height ?? 1440} per
						slide (zero-gap adjacent slices)
					</p>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					<button
						type="button"
						onClick={() => setGridPeek((v) => !v)}
						aria-pressed={gridPeek}
						className={`min-h-10 rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
							gridPeek
								? 'bg-accent/10 border-accent/30 text-accent-text'
								: 'bg-background border-border text-muted hover:text-foreground'
						}`}
					>
						3:4 Grid Peek
					</button>
					<button
						type="button"
						onClick={onGenerate}
						disabled={busy}
						className="btn-primary min-h-10 px-4 py-2 text-xs font-medium disabled:opacity-50"
					>
						{busy ? `${progress.percent}%…` : `Slice into ${config.carouselSlides}`}
					</button>
					{outputs.length > 0 && (
						<>
							<button
								type="button"
								onClick={onDownloadZip}
								className="btn-secondary min-h-10 px-3 py-2 text-xs font-medium"
							>
								Download ZIP
							</button>
							<ShareButton
								onClick={onShare}
								label="Share Slides"
								variant="secondary"
								fullWidth={false}
								size="sm"
							/>
						</>
					)}
				</div>
			</div>

			{busy && (
				<div className="space-y-1">
					<div className="text-muted flex justify-between text-[11px]">
						<span>{progress.stage}</span>
						<span className="font-mono">{progress.percent}%</span>
					</div>
					<div className="h-1.5 w-full overflow-hidden rounded-full bg-white/5">
						<div
							className="bg-accent h-full rounded-full transition-all"
							style={{ width: `${progress.percent}%` }}
						/>
					</div>
				</div>
			)}

			{error && <p className="text-xs text-red-400">{error}</p>}

			{outputs.length > 0 && (
				<div className="flex gap-0.5 overflow-x-auto pb-2">
					{outputs.map((slice) => (
						<div
							key={slice.index}
							className="bg-elevated border-border relative w-36 shrink-0 overflow-hidden rounded border sm:w-44"
						>
							<div className="relative">
								<img
									src={slice.url}
									alt={`Slide ${slice.index} of ${slice.total}`}
									className="block w-full object-cover"
								/>
								{gridPeek && slice.index === 1 && (
									<div
										className="border-accent-text pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 border-y border-dashed"
										style={{ aspectRatio: '3 / 4' }}
									/>
								)}
							</div>
							<div className="text-muted flex items-center justify-between px-2 py-1 font-mono text-[10px]">
								<span className="text-accent-text">
									{String(slice.index).padStart(2, '0')}/{slice.total}
								</span>
								<span>{formatBytes(slice.newSize)}</span>
							</div>
						</div>
					))}
				</div>
			)}
		</section>
	);
});
