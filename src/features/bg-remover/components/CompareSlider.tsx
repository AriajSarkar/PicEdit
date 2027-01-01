'use client';

import { memo, useRef, useCallback, useEffect } from 'react';
import type { PreviewBackdrop, TouchUpTool } from '@/features/bg-remover/types';
import { mapContainedPointToImage } from '@/features/bg-remover/lib/bgRemoverUtils';

interface CompareSliderProps {
	originalImage: string;
	processedImage: string;
	backdrop: PreviewBackdrop;
	onBackdropChange: (backdrop: PreviewBackdrop) => void;
	activeTool?: TouchUpTool;
	brushSize?: number;
	onBrushStart?: () => void;
	onBrushPoint?: (imgX: number, imgY: number) => void;
	onBrushEnd?: () => void;
	onWandClick?: (imgX: number, imgY: number) => void;
}

const BACKDROP_OPTIONS: { id: PreviewBackdrop; label: string; style: string }[] = [
	{ id: 'checker', label: 'Checkerboard', style: '' },
	{ id: 'black', label: 'Black', style: '#000000' },
	{ id: 'white', label: 'White', style: '#FFFFFF' },
	{ id: 'red', label: 'Red', style: '#DC2626' },
];

/**
 * Display-resolution canvas compare slider with halo-check preview backdrops
 * and interactive Keep / Erase / Magic Wand coordinate mapping.
 */
