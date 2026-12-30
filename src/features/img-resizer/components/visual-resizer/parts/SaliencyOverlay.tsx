'use client';

import { memo, useEffect, useRef } from 'react';
import type { Rect } from '../utils/types';

interface SaliencyOverlayProps {
	heatmap: Uint8Array | null;
	imageRect: Rect;
	domRef?: ((el: HTMLCanvasElement | null) => void) | undefined;
}

/**
 * Draws the 64×64 WASM Hou & Zhang spectral residual saliency heatmap
 * over the full image rect (0-MB pure Rust, zero extra ML download).
 */
export const SaliencyOverlay = memo(function SaliencyOverlay({
	heatmap,
	imageRect,
	domRef,
}: SaliencyOverlayProps) {
	const canvasRef = useRef<HTMLCanvasElement>(null);

	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas || !heatmap || heatmap.length < 64 * 64) return;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;

		const imgData = ctx.createImageData(64, 64);
		const px = imgData.data;
		for (let i = 0; i < 64 * 64; i++) {
			const v = heatmap[i] ?? 0;
			const t = v / 255;
			const o = i * 4;
			// Calm dark-to-terracotta-to-amber thermal ramp
			px[o] = Math.round(168 + 87 * t);
			px[o + 1] = Math.round(87 * (1 - t * 0.15) + 150 * t * t);
			px[o + 2] = Math.round(62 * (1 - t));
			px[o + 3] = v < 24 ? 0 : Math.round(Math.min(200, t * 210));
		}
		ctx.putImageData(imgData, 0, 0);
	}, [heatmap]);

	if (!heatmap) return null;

	return (
		<canvas
			ref={(el) => {
				canvasRef.current = el;
				domRef?.(el);
			}}
			width={64}
			height={64}
			className="pointer-events-none absolute opacity-65"
			style={{
				left: imageRect.x,
				top: imageRect.y,
				width: imageRect.w,
				height: imageRect.h,
				imageRendering: 'auto',
			}}
			aria-hidden="true"
		/>
	);
});
