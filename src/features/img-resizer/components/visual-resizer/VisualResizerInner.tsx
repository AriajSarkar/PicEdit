'use client';

import { memo, useRef, useState, useEffect, useMemo, useCallback } from 'react';
import { motion } from 'motion/react';
import type { FocalPoint } from '@/features/img-resizer/types';
import { computeCropRectFromFocus } from '@/features/img-resizer/lib/dimensions';
import { clamp, resizePreviewScale } from './utils/geometry';
import { computeVisualFrame } from './utils/liveDomSync';
import { Toolbar } from './parts/Toolbar';
import { OverlayControlsBar } from './parts/OverlayControlsBar';
import { VisualCanvasLayers } from './parts/VisualCanvasLayers';
import { EdgeLabel } from './parts/EdgeLabel';
import { ZoomBar } from './parts/ZoomBar';
import { ImageStrip } from './parts/ImageStrip';
import { OverlayHandles } from './parts/OverlayHandles';
import { FloatingHUD } from './parts/FloatingHUD';
import { useZoomPan } from './hooks/useZoomPan';
import { useResizeInteraction } from './hooks/useResizeInteraction';
import { useSaliencyHeatmap } from './hooks/useSaliencyHeatmap';
import { useVisualLiveRefs } from './hooks/useVisualLiveRefs';
import {
	BRACKET_ARM,
	CANVAS_HEIGHT,
	DEFAULT_ZOOM,
	CURSOR,
	type GuideMode,
	type InnerProps,
	type ViewState,
} from './utils/types';