export const CompareSlider = memo(function CompareSlider({
	originalImage,
	processedImage,
	backdrop,
	onBackdropChange,
	activeTool = 'none',
	brushSize = 20,
	onBrushStart,
	onBrushPoint,
	onBrushEnd,
	onWandClick,
}: CompareSliderProps) {
	const containerRef = useRef<HTMLDivElement>(null);
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const handleRef = useRef<HTMLDivElement>(null);
	const cursorRef = useRef<HTMLDivElement>(null);
	const isDragging = useRef(false);
	const posRef = useRef(0.5);
	const rafRef = useRef(0);
	const activeToolRef = useRef<TouchUpTool>(activeTool);

	const originalBmpRef = useRef<ImageBitmap | null>(null);
	const processedBmpRef = useRef<ImageBitmap | null>(null);
	const naturalW = useRef(0);
	const naturalH = useRef(0);

	useEffect(() => {
		activeToolRef.current = activeTool;
		if (cursorRef.current) cursorRef.current.style.opacity = '0';
	}, [activeTool]);

	const draw = useCallback(() => {
		const canvas = canvasRef.current;
		const ctx = canvas?.getContext('2d');
		if (!canvas || !ctx) return;

		const origBmp = originalBmpRef.current;
		const procBmp = processedBmpRef.current;
		if (!origBmp || !procBmp) return;

		const cw = canvas.width;
		const ch = canvas.height;
		const nw = naturalW.current;
		const nh = naturalH.current;

		const scale = Math.min(cw / nw, ch / nh);
		const dw = nw * scale;
		const dh = nh * scale;
		const dx = (cw - dw) / 2;
		const dy = (ch - dh) / 2;

		ctx.clearRect(0, 0, cw, ch);
		// Use each bitmap's own dimensions as the source rect (mobile/4K cutouts are scaled below original).
		ctx.drawImage(procBmp, 0, 0, procBmp.width, procBmp.height, dx, dy, dw, dh);

		if (activeToolRef.current !== 'none') {
			return;
		}

		const splitX = dx + dw * posRef.current;
		if (splitX > dx) {
			ctx.save();
			ctx.beginPath();
			ctx.rect(dx, dy, splitX - dx, dh);
			ctx.clip();
			ctx.drawImage(origBmp, 0, 0, origBmp.width, origBmp.height, dx, dy, dw, dh);
			ctx.restore();
		}

		ctx.save();
		ctx.strokeStyle = 'rgba(255,255,255,0.9)';
		ctx.lineWidth = 1.5;
		ctx.shadowColor = 'rgba(0,0,0,0.6)';
		ctx.shadowBlur = 8;
		ctx.beginPath();
		ctx.moveTo(splitX, dy);
		ctx.lineTo(splitX, dy + dh);
		ctx.stroke();
		ctx.restore();

		if (handleRef.current) {
			handleRef.current.style.transform = `translate3d(${(splitX / cw) * 100}%, 0, 0)`;
		}
	}, []);

	useEffect(() => {
		let cancelled = false;

		async function decode(src: string): Promise<ImageBitmap> {
			const res = await fetch(src);
			const blob = await res.blob();
			return createImageBitmap(blob);
		}

		Promise.all([decode(originalImage), decode(processedImage)])
			.then(([origBmp, procBmp]) => {
				if (cancelled) {
					origBmp.close();
					procBmp.close();
					return;
				}
				originalBmpRef.current?.close();
				processedBmpRef.current?.close();
				originalBmpRef.current = origBmp;
				processedBmpRef.current = procBmp;
				// Match processed buffer dims so Keep/Erase/Wand coordinates align 1:1 on scaled mobile/4K runs.
				naturalW.current = procBmp.width;
				naturalH.current = procBmp.height;
				if (containerRef.current && procBmp.width > 0 && procBmp.height > 0) {
					const clampedRatio = Math.max(
						0.65,
						Math.min(1.8, procBmp.width / procBmp.height),
					);
					containerRef.current.style.aspectRatio = String(clampedRatio);
				}
				draw();
			})
			.catch(() => {
				// Ignore aborted/transient bitmap decode failures during rapid updates.
			});

		return () => {
			cancelled = true;
		};
	}, [originalImage, processedImage, draw]);

	useEffect(() => {
		draw();
	}, [activeTool, draw]);

	useEffect(() => {
		const container = containerRef.current;
		const canvas = canvasRef.current;
		if (!container || !canvas) return;

		const observer = new ResizeObserver((entries) => {
			const entry = entries[0];
			if (!entry) return;
			const { width, height } = entry.contentRect;
			const dpr = Math.min(window.devicePixelRatio || 1, 2);
			canvas.width = Math.max(1, Math.round(width * dpr));
			canvas.height = Math.max(1, Math.round(height * dpr));
			canvas.style.width = `${width}px`;
			canvas.style.height = `${height}px`;
			draw();
		});

		observer.observe(container);
		return () => observer.disconnect();
	}, [draw]);

	const mapPointerToImage = useCallback((clientX: number, clientY: number) => {
		const container = containerRef.current;
		if (!container) return null;
		const rect = container.getBoundingClientRect();
		return {
			localX: clientX - rect.left,
			localY: clientY - rect.top,
			rect,
			point: mapContainedPointToImage(
				clientX - rect.left,
				clientY - rect.top,
				rect.width,
				rect.height,
				naturalW.current,
				naturalH.current,
			),
		};
	}, []);

	const updateSliderPosition = useCallback(
		(clientX: number) => {
			const container = containerRef.current;
			if (!container) return;
			const rect = container.getBoundingClientRect();
			posRef.current = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
			cancelAnimationFrame(rafRef.current);
			rafRef.current = requestAnimationFrame(draw);
		},
		[draw],
	);

	const hideCursorPreview = useCallback(() => {
		if (cursorRef.current) cursorRef.current.style.opacity = '0';
	}, []);

	const updateCursorPreview = useCallback(
		(localX: number, localY: number, boxW: number, boxH: number) => {
			const el = cursorRef.current;
			const nw = naturalW.current;
			const nh = naturalH.current;
			if (!el || nw <= 0 || nh <= 0) return;
			const displayScale = Math.min(boxW / nw, boxH / nh);
			const size = Math.max(8, brushSize * displayScale * 2);
			el.style.width = `${size}px`;
			el.style.height = `${size}px`;
			el.style.transform = `translate3d(${localX}px, ${localY}px, 0) translate(-50%, -50%)`;
			el.style.opacity = '1';
		},
		[brushSize],
	);

	const onPointerDown = useCallback(
		(e: React.PointerEvent<HTMLDivElement>) => {
			if ((e.target as HTMLElement).closest('[data-backdrop-controls]')) return;
			e.preventDefault();
			e.currentTarget.setPointerCapture?.(e.pointerId);

			if (activeTool === 'none') {
				isDragging.current = true;
				updateSliderPosition(e.clientX);
				return;
			}

			const mapped = mapPointerToImage(e.clientX, e.clientY);
			if (!mapped?.point) return;

			if (activeTool === 'wand') {
				onWandClick?.(mapped.point.x, mapped.point.y);
				return;
			}

			isDragging.current = true;
			onBrushStart?.();
			onBrushPoint?.(mapped.point.x, mapped.point.y);
			updateCursorPreview(
				mapped.localX,
				mapped.localY,
				mapped.rect.width,
				mapped.rect.height,
			);
		},
		[
			activeTool,
			mapPointerToImage,
			onBrushPoint,
			onBrushStart,
			onWandClick,
			updateCursorPreview,
			updateSliderPosition,
		],
	);

	const onPointerMove = useCallback(
		(e: React.PointerEvent<HTMLDivElement>) => {
			if (activeTool === 'none') {
				if (!isDragging.current) return;
				updateSliderPosition(e.clientX);
				return;
			}

			const mapped = mapPointerToImage(e.clientX, e.clientY);
			if (!mapped) return;

			if (activeTool === 'keep' || activeTool === 'erase') {
				updateCursorPreview(
					mapped.localX,
					mapped.localY,
					mapped.rect.width,
					mapped.rect.height,
				);
			}
			if (
				isDragging.current &&
				mapped.point &&
				(activeTool === 'keep' || activeTool === 'erase')
			) {
				onBrushPoint?.(mapped.point.x, mapped.point.y);
			}
		},
		[activeTool, mapPointerToImage, onBrushPoint, updateCursorPreview, updateSliderPosition],
	);

	const onPointerUp = useCallback(() => {
		if (!isDragging.current) return;
		isDragging.current = false;
		if (activeTool === 'keep' || activeTool === 'erase') {
			onBrushEnd?.();
		}
	}, [activeTool, onBrushEnd]);

	useEffect(() => {
		return () => {
			cancelAnimationFrame(rafRef.current);
			originalBmpRef.current?.close();
			processedBmpRef.current?.close();
		};
	}, []);

	const activeBgStyle = BACKDROP_OPTIONS.find((b) => b.id === backdrop)?.style ?? '';
	const cursorClass =
		activeTool === 'none'
			? 'cursor-ew-resize'
			: activeTool === 'wand'
				? 'cursor-crosshair'
				: 'cursor-none';

	return (
		<div
			ref={containerRef}
			className={`${backdrop === 'checker' ? 'checkerboard' : ''} ${cursorClass} relative aspect-4/3 max-h-[70dvh] w-full overflow-hidden rounded-t-2xl select-none lg:aspect-auto lg:h-[clamp(360px,calc(100dvh-17rem),720px)] lg:max-h-[72dvh]`}
			style={{
				touchAction: 'none',
				backgroundColor: activeBgStyle || undefined,
			}}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
			onPointerCancel={onPointerUp}
			onPointerLeave={hideCursorPreview}
		>
			<canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />

			{activeTool === 'none' && (
				<div
					ref={handleRef}
					className="pointer-events-none absolute inset-0"
					style={{ transform: 'translate3d(50%, 0, 0)' }}
				>
					<div className="bg-foreground/95 border-border/40 pointer-events-auto absolute top-1/2 left-0 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize items-center justify-center rounded-full border shadow-lg sm:h-9 sm:w-9">
						<svg
							className="text-background h-4 w-4"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							strokeWidth={2.5}
							strokeLinecap="round"
							strokeLinejoin="round"
							aria-hidden="true"
						>
							<path d="M9 18l-6-6 6-6M15 6l6 6-6 6" />
						</svg>
					</div>
				</div>
			)}

			{(activeTool === 'keep' || activeTool === 'erase') && (
				<div
					ref={cursorRef}
					className={`pointer-events-none absolute top-0 left-0 rounded-full border-2 ${
						activeTool === 'keep'
							? 'border-emerald-400 bg-emerald-400/15'
							: 'border-red-400 bg-red-400/15'
					}`}
					style={{ opacity: 0 }}
				/>
			)}

			{/* View Labels */}
			{activeTool === 'none' ? (
				<>
					<div className="pointer-events-none absolute top-3 left-3 rounded bg-black/60 px-2 py-0.5 text-[10px] font-semibold tracking-wider text-white uppercase backdrop-blur-md">
						Original
					</div>
					<div className="pointer-events-none absolute top-3 right-3 rounded bg-black/60 px-2 py-0.5 text-[10px] font-semibold tracking-wider text-white uppercase backdrop-blur-md">
						Result
					</div>
				</>
			) : (
				<div className="pointer-events-none absolute top-3 left-3 rounded bg-black/65 px-2.5 py-1 text-[10px] font-semibold tracking-wider text-white uppercase backdrop-blur-md">
					{activeTool === 'keep'
						? 'Paint to Keep'
						: activeTool === 'erase'
							? 'Paint to Erase'
							: 'Click to Magic Wand Erase'}
				</div>
			)}

			{/* Halo-check backdrop swatches */}
			<div
				data-backdrop-controls
				role="group"
				aria-label="Preview backdrop for halo inspection"
				className="bg-surface/90 border-border absolute right-3 bottom-3 flex items-center gap-1 rounded-full border p-1 backdrop-blur-md"
			>
				{BACKDROP_OPTIONS.map((opt) => (
					<button
						type="button"
						key={opt.id}
						onClick={() => onBackdropChange(opt.id)}
						aria-label={`Preview on ${opt.label} background`}
						aria-pressed={backdrop === opt.id}
						title={`Inspect edges on ${opt.label}`}
						className={`h-6 w-6 rounded-full border transition-transform ${
							opt.id === 'checker' ? 'checkerboard' : ''
						} ${backdrop === opt.id ? 'border-accent scale-110 ring-2 ring-white/40' : 'border-white/30'}`}
						style={{ backgroundColor: opt.style || undefined }}
					/>
				))}
			</div>
		</div>
	);
});
