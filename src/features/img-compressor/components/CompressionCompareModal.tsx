'use client';

import { memo, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import type { CompressionItem } from '@/features/img-compressor/hooks/useCompression';
import { formatBytes } from '@/lib/imageUtils';

interface CompressionCompareModalProps {
	item: CompressionItem | null;
	onClose: () => void;
}

const subscribeNoop = () => () => {};

function clampPercent(value: number): number {
	if (!Number.isFinite(value)) return 50;
	return Math.max(0, Math.min(100, value));
}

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
	const [split, setSplit] = useState(50);
	const stageRef = useRef<HTMLDivElement>(null);
	const draggingRef = useRef(false);

	const updateFromClientX = useCallback((clientX: number) => {
		const rect = stageRef.current?.getBoundingClientRect();
		if (!rect || rect.width <= 0) return;
		setSplit(clampPercent(((clientX - rect.left) / rect.width) * 100));
	}, []);

	const handlePointerDown = useCallback(
		(e: React.PointerEvent<HTMLDivElement>) => {
			if (e.button !== 0 && e.pointerType === 'mouse') return;
			draggingRef.current = true;
			e.currentTarget.setPointerCapture(e.pointerId);
			updateFromClientX(e.clientX);
		},
		[updateFromClientX],
	);

	const handlePointerMove = useCallback(
		(e: React.PointerEvent<HTMLDivElement>) => {
			if (!draggingRef.current) return;
			updateFromClientX(e.clientX);
		},
		[updateFromClientX],
	);

	const handlePointerEnd = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
		if (!draggingRef.current) return;
		draggingRef.current = false;
		if (e.currentTarget.hasPointerCapture(e.pointerId))
			e.currentTarget.releasePointerCapture(e.pointerId);
	}, []);

	const handleSliderKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
		const step = e.shiftKey ? 10 : 2;
		if (e.key === 'ArrowLeft') setSplit((p) => clampPercent(p - step));
		else if (e.key === 'ArrowRight') setSplit((p) => clampPercent(p + step));
		else if (e.key === 'Home') setSplit(0);
		else if (e.key === 'End') setSplit(100);
		else return;
		e.preventDefault();
	}, []);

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
			className="border-border bg-elevated flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border shadow-2xl"
		>
			<div className="border-border flex items-center justify-between gap-3 border-b px-4 py-3">
				<div className="min-w-0">
					<h2 className="text-foreground truncate text-sm font-semibold">
						Before / After
					</h2>
					<p className="text-muted truncate text-xs">{item.file.name}</p>
				</div>
				<button
					type="button"
					onClick={onClose}
					aria-label="Close comparison"
					className="text-muted hover:text-foreground inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-white/10"
				>
					<svg
						className="h-5 w-5"
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
						strokeWidth={2}
						aria-hidden="true"
					>
						<path
							strokeLinecap="round"
							strokeLinejoin="round"
							d="M6 18L18 6M6 6l12 12"
						/>
					</svg>
				</button>
			</div>

			<div
				ref={stageRef}
				onPointerDown={handlePointerDown}
				onPointerMove={handlePointerMove}
				onPointerUp={handlePointerEnd}
				onPointerCancel={handlePointerEnd}
				className="checkerboard bg-background relative h-[min(60vh,520px)] w-full cursor-ew-resize touch-none overflow-hidden select-none"
			>
				<img
					src={result.dataUrl}
					alt={`Compressed ${item.file.name}`}
					draggable={false}
					className="pointer-events-none absolute inset-0 h-full w-full object-contain"
				/>

				{beforeUrl && (
					<img
						src={beforeUrl}
						alt={`Original ${item.file.name}`}
						draggable={false}
						style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
						className="pointer-events-none absolute inset-0 h-full w-full object-contain"
					/>
				)}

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
					style={{ left: `${split}%` }}
					className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white/90 shadow-lg"
					aria-hidden="true"
				/>
				<div
					role="slider"
					tabIndex={0}
					aria-label="Comparison split position"
					aria-valuemin={0}
					aria-valuemax={100}
					aria-valuenow={Math.round(split)}
					onKeyDown={handleSliderKeyDown}
					style={{ left: `${split}%` }}
					className="border-accent bg-elevated focus-visible:ring-accent absolute top-1/2 flex min-h-11 min-w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 text-white shadow-xl focus-visible:ring-2 focus-visible:outline-none"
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

			<div className="border-border bg-surface flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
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
				<div className="flex flex-wrap items-center gap-3 font-mono text-xs">
					{metricLabel && <span className="text-accent-text">{metricLabel}</span>}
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
		return () => {
			URL.revokeObjectURL(url);
		};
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
