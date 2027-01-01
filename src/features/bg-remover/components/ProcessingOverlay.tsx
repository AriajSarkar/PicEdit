'use client';

import { memo, useSyncExternalStore } from 'react';
import { motion } from 'motion/react';
import { formatBytes, formatSpeed } from '@/lib/imageUtils';
import { formatDownloadEta } from '@/features/bg-remover/lib/bgRemoverUtils';
import type { ProcessingProgressStore } from '@/features/bg-remover/hooks/useBackgroundRemoval';
import type { ModelExecutionProvider } from '@/features/bg-remover/lib/modelRegistry';

interface ProcessingOverlayProps {
	progressStore: ProcessingProgressStore;
	executionProvider?: ModelExecutionProvider | null;
	onCancel?: () => void;
}

const PIPELINE_STAGES = [
	{ key: 'preprocessing', shortLabel: 'Prep', label: 'Pre-processing', weight: 10 },
	{ key: 'downloading', shortLabel: 'Download', label: 'Downloading model', weight: 30 },
	{ key: 'processing', shortLabel: 'AI', label: 'AI inference', weight: 45 },
	{ key: 'postprocessing', shortLabel: 'Refine', label: 'Refining edges', weight: 15 },
] as const;

const STAGE_LABEL_MAP: Record<string, string> = {
	preprocessing: 'Pre-processing',
	downloading: 'Downloading model',
	processing: 'AI inference',
	postprocessing: 'Refining edges',
	complete: 'Complete',
	error: 'Error',
};

function getOverallProgress(stage: string, stageProgress: number): number {
	const clamped = Math.max(0, Math.min(100, stageProgress));
	let accumulated = 0;
	for (const s of PIPELINE_STAGES) {
		if (s.key === stage) {
			return Math.round(accumulated + (clamped / 100) * s.weight);
		}
		accumulated += s.weight;
	}
	return stage === 'error' ? 0 : 100;
}

function formatElapsed(ms: number | undefined): string {
	if (!ms || ms < 1000) return '';
	const sec = Math.floor(ms / 1000);
	if (sec < 60) return `${sec}s`;
	return `${Math.floor(sec / 60)}m ${sec % 60}s`;
}

