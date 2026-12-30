'use client';

import { useCallback, useState } from 'react';
import type { CropRect, FocalPoint } from '@/features/img-resizer/types';
import { computeSaliencyInWorker } from '@/features/img-resizer/lib/resizeWorkerBridge';

interface UseSaliencyHeatmapOptions {
	file: File;
	effectiveW: number;
	effectiveH: number;
	cropModeActive: boolean;
	initialCrop: CropRect | undefined;
	focalPoint: FocalPoint | null;
	setCropDirectly: (crop: CropRect) => void;
	onResize: (w: number, h: number, crop?: CropRect, focalPoint?: FocalPoint) => void;
}

export function useSaliencyHeatmap({
	file,
	effectiveW,
	effectiveH,
	cropModeActive,
	initialCrop,
	focalPoint,
	setCropDirectly,
	onResize,
}: UseSaliencyHeatmapOptions) {
	const [showHeatmap, setShowHeatmap] = useState(false);
	const [heatmap, setHeatmap] = useState<Uint8Array | null>(null);
	const [heatmapLoading, setHeatmapLoading] = useState(false);

	const toggleHeatmap = useCallback(async () => {
		if (showHeatmap) {
			setShowHeatmap(false);
			return;
		}
		if (heatmap) {
			setShowHeatmap(true);
			return;
		}
		setHeatmapLoading(true);
		try {
			const res = await computeSaliencyInWorker(file, effectiveW, effectiveH);
			setHeatmap(res.heatmap);
			setShowHeatmap(true);
			if (res.suggestedCrop && cropModeActive && !initialCrop && !focalPoint) {
				setCropDirectly(res.suggestedCrop);
				onResize(effectiveW, effectiveH, res.suggestedCrop);
			}
		} finally {
			setHeatmapLoading(false);
		}
	}, [
		showHeatmap,
		heatmap,
		file,
		effectiveW,
		effectiveH,
		cropModeActive,
		initialCrop,
		focalPoint,
		setCropDirectly,
		onResize,
	]);

	return { showHeatmap, heatmap, heatmapLoading, toggleHeatmap };
}
