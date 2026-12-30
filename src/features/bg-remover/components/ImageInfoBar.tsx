'use client';

import { memo } from 'react';
import { formatBytes } from '@/lib/imageUtils';

interface ImageInfoBarProps {
	outputWidth: number;
	outputHeight: number;
	fileSize: number;
	fileName: string;
	estimatedSize: number;
	onNewImage: () => void;
}

export const ImageInfoBar = memo(function ImageInfoBar({
	outputWidth,
	outputHeight,
	fileSize,
	fileName,
	estimatedSize,
	onNewImage,
}: ImageInfoBarProps) {
	const compressionPercent =
		fileSize > 0 && estimatedSize < fileSize
			? Math.round((1 - estimatedSize / fileSize) * 100)
			: 0;

	return (
		<div className="bg-surface border-border flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3">
			<div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
				<span className="text-muted font-mono tabular-nums">
					{outputWidth} × {outputHeight}
				</span>
				<span className="h-3 w-px bg-white/10" aria-hidden="true" />
				<span className="text-secondary font-mono font-medium tabular-nums">
					{formatBytes(estimatedSize)}
				</span>
				{compressionPercent > 0 && (
					<span className="text-success font-medium tabular-nums">
						-{compressionPercent}%
					</span>
				)}
				{fileName && (
					<>
						<span className="h-3 w-px bg-white/10" aria-hidden="true" />
						<span className="text-muted max-w-37.5 truncate" title={fileName}>
							{fileName}
						</span>
					</>
				)}
			</div>

			<button
				type="button"
				onClick={onNewImage}
				className="bg-elevated border-border hover:border-border-light hover:bg-surface-hover text-foreground inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg border px-3.5 py-1.5 text-xs font-medium transition-colors sm:min-h-9"
			>
				<svg
					className="h-3.5 w-3.5"
					fill="none"
					stroke="currentColor"
					viewBox="0 0 24 24"
					aria-hidden="true"
				>
					<path
						strokeLinecap="round"
						strokeLinejoin="round"
						strokeWidth={2}
						d="M12 4v16m8-8H4"
					/>
				</svg>
				New Image
			</button>
		</div>
	);
});