export const VisualResizerInner = memo(function VisualResizerInner({
	imageId,
	file,
	imageSrc,
	originalWidth,
	originalHeight,
	config,
	effectiveW,
	effectiveH,
	initialCrop,
	initialFocal,
	safeZone,
	onResize,
	onFocalChange,
	onToggleAspectLock,
	disabled,
	items,
	selectedIndex,
	onSelectIndex,
	viewStateCache,
	onClose,
	fillHeight = false,
}: InnerProps) {
	const containerRef = useRef<HTMLDivElement>(null);
	const cached = viewStateCache?.get(imageId);
	const [cSize, setCSize] = useState({ w: 600, h: CANVAS_HEIGHT });
	const [guideMode, setGuideMode] = useState<GuideMode>(
		safeZone !== 'none' ? 'safe-zone' : 'thirds',
	);
	const [pinMode, setPinMode] = useState(false);
	const [focalPoint, setFocalPoint] = useState<FocalPoint | null>(initialFocal ?? null);

	// Always keep the uploaded image fixed and move the square frame over it
	// (except Carousel panorama slicer). Preset/cover keeps fixed output W×H;
	// free Size/% exports the exact cropped W×H selected by the frame.
	const cropModeActive = config.method !== 'carousel';
	const lockCropOutputSize = config.fit === 'cover' || config.method === 'preset';

	const {
		zoom,
		panX,
		panY,
		spaceHeld,
		setZoom,
		setPanX,
		setPanY,
		handleWheel,
		handleDoubleClick,
		resetView: resetZoomPan,
	} = useZoomPan({
		containerRef,
		cSize,
		originalWidth,
		originalHeight,
		disabled,
		initialZoom: cached?.zoom ?? DEFAULT_ZOOM,
		initialPanX: cached?.panX ?? 0,
		initialPanY: cached?.panY ?? 0,
	});

	const scale = useMemo(
		() =>
			resizePreviewScale(
				cSize.w,
				cSize.h,
				originalWidth,
				originalHeight,
				effectiveW,
				effectiveH,
				zoom,
				cropModeActive,
			),
		[
			cSize.w,
			cSize.h,
			originalWidth,
			originalHeight,
			effectiveW,
			effectiveH,
			zoom,
			cropModeActive,
		],
	);

	const {
		widthLabelBoxRef,
		widthLabelTextRef,
		heightLabelBoxRef,
		heightLabelTextRef,
		hudDimsRef,
		hudPctRef,
		toolbarLiveRefs,
		handleLayerRef,
		handleHandleRef,
		handleLiveFrame,
	} = useVisualLiveRefs({
		cSize,
		originalWidth,
		originalHeight,
		zoom,
		cropModeActive,
		lockCropOutputSize,
		focalPoint,
	});

	const {
		isDragging,
		interactionMode,
		activeHandle,
		liveW,
		liveH,
		liveCrop,
		handlePointerDown,
		framePointerDown,
		canvasPointerDown,
		handleKeyDown: interactionKeyDown,
		setCropDirectly,
	} = useResizeInteraction({
		config,
		cropModeActive,
		lockCropOutputSize,
		effectiveW,
		effectiveH,
		originalWidth,
		originalHeight,
		initialCrop,
		disabled,
		scale,
		panX,
		panY,
		spaceHeld,
		onResize,
		setPanX,
		setPanY,
		onLiveFrame: handleLiveFrame,
	});

	const viewStateRef = useRef<ViewState>({
		zoom: cached?.zoom ?? DEFAULT_ZOOM,
		panX: cached?.panX ?? 0,
		panY: cached?.panY ?? 0,
		frameOffX: 0,
		frameOffY: 0,
	});
	useEffect(() => {
		viewStateRef.current = { zoom, panX, panY, frameOffX: 0, frameOffY: 0 };
		viewStateCache?.set(imageId, viewStateRef.current);
	}, [zoom, panX, panY, imageId, viewStateCache]);

	useEffect(() => {
		const el = containerRef.current;
		if (!el) return;
		const ro = new ResizeObserver(([entry]) => {
			if (!entry) return;
			const nw = Math.round(entry.contentRect.width);
			const nh = Math.round(entry.contentRect.height);
			setCSize((prev) => (prev.w === nw && prev.h === nh ? prev : { w: nw, h: nh }));
		});
		ro.observe(el);
		const r = el.getBoundingClientRect();
		setCSize({ w: Math.round(r.width), h: Math.round(r.height) });
		return () => ro.disconnect();
	}, []);

	const frame = useMemo(
		() =>
			computeVisualFrame({
				cw: cSize.w,
				ch: cSize.h,
				originalWidth,
				originalHeight,
				zoom,
				panX,
				panY,
				cropModeActive,
				lockCropOutputSize,
				targetW: liveW,
				targetH: liveH,
				crop: liveCrop,
				activeHandle: null,
				isResizeDrag: false,
				focalPoint,
			}),
		[
			cSize.w,
			cSize.h,
			originalWidth,
			originalHeight,
			zoom,
			panX,
			panY,
			cropModeActive,
			lockCropOutputSize,
			liveW,
			liveH,
			liveCrop,
			focalPoint,
		],
	);
	const { ir, br, isUpscale, pctW, pctH, widthLabel, heightLabel, edgeLabels } = frame;

	const cycleGuides = useCallback(() => {
		setGuideMode((prev) => {
			if (prev === 'off') return 'thirds';
			if (prev === 'thirds') return safeZone !== 'none' ? 'safe-zone' : 'off';
			return 'off';
		});
	}, [safeZone]);

	const handleTogglePinMode = useCallback(() => setPinMode((prev) => !prev), []);

	const { showHeatmap, heatmap, heatmapLoading, toggleHeatmap } = useSaliencyHeatmap({
		file,
		effectiveW,
		effectiveH,
		cropModeActive,
		initialCrop,
		focalPoint,
		setCropDirectly,
		onResize,
	});

	const handleToggleHeatmap = useCallback(() => {
		void toggleHeatmap();
	}, [toggleHeatmap]);

	const handlePinClick = useCallback(
		(e: React.PointerEvent<HTMLDivElement>) => {
			if (!pinMode || disabled) {
				canvasPointerDown(e);
				return;
			}
			const rect = containerRef.current?.getBoundingClientRect();
			if (!rect || ir.w <= 0 || ir.h <= 0) return;
			const fx = clamp((e.clientX - rect.left - ir.x) / ir.w, 0, 1);
			const fy = clamp((e.clientY - rect.top - ir.y) / ir.h, 0, 1);
			const nextFocal = { x: fx, y: fy };
			setFocalPoint(nextFocal);
			setPinMode(false);
			onFocalChange?.(nextFocal);
			if (cropModeActive) {
				const crop = computeCropRectFromFocus(
					originalWidth,
					originalHeight,
					effectiveW,
					effectiveH,
					nextFocal,
				);
				setCropDirectly(crop);
				onResize(effectiveW, effectiveH, crop, nextFocal);
			}
		},
		[
			pinMode,
			disabled,
			canvasPointerDown,
			ir,
			onFocalChange,
			cropModeActive,
			originalWidth,
			originalHeight,
			effectiveW,
			effectiveH,
			setCropDirectly,
			onResize,
		],
	);

	const handleClearFocal = useCallback(() => {
		setFocalPoint(null);
		onFocalChange?.(null);
		if (cropModeActive) {
			const centered = computeCropRectFromFocus(
				originalWidth,
				originalHeight,
				effectiveW,
				effectiveH,
			);
			setCropDirectly(centered);
			onResize(effectiveW, effectiveH, undefined, undefined);
		}
	}, [
		onFocalChange,
		cropModeActive,
		originalWidth,
		originalHeight,
		effectiveW,
		effectiveH,
		setCropDirectly,
		onResize,
	]);

	const handleKeyDown = useCallback(
		(e: React.KeyboardEvent) => {
			if (e.key === 'g' || e.key === 'G') {
				e.preventDefault();
				cycleGuides();
				return;
			}
			if (e.key === 'p' || e.key === 'P') {
				e.preventDefault();
				setPinMode((prev) => !prev);
				return;
			}
			if (e.key === 'h' || e.key === 'H') {
				e.preventDefault();
				void toggleHeatmap();
				return;
			}
			interactionKeyDown(e);
		},
		[cycleGuides, toggleHeatmap, interactionKeyDown],
	);

	const resetView = useCallback(() => {
		resetZoomPan();
		if (cropModeActive) {
			const centered = computeCropRectFromFocus(
				originalWidth,
				originalHeight,
				effectiveW,
				effectiveH,
				focalPoint ?? undefined,
			);
			setCropDirectly(centered);
			onResize(effectiveW, effectiveH, centered);
		}
	}, [
		resetZoomPan,
		cropModeActive,
		originalWidth,
		originalHeight,
		effectiveW,
		effectiveH,
		focalPoint,
		setCropDirectly,
		onResize,
	]);

	let canvasCursor = 'default';
	if (pinMode) canvasCursor = 'crosshair';
	else if (spaceHeld) canvasCursor = isDragging ? 'grabbing' : 'grab';
	else if (isDragging && activeHandle) canvasCursor = CURSOR[activeHandle];
	else if (isDragging && interactionMode === 'move-frame') canvasCursor = 'move';

	const toolbarEl = (
		<Toolbar
			config={config}
			liveW={liveW}
			liveH={liveH}
			originalWidth={originalWidth}
			originalHeight={originalHeight}
			cropRect={cropModeActive ? liveCrop : undefined}
			pctW={pctW}
			isUpscale={isUpscale}
			itemCount={items.length}
			selectedIndex={selectedIndex}
			onClose={onClose}
			onToggleAspectLock={onToggleAspectLock}
			aspectLockForced={lockCropOutputSize}
			liveRefs={toolbarLiveRefs}
		/>
	);

	const bodyEl = (
		<>
			<OverlayControlsBar
				guideMode={guideMode}
				onCycleGuides={cycleGuides}
				pinMode={pinMode}
				onTogglePinMode={handleTogglePinMode}
				focalPoint={focalPoint}
				onClearFocal={handleClearFocal}
				showHeatmap={showHeatmap}
				heatmapLoading={heatmapLoading}
				onToggleHeatmap={handleToggleHeatmap}
			/>

			{/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
			<div
				ref={containerRef}
				role="application"
				aria-label="Visual resize canvas"
				className={
					fillHeight
						? 'relative min-h-[260px] flex-1 overflow-hidden outline-none select-none'
						: 'relative overflow-hidden outline-none select-none'
				}
				style={{
					...(fillHeight ? undefined : { height: 'clamp(260px, 52dvh, 460px)' }),
					touchAction: 'none',
					cursor: canvasCursor,
					background:
						'repeating-conic-gradient(var(--bg-primary) 0% 25%, color-mix(in srgb, var(--bg-elevated) 60%, transparent) 0% 50%) 0 0 / 14px 14px',
				}}
				// oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
				tabIndex={0}
				onKeyDown={handleKeyDown}
				onPointerDown={handlePinClick}
				onWheel={handleWheel}
				onDoubleClick={handleDoubleClick}
			>
				<VisualCanvasLayers
					imageSrc={imageSrc}
					ir={ir}
					br={br}
					cropModeActive={cropModeActive}
					fit={config.fit}
					guideMode={guideMode}
					safeZone={safeZone}
					focalPoint={focalPoint}
					showHeatmap={showHeatmap}
					heatmap={heatmap}
					onLayerRef={handleLayerRef}
				/>

				{cropModeActive && !disabled && !spaceHeld && !pinMode && (
					<div
						ref={(el) => handleLayerRef('moveFrame', el)}
						className="absolute z-10"
						style={{
							left: br.x + BRACKET_ARM,
							top: br.y + BRACKET_ARM,
							width: Math.max(0, br.w - BRACKET_ARM * 2),
							height: Math.max(0, br.h - BRACKET_ARM * 2),
							touchAction: 'none',
							cursor: 'move',
						}}
						onPointerDown={framePointerDown}
					/>
				)}

				<EdgeLabel
					value={widthLabel}
					axis="x"
					x={edgeLabels.widthX}
					y={edgeLabels.widthY}
					boxRef={widthLabelBoxRef}
					textRef={widthLabelTextRef}
				/>
				<EdgeLabel
					value={heightLabel}
					axis="y"
					x={edgeLabels.heightX}
					y={edgeLabels.heightY}
					align={edgeLabels.heightAlign}
					boxRef={heightLabelBoxRef}
					textRef={heightLabelTextRef}
				/>

				{!pinMode && (
					<OverlayHandles
						br={br}
						disabled={disabled}
						isDragging={isDragging}
						activeHandle={activeHandle}
						onPointerDown={handlePointerDown}
						onHandleRef={handleHandleRef}
					/>
				)}

				<FloatingHUD
					isDragging={isDragging}
					interactionMode={interactionMode}
					liveW={cropModeActive ? liveCrop.w : liveW}
					liveH={cropModeActive ? liveCrop.h : liveH}
					pctW={pctW}
					pctH={pctH}
					isUpscale={isUpscale}
					dimsRef={hudDimsRef}
					pctRef={hudPctRef}
				/>
			</div>

			<ZoomBar zoom={zoom} onZoom={setZoom} onReset={resetView} />

			{items.length > 1 && (
				<ImageStrip
					items={items}
					selectedIndex={selectedIndex}
					onSelect={onSelectIndex}
					disabled={isDragging}
				/>
			)}
		</>
	);

	if (fillHeight) {
		return (
			<div className="bg-surface flex h-full min-h-0 flex-1 flex-col">
				{toolbarEl}
				<div className="flex min-h-0 flex-1 flex-col overflow-y-auto">{bodyEl}</div>
			</div>
		);
	}

	return (
		<motion.div
			initial={{ opacity: 0, y: 16 }}
			animate={{ opacity: 1, y: 0 }}
			transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
			className="border-border bg-surface overflow-hidden rounded-2xl border"
		>
			{toolbarEl}
			{bodyEl}
		</motion.div>
	);
});
