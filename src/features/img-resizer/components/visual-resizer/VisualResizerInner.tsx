'use client';

import { memo, useRef, useState, useEffect, useMemo, useCallback } from 'react';
import { motion } from 'motion/react';
import type { FocalPoint } from '@/features/img-resizer/types';
import { computeCropRectFromFocus, isCropFrameMode } from '@/features/img-resizer/lib/dimensions';
import { fitScale, imgRect, cropToCanvasRect, resizeBoxRect, clamp } from './utils/geometry';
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
import {
	BRACKET_ARM,
	CANVAS_HEIGHT,
	DEFAULT_ZOOM,
	CURSOR,
	type GuideMode,
	type InnerProps,
	type ViewState,
} from './utils/types';

const EDGE_LABEL_MARGIN = 4;
const EDGE_LABEL_TOP_OFFSET = 28;
const EDGE_LABEL_TOP_INSIDE_OFFSET = 12;
const EDGE_LABEL_RIGHT_OFFSET = 18;
const EDGE_LABEL_INSIDE_RIGHT_OFFSET = 14;
const EDGE_LABEL_CHAR_PX = 6;
const EDGE_LABEL_PAD_PX = 16;
const EDGE_LABEL_HEIGHT_PX = 16;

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
	disabled,
	items,
	selectedIndex,
	onSelectIndex,
	viewStateCache,
}: InnerProps) {
	const containerRef = useRef<HTMLDivElement>(null);
	const cached = viewStateCache?.get(imageId);
	const [cSize, setCSize] = useState({ w: 600, h: CANVAS_HEIGHT });
	const [guideMode, setGuideMode] = useState<GuideMode>(
		safeZone !== 'none' ? 'safe-zone' : 'thirds',
	);
	const [pinMode, setPinMode] = useState(false);
	const [focalPoint, setFocalPoint] = useState<FocalPoint | null>(initialFocal ?? null);

	const cropModeActive = isCropFrameMode(config);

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
		() => fitScale(cSize.w, cSize.h, originalWidth, originalHeight, zoom),
		[cSize.w, cSize.h, originalWidth, originalHeight, zoom],
	);

	const {
		isDragging,
		interactionMode,
		activeHandle,
		hoveredHandle,
		liveW,
		liveH,
		dragStartDims,
		liveCrop,
		handlePointerDown,
		framePointerDown,
		canvasPointerDown,
		handleKeyDown: interactionKeyDown,
		setHoveredHandle,
		setCropDirectly,
	} = useResizeInteraction({
		config,
		cropModeActive,
		effectiveW,
		effectiveH,
		originalWidth,
		originalHeight,
		initialCrop,
		disabled,
		scale,
		spaceHeld,
		onResize,
		setPanX,
		setPanY,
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

	const ir = useMemo(() => {
		const base = imgRect(cSize.w, cSize.h, originalWidth, originalHeight, scale);
		return { x: base.x + panX, y: base.y + panY, w: base.w, h: base.h };
	}, [cSize.w, cSize.h, originalWidth, originalHeight, scale, panX, panY]);

	const br = useMemo(() => {
		if (cropModeActive) return cropToCanvasRect(ir, liveCrop, scale);
		return resizeBoxRect(
			ir,
			liveW,
			liveH,
			scale,
			isDragging && interactionMode === 'resize' ? activeHandle : null,
			dragStartDims?.w,
			dragStartDims?.h,
		);
	}, [
		cropModeActive,
		ir,
		liveCrop,
		liveW,
		liveH,
		scale,
		isDragging,
		interactionMode,
		activeHandle,
		dragStartDims,
	]);

	const cycleGuides = useCallback(() => {
		setGuideMode((prev) => {
			if (prev === 'off') return 'thirds';
			if (prev === 'thirds') return safeZone !== 'none' ? 'safe-zone' : 'off';
			return 'off';
		});
	}, [safeZone]);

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

	const pctW = originalWidth > 0 ? ((liveW / originalWidth) * 100).toFixed(0) : '—';
	const pctH = originalHeight > 0 ? ((liveH / originalHeight) * 100).toFixed(0) : '—';
	const isUpscale = cropModeActive
		? liveW > liveCrop.w || liveH > liveCrop.h
		: liveW > originalWidth || liveH > originalHeight;

	const widthLabel = cropModeActive ? `${liveCrop.w}px src` : `${liveW}px`;
	const widthHalfEst = Math.ceil(
		(widthLabel.length * EDGE_LABEL_CHAR_PX + EDGE_LABEL_PAD_PX) / 2,
	);
	const widthLabelX = clamp(
		br.x + br.w / 2,
		EDGE_LABEL_MARGIN + widthHalfEst,
		Math.max(EDGE_LABEL_MARGIN + widthHalfEst, cSize.w - EDGE_LABEL_MARGIN - widthHalfEst),
	);
	const widthLabelMaxY = Math.max(
		EDGE_LABEL_MARGIN,
		cSize.h - EDGE_LABEL_MARGIN - EDGE_LABEL_HEIGHT_PX,
	);
	const widthLabelY =
		br.y >= EDGE_LABEL_TOP_OFFSET + EDGE_LABEL_MARGIN
			? clamp(br.y - EDGE_LABEL_TOP_OFFSET, EDGE_LABEL_MARGIN, widthLabelMaxY)
			: clamp(br.y + EDGE_LABEL_TOP_INSIDE_OFFSET, EDGE_LABEL_MARGIN, widthLabelMaxY);

	const heightLabel = cropModeActive ? `${liveCrop.h}px src` : `${liveH}px`;
	const heightLabelEst = heightLabel.length * EDGE_LABEL_CHAR_PX + EDGE_LABEL_PAD_PX;
	const heightLabelOutsideX = br.x + br.w + EDGE_LABEL_RIGHT_OFFSET;
	const heightLabelAlign =
		heightLabelOutsideX + heightLabelEst <= cSize.w - EDGE_LABEL_MARGIN ? 'start' : 'end';
	const heightLabelX =
		heightLabelAlign === 'start'
			? Math.max(EDGE_LABEL_MARGIN, heightLabelOutsideX)
			: clamp(
					br.x + br.w - EDGE_LABEL_INSIDE_RIGHT_OFFSET,
					EDGE_LABEL_MARGIN + heightLabelEst,
					Math.max(EDGE_LABEL_MARGIN + heightLabelEst, cSize.w - EDGE_LABEL_MARGIN),
				);
	const heightLabelHalfH = EDGE_LABEL_HEIGHT_PX / 2;
	const heightLabelY = clamp(
		br.y + br.h / 2,
		EDGE_LABEL_MARGIN + heightLabelHalfH,
		Math.max(
			EDGE_LABEL_MARGIN + heightLabelHalfH,
			cSize.h - EDGE_LABEL_MARGIN - heightLabelHalfH,
		),
	);

	let canvasCursor = 'default';
	if (pinMode) canvasCursor = 'crosshair';
	else if (spaceHeld) canvasCursor = isDragging ? 'grabbing' : 'grab';
	else if (isDragging && activeHandle) canvasCursor = CURSOR[activeHandle];
	else if (isDragging && interactionMode === 'move-frame') canvasCursor = 'move';

	return (
		<motion.div
			initial={{ opacity: 0, y: 16 }}
			animate={{ opacity: 1, y: 0 }}
			transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
			className="border-border bg-surface overflow-hidden rounded-2xl border"
		>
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
			/>

			<OverlayControlsBar
				guideMode={guideMode}
				onCycleGuides={cycleGuides}
				pinMode={pinMode}
				onTogglePinMode={() => setPinMode((prev) => !prev)}
				focalPoint={focalPoint}
				onClearFocal={handleClearFocal}
				showHeatmap={showHeatmap}
				heatmapLoading={heatmapLoading}
				onToggleHeatmap={() => void toggleHeatmap()}
			/>

			{/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
			<div
				ref={containerRef}
				role="application"
				aria-label="Visual resize canvas"
				className="relative overflow-hidden outline-none select-none"
				style={{
					height: 'clamp(260px, 52dvh, 460px)',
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
				/>

				{cropModeActive && !disabled && !spaceHeld && !pinMode && (
					<div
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

				<EdgeLabel value={widthLabel} axis="x" x={widthLabelX} y={widthLabelY} />
				<EdgeLabel
					value={heightLabel}
					axis="y"
					x={heightLabelX}
					y={heightLabelY}
					align={heightLabelAlign}
				/>

				{!pinMode && (
					<OverlayHandles
						br={br}
						disabled={disabled}
						isDragging={isDragging}
						hoveredHandle={hoveredHandle}
						activeHandle={activeHandle}
						onPointerDown={handlePointerDown}
						onHoverHandle={setHoveredHandle}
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
		</motion.div>
	);
});
