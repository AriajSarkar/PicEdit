'use client';

import { useCallback, useSyncExternalStore, memo } from 'react';
import { FileUploader } from '@/components/FileUploader';
import { formatBytes, formatSpeed } from '@/lib/imageUtils';
import { formatDownloadEta } from '@/features/bg-remover/lib/bgRemoverUtils';
import type { ProcessingProgressStore } from '@/features/bg-remover/hooks/useBackgroundRemoval';

interface ImageUploaderProps {
	onImageSelect: (file: File) => void;
	onCancel?: () => void;
	disabled?: boolean;
	isProcessing?: boolean;
	progressStore: ProcessingProgressStore;
}

const STAGE_LABELS: Record<string, string> = {
	preprocessing: 'Pre-processing',
	downloading: 'Downloading model',
	processing: 'AI inference',
	postprocessing: 'Refining edges',
};

export const ImageUploader = memo(function ImageUploader({
	onImageSelect,
	onCancel,
	disabled,
	isProcessing,
	progressStore,
}: ImageUploaderProps) {
	const progress = useSyncExternalStore(
		progressStore.subscribe,
		progressStore.getSnapshot,
		progressStore.getSnapshot,
	);
	const handleFilesSelect = useCallback(
		(files: File[]) => {
			if (files[0]) onImageSelect(files[0]);
		},
		[onImageSelect],
	);

	const pct = progress ? Math.max(0, Math.min(100, progress.progress)) : 0;
	const hasBytes =
		progress?.stage === 'downloading' &&
		typeof progress.bytesTotal === 'number' &&
		progress.bytesTotal > 0;
	const bytesLoaded = progress?.bytesLoaded ?? 0;
	const bytesTotal = progress?.bytesTotal ?? 0;
	const speed = progress?.speed ?? 0;
	const eta = hasBytes ? formatDownloadEta(bytesTotal - bytesLoaded, speed) : '';

	return (
		<div className="relative">
			<FileUploader
				onFilesSelect={handleFilesSelect}
				disabled={disabled || isProcessing}
				title="Drop your image here"
				subtitle="or click to browse"
				formats={['PNG', 'JPG', 'WebP']}
				minHeight="320px"
			>
				{isProcessing && progress ? (
					<div
						className="flex flex-col items-center px-6"
						role="status"
						aria-live="polite"
					>
						<div className="bg-accent-soft mb-5 rounded-2xl p-4">
							<svg
								className="text-accent-text h-10 w-10 animate-pulse"
								fill="none"
								stroke="currentColor"
								viewBox="0 0 24 24"
								aria-hidden="true"
							>
								<path
									strokeLinecap="round"
									strokeLinejoin="round"
									strokeWidth={1.5}
									d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
								/>
							</svg>
						</div>

						<div className="mb-3 w-full max-w-xs">
							<div className="mb-2 flex items-baseline justify-between gap-2 text-xs">
								<span className="text-foreground font-semibold">
									{STAGE_LABELS[progress.stage] ?? progress.stage}
								</span>
								<span className="text-accent-text font-mono font-semibold tabular-nums">
									{pct}%
								</span>
							</div>
							<div className="h-2 overflow-hidden rounded-full bg-white/10">
								<div
									className="from-accent to-accent-text h-full origin-left rounded-full bg-linear-to-r transition-transform duration-150 ease-out"
									style={{ transform: `scaleX(${pct / 100})` }}
								/>
							</div>
						</div>

						{hasBytes ? (
							<div className="text-center">
								<p className="text-foreground font-mono text-xs font-medium tabular-nums">
									{formatBytes(bytesLoaded)} / {formatBytes(bytesTotal)}
									{speed > 0 ? ` · ${formatSpeed(speed)}` : ''}
									{eta ? ` · ${eta}` : ''}
								</p>
								<p className="text-muted mt-1 text-[11px]">
									First time only — model is cached locally
								</p>
							</div>
						) : (
							<p className="text-secondary text-center text-xs">{progress.message}</p>
						)}
					</div>
				) : undefined}
			</FileUploader>
			{isProcessing && onCancel && (
				<div className="mt-3 flex justify-center">
					<button
						type="button"
						onClick={onCancel}
						className="border-error/30 bg-error-soft text-error hover:bg-error/20 min-h-10 rounded-lg border px-4 py-2 text-xs font-medium transition-colors"
					>
						Cancel Processing
					</button>
				</div>
			)}
		</div>
	);
});
