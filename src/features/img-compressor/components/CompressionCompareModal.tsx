'use client';

import { memo, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import type { CompressionItem } from '@/features/img-compressor/hooks/useCompression';
import {
	DIFF_GAINS,
	PIXELATED_ZOOM_THRESHOLD,
	loadDiffPixelCache,
	renderDiffCacheToCanvas,
	type CompareViewMode,
	type DiffGain,
	type DiffPixelCache,
} from '@/features/img-compressor/lib/compareUtils';
import { CompareToolbar } from '@/features/img-compressor/components/CompareToolbar';
import { useCompareStage } from '@/features/img-compressor/components/useCompareStage';
import { formatBytes } from '@/lib/imageUtils';

interface CompressionCompareModalProps {
	item: CompressionItem | null;
	onClose: () => void;
}

const subscribeNoop = () => () => {};

function CompareDialogBody({
	item,
	beforeUrl,
	onClose,
}: {
	item: CompressionItem;
	beforeUrl: string | null;
	onClose: () => void;
}) {
	const result = item.result!;
	const [viewMode, setViewMode] = useState<CompareViewMode>('split');
	const [diffGain, setDiffGain] = useState<DiffGain>(4);
	const [diffState, setDiffState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
	const [diffMetrics, setDiffMetrics] = useState<{ mae: number; psnr: number | null } | null>(
		null,
	);
	const diffCacheRef = useRef<DiffPixelCache | null>(null);
	const diffGainRef = useRef<DiffGain>(diffGain);

	const { refs, handlers, transformRef, natSize, committedZoom, isFitActive } = useCompareStage({
		initialWidth: result.width,
		initialHeight: result.height,
		viewMode,
	});

	useEffect(() => {
		diffGainRef.current = diffGain;
	}, [diffGain]);

	useEffect(() => {
		if (viewMode !== 'diff') {
			diffCacheRef.current = null;
			setDiffState('idle');
			setDiffMetrics(null);
			return;
		}
		let cancelled = false;
		setDiffState('loading');
		const canvas = refs.diffCanvasRef.current;
		loadDiffPixelCache(item.file, result.blob, () => cancelled)
			.then((cache) => {
				const target = refs.diffCanvasRef.current;
				if (cancelled || !cache || !target) return;
				diffCacheRef.current = cache;
				const res = renderDiffCacheToCanvas(target, cache, diffGainRef.current);
				target.style.imageRendering =
					transformRef.current.scale >= PIXELATED_ZOOM_THRESHOLD ? 'pixelated' : 'auto';
				setDiffMetrics({ mae: res.mae, psnr: res.psnr });
				setDiffState('ready');
			})
			.catch(() => {
				if (!cancelled) setDiffState('error');
			});
		return () => {
			cancelled = true;
			diffCacheRef.current = null;
			if (canvas) {
				canvas.width = 0;
				canvas.height = 0;
			}
		};
	}, [viewMode, item.file, result.blob, refs.diffCanvasRef, transformRef]);

	useEffect(() => {
		const cache = diffCacheRef.current;
		const target = refs.diffCanvasRef.current;
		if (viewMode !== 'diff' || !cache || !target) return;
		const res = renderDiffCacheToCanvas(target, cache, diffGain);
		setDiffMetrics({ mae: res.mae, psnr: res.psnr });
	}, [diffGain, viewMode, refs.diffCanvasRef]);

	const metricLabel =
		result.msSsim && result.msSsim > 0
			? `MS-SSIM ${result.msSsim.toFixed(4)}`
			: result.ssim && result.ssim > 0
				? `SSIM ${result.ssim.toFixed(4)}`
				: null;
	const ratioPositive = result.compressionRatio >= 0;

	return (
		<motion.div
			key="compare-panel"
			role="dialog"
			aria-modal="true"
			aria-label={`Before and after comparison for ${item.file.name}`}
			initial={{ opacity: 0, scale: 0.97 }}
			animate={{ opacity: 1, scale: 1 }}
			exit={{ opacity: 0, scale: 0.97 }}
			transition={{ duration: 0.16 }}
			onClick={(e) => e.stopPropagation()}
			className="border-border bg-elevated flex max-h-[92dvh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border shadow-2xl"
		>
			<CompareToolbar
				fileName={item.file.name}
				viewMode={viewMode}
				onViewModeChange={setViewMode}
				onClose={onClose}
				committedZoom={committedZoom}
				isFitActive={isFitActive}
				zoomReadoutRef={refs.zoomReadoutRef}
				onResetFit={handlers.handleResetFit}
				onPresetZoom={handlers.handlePresetZoom}
				onStepZoom={handlers.handleStepZoom}
			/>

			<div
				ref={refs.stageRef}
				onPointerDown={handlers.handlePointerDown}
				onPointerMove={handlers.handlePointerMove}
				onPointerUp={handlers.handlePointerEnd}
				onPointerCancel={handlers.handlePointerEnd}
				onDoubleClick={handlers.handleDoubleClick}
				className="checkerboard bg-background relative h-[min(56dvh,540px)] min-h-[260px] w-full flex-1 cursor-ew-resize touch-none overflow-hidden select-none"
			>
				<div
					ref={refs.viewportRef}
					style={{
						width: natSize.w,
						height: natSize.h,
						transformOrigin: '0 0',
						willChange: 'transform',
					}}
					className="pointer-events-none absolute top-0 left-0"
				>
					{(viewMode === 'split' || viewMode === 'compressed') && (
						<img
							ref={refs.afterImgRef}
							src={result.dataUrl}
							alt={`Compressed ${item.file.name}`}
							draggable={false}
							className="pointer-events-none absolute inset-0 h-full w-full"
						/>
					)}
					{beforeUrl && (viewMode === 'split' || viewMode === 'original') && (
						<img
							ref={refs.beforeImgRef}
							src={beforeUrl}
							alt={`Original ${item.file.name}`}
							draggable={false}
							onLoad={handlers.handleOriginalLoad}
							className="pointer-events-none absolute inset-0 h-full w-full"
						/>
					)}
					<canvas
						ref={refs.diffCanvasRef}
						className={`pointer-events-none absolute inset-0 h-full w-full ${
							viewMode === 'diff' ? 'block' : 'hidden'
						}`}
					/>
				</div>

				{viewMode === 'split' && (
					<>
						<span
							aria-hidden="true"
							className="pointer-events-none absolute top-3 left-3 rounded-md bg-black/75 px-2 py-1 font-mono text-[11px] font-medium text-white"
						>
							Original
						</span>
						<span
							aria-hidden="true"
							className="pointer-events-none absolute top-3 right-3 rounded-md bg-black/75 px-2 py-1 font-mono text-[11px] font-medium text-white"
						>
							Compressed
						</span>
						<div
							ref={refs.splitOverlayRef}
							style={{ transform: 'translate3d(50%, 0, 0)' }}
							className="pointer-events-none absolute inset-0"
						>
							<div
								className="absolute inset-y-0 left-0 w-0.5 -translate-x-1/2 bg-white/90 shadow-lg"
								aria-hidden="true"
							/>
							<div
								ref={refs.sliderHandleRef}
								data-compare-handle
								role="slider"
								tabIndex={0}
								aria-label="Comparison split position"
								aria-valuemin={0}
								aria-valuemax={100}
								aria-valuenow={50}
								onKeyDown={handlers.handleSliderKeyDown}
								className="border-accent bg-elevated focus-visible:ring-accent-text pointer-events-auto absolute top-1/2 left-0 flex min-h-11 min-w-11 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize items-center justify-center rounded-full border-2 text-white shadow-xl focus-visible:ring-2 focus-visible:outline-none"
							>
								<svg
									className="h-4 w-4"
									fill="none"
									viewBox="0 0 24 24"
									stroke="currentColor"
									strokeWidth={2}
									aria-hidden="true"
								>
									<path
										strokeLinecap="round"
										strokeLinejoin="round"
										d="M9 8l-4 4 4 4m6-8l4 4-4 4"
									/>
								</svg>
							</div>
						</div>
					</>
				)}

				{(viewMode === 'original' || viewMode === 'compressed') && (
					<span
						aria-hidden="true"
						className="pointer-events-none absolute top-3 left-3 rounded-md bg-black/75 px-2 py-1 font-mono text-[11px] font-medium text-white"
					>
						{viewMode === 'original' ? 'Original' : 'Compressed'}
					</span>
				)}

				{viewMode === 'diff' && (
					<>
						<div
							data-diff-controls
							role="group"
							aria-label="Difference amplification"
							className="border-border absolute top-3 left-3 flex items-center gap-1 rounded-lg border bg-black/80 p-1 font-mono text-[11px] text-white"
						>
							<span className="px-1.5 text-white/85">Diff RGB</span>
							{DIFF_GAINS.map((g) => (
								<button
									key={g}
									type="button"
									aria-pressed={diffGain === g}
									onClick={() => setDiffGain(g)}
									className={`inline-flex min-h-10 items-center rounded px-2 font-mono text-xs transition-colors sm:min-h-7 ${
										diffGain === g
											? 'bg-accent text-white'
											: 'text-secondary hover:bg-white/10 hover:text-white'
									}`}
								>
									{g}×
								</button>
							))}
						</div>
						{diffState === 'loading' && (
							<div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/40 font-mono text-xs text-white">
								Computing diff heatmap…
							</div>
						)}
						{diffState === 'error' && (
							<div className="border-error/40 bg-elevated text-error absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-lg border px-3 py-2 text-xs">
								Could not compute pixel diff for this image.
							</div>
						)}
					</>
				)}
			</div>

			<div className="border-border bg-surface flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
				<div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs">
					<span className="text-secondary">{formatBytes(result.originalSize)}</span>
					<span className="text-accent-text" aria-hidden="true">
						→
					</span>
					<span
						className={
							ratioPositive ? 'text-success font-medium' : 'text-warning font-medium'
						}
					>
						{formatBytes(result.compressedSize)}
					</span>
					<span className={ratioPositive ? 'text-success/85' : 'text-warning/85'}>
						({ratioPositive ? '-' : '+'}
						{Math.abs(result.compressionRatio).toFixed(1)}%)
					</span>
				</div>
				<div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs">
					{viewMode === 'diff' && diffMetrics && (
						<span className="text-accent-text">
							{diffMetrics.psnr === null && diffMetrics.mae === 0
								? 'Identical RGB'
								: `MAE ${diffMetrics.mae.toFixed(2)} · PSNR ${diffMetrics.psnr === null ? '∞' : `${diffMetrics.psnr.toFixed(1)} dB`}`}
						</span>
					)}
					{metricLabel && <span className="text-accent-text">{metricLabel}</span>}
					{committedZoom >= PIXELATED_ZOOM_THRESHOLD && (
						<span className="text-muted">Pixel grid</span>
					)}
					{result.width > 0 && result.height > 0 && (
						<span className="text-muted">
							{result.width}×{result.height}
						</span>
					)}
				</div>
			</div>
		</motion.div>
	);
}

export const CompressionCompareModal = memo(function CompressionCompareModal({
	item,
	onClose,
}: CompressionCompareModalProps) {
	const isClient = useSyncExternalStore(
		subscribeNoop,
		() => true,
		() => false,
	);
	const file = item?.file ?? null;
	const [beforeUrl, setBeforeUrl] = useState<string | null>(null);

	useEffect(() => {
		if (!file) {
			setBeforeUrl(null);
			return;
		}
		const url = URL.createObjectURL(file);
		setBeforeUrl(url);
		return () => URL.revokeObjectURL(url);
	}, [file]);

	useEffect(() => {
		if (!item) return;
		const prevOverflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				e.preventDefault();
				onClose();
			}
		};
		window.addEventListener('keydown', onKeyDown);
		return () => {
			document.body.style.overflow = prevOverflow;
			window.removeEventListener('keydown', onKeyDown);
		};
	}, [item, onClose]);

	if (!isClient) return null;

	return createPortal(
		<AnimatePresence>
			{item && item.result && (
				<motion.div
					key="compare-backdrop"
					initial={{ opacity: 0 }}
					animate={{ opacity: 1 }}
					exit={{ opacity: 0 }}
					transition={{ duration: 0.14 }}
					onClick={onClose}
					className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-3 sm:p-6"
				>
					<CompareDialogBody
						key={item.id}
						item={item}
						beforeUrl={beforeUrl}
						onClose={onClose}
					/>
				</motion.div>
			)}
		</AnimatePresence>,
		document.body,
	);
});