const ProgressBody = memo(function ProgressBody({
	progressStore,
	executionProvider = null,
	onCancel,
}: ProcessingOverlayProps) {
	const progress = useSyncExternalStore(
		progressStore.subscribe,
		progressStore.getSnapshot,
		progressStore.getSnapshot,
	);
	const stageIdx = PIPELINE_STAGES.findIndex((s) => s.key === progress.stage);
	const stagePct = Math.max(0, Math.min(100, progress.progress));
	const overall = getOverallProgress(progress.stage, stagePct);
	const elapsed = formatElapsed(progress.elapsed);
	const stageLabel = STAGE_LABEL_MAP[progress.stage] ?? 'Processing';
	const hasBytes =
		progress.stage === 'downloading' &&
		typeof progress.bytesTotal === 'number' &&
		progress.bytesTotal > 0;
	const bytesLoaded = progress.bytesLoaded ?? 0;
	const bytesTotal = progress.bytesTotal ?? 0;
	const speed = progress.speed ?? 0;
	const eta = hasBytes ? formatDownloadEta(bytesTotal - bytesLoaded, speed) : '';

	const barFillClass =
		progress.stage === 'error'
			? 'bg-error'
			: progress.stage === 'complete'
				? 'bg-success'
				: 'from-accent to-accent-text bg-linear-to-r';

	return (
		<div className="bg-surface border-border w-full max-w-sm rounded-2xl border p-5 shadow-2xl">
			{/* Overall progress */}
			<div className="text-muted mb-2 flex items-center justify-between text-[11px] font-medium tracking-wider uppercase">
				<span>Overall</span>
				<span className="text-secondary font-mono tabular-nums">{overall}%</span>
			</div>
			<div className="mb-4 h-1 overflow-hidden rounded-full bg-white/10">
				<div
					className="bg-accent-text/70 h-full origin-left rounded-full transition-transform duration-200 ease-out"
					style={{ transform: `scaleX(${overall / 100})` }}
				/>
			</div>

			{/* Stage steps: Prep · Download · AI · Refine */}
			<div className="mb-5 grid grid-cols-4 gap-1.5" aria-label="Processing stages">
				{PIPELINE_STAGES.map((s, i) => {
					const isActive = s.key === progress.stage;
					const isDone = stageIdx !== -1 ? i < stageIdx : progress.stage === 'complete';
					return (
						<div key={s.key} className="flex flex-col items-center gap-1.5">
							<div
								className={`h-1 w-full rounded-full transition-colors duration-200 ${
									isDone
										? 'bg-foreground/35'
										: isActive
											? 'bg-accent'
											: 'bg-white/10'
								}`}
							/>
							<span
								className={`text-[10px] font-medium transition-colors ${
									isActive
										? 'text-accent-text'
										: isDone
											? 'text-secondary'
											: 'text-muted'
								}`}
							>
								{s.shortLabel}
							</span>
						</div>
					);
				})}
			</div>

			{/* Active stage header */}
			<div className="mb-2 flex flex-wrap items-center justify-between gap-2">
				<div className="flex flex-wrap items-center gap-2">
					<span className="text-foreground text-sm font-semibold">{stageLabel}</span>
					{executionProvider &&
						(progress.stage === 'processing' ||
							progress.stage === 'postprocessing') && (
							<span
								className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
									executionProvider === 'webgpu'
										? 'border-success/30 bg-success-soft text-success'
										: 'border-border bg-elevated text-secondary'
								}`}
							>
								{executionProvider === 'webgpu' ? 'WebGPU' : 'CPU WASM'}
							</span>
						)}
				</div>
				<span className="text-accent-text font-mono text-sm font-semibold tabular-nums">
					{stagePct}%
				</span>
			</div>

			{/* Active stage bar (GPU-composited scaleX) */}
			<div className="mb-3 h-2 overflow-hidden rounded-full bg-white/10">
				<div
					className={`h-full origin-left rounded-full transition-transform duration-150 ease-out ${barFillClass}`}
					style={{ transform: `scaleX(${stagePct / 100})` }}
				/>
			</div>

			{/* Live download telemetry or stage status message */}
			{hasBytes ? (
				<div className="space-y-1">
					<div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 font-mono text-xs tabular-nums">
						<span className="text-foreground font-medium">
							{formatBytes(bytesLoaded)} / {formatBytes(bytesTotal)}
						</span>
						<span className="text-secondary">
							{speed > 0 ? formatSpeed(speed) : 'Connecting…'}
						</span>
					</div>
					<div className="text-muted flex items-center justify-between gap-2 text-[11px]">
						<span className="font-mono tabular-nums">
							{eta || (elapsed ? `${elapsed} elapsed` : 'Caching locally')}
						</span>
						{eta && elapsed && (
							<span className="font-mono tabular-nums">{elapsed} elapsed</span>
						)}
					</div>
					<p className="text-muted pt-1 text-[11px]">
						First time only — model is cached locally in your browser.
					</p>
				</div>
			) : (
				<div className="space-y-1">
					<p className="text-secondary text-xs leading-relaxed">{progress.message}</p>
					{elapsed && (
						<p className="text-muted font-mono text-[11px] tabular-nums">
							{elapsed} elapsed
						</p>
					)}
				</div>
			)}

			{onCancel && (
				<button
					type="button"
					onClick={onCancel}
					className="border-error/30 bg-error-soft text-error hover:bg-error/20 mt-4 min-h-10 w-full rounded-lg border px-4 py-2 text-xs font-medium transition-colors"
				>
					Cancel Processing
				</button>
			)}
		</div>
	);
});

export const ProcessingOverlay = memo(function ProcessingOverlay(props: ProcessingOverlayProps) {
	return (
		<motion.div
			initial={{ opacity: 0 }}
			animate={{ opacity: 1 }}
			exit={{ opacity: 0 }}
			transition={{ duration: 0.15 }}
			className="absolute inset-0 z-20 flex items-center justify-center rounded-2xl bg-black/78 p-4"
			role="status"
			aria-live="polite"
		>
			<ProgressBody {...props} />
		</motion.div>
	);
});
