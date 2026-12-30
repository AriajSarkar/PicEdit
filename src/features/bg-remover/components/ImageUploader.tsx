'use client';

import { useCallback, memo } from 'react';
import { motion } from 'motion/react';
import { type ProcessingProgress } from '@/types';
import { FileUploader } from '@/components/FileUploader';

interface ImageUploaderProps {
	onImageSelect: (file: File) => void;
	disabled?: boolean;
	isProcessing?: boolean;
	progress?: ProcessingProgress;
}

const STAGE_LABELS: Record<string, string> = {
	preprocessing: 'Pre-processing',
	downloading: 'Downloading model',
	processing: 'AI inference',
	postprocessing: 'Post-processing',
};

const STAGE_COLORS: Record<string, string> = {
	preprocessing: 'from-amber-500 to-orange-500',
	downloading: 'from-blue-500 to-cyan-500',
	processing: 'from-indigo-500 to-purple-500',
	postprocessing: 'from-emerald-500 to-teal-500',
};

export const ImageUploader = memo(function ImageUploader({
	onImageSelect,
	disabled,
	isProcessing,
	progress,
}: ImageUploaderProps) {
	const handleFilesSelect = useCallback(
		(files: File[]) => {
			if (files[0]) onImageSelect(files[0]);
		},
		[onImageSelect],
	);

	return (
		<FileUploader
			onFilesSelect={handleFilesSelect}
			disabled={disabled || isProcessing}
			title="Drop your image here"
			subtitle="or click to browse"
			formats={['PNG', 'JPG', 'WebP']}
			minHeight="320px"
		>
			{isProcessing && progress ? (
				<div className="flex flex-col items-center px-8">
					<div className="bg-accent/20 mb-6 rounded-2xl p-4">
						<svg
							className="text-accent-text h-12 w-12 animate-pulse"
							fill="none"
							stroke="currentColor"
							viewBox="0 0 24 24"
						>
							<path
								strokeLinecap="round"
								strokeLinejoin="round"
								strokeWidth={1.5}
								d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
							/>
						</svg>
					</div>

					<div className="mb-4 w-72">
						<div className="text-muted mb-2 flex justify-between text-xs">
							<span>{STAGE_LABELS[progress.stage] ?? progress.stage}</span>
							<span>{progress.progress}%</span>
						</div>
						<div className="h-2 overflow-hidden rounded-full bg-white/10">
							<motion.div
								className={`h-full bg-linear-to-r ${STAGE_COLORS[progress.stage] ?? 'from-accent to-purple-500'}`}
								initial={{ width: 0 }}
								animate={{ width: `${progress.progress}%` }}
								transition={{ duration: 0.2 }}
							/>
						</div>
					</div>

					<p className="text-foreground/70 mb-1 text-sm">{progress.message}</p>
					{progress.stage === 'downloading' && (
						<p className="text-muted text-xs">First time only — model will be cached</p>
					)}
				</div>
			) : undefined}
		</FileUploader>
	);
});
