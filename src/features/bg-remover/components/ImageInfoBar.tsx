'use client';

import { type ImageInfo, type EditorState } from '@/types';
import { formatBytes } from '@/lib/imageUtils';
// shared utility, now at @/lib/imageUtils

interface ImageInfoBarProps {
	imageInfo: ImageInfo;
	state: EditorState;
	estimatedSize: number;
	onNewImage: () => void;
}

export function ImageInfoBar({ imageInfo, state, estimatedSize, onNewImage }: ImageInfoBarProps) {
	const outputWidth = state.compressionEnabled
		? Math.round((state.width || state.originalWidth) * state.compressionScale)
		: state.width || state.originalWidth;

	const outputHeight = state.compressionEnabled
		? Math.round((state.height || state.originalHeight) * state.compressionScale)
		: state.height || state.originalHeight;

	const compressionPercent =
		imageInfo.fileSize > 0 && estimatedSize < imageInfo.fileSize
			? Math.round((1 - estimatedSize / imageInfo.fileSize) * 100)
			: 0;

	return (
		<div className="bg-surface border-border flex items-center justify-between border-t px-4 py-3">
			<div className="flex items-center gap-4 text-xs">
				<span className="text-muted font-mono">
					{outputWidth} × {outputHeight}
				</span>
				<span className="h-3 w-px bg-white/10" />
				<span className="text-secondary font-mono font-medium">
					{formatBytes(estimatedSize)}
				</span>
				{compressionPercent > 0 && (
					<span className="font-medium text-emerald-400">-{compressionPercent}%</span>
				)}
				{imageInfo.fileName && (
					<>
						<span className="h-3 w-px bg-white/10" />
						<span className="text-muted max-w-37.5 truncate">{imageInfo.fileName}</span>
					</>
				)}
			</div>

			{/* Prominent New Image Button */}
			<button
				onClick={onNewImage}
				className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/10 px-4 py-2 text-sm font-medium text-white transition-all hover:bg-white/20"
			>
				<svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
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
}
