'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useMaskLocks } from '@/features/bg-remover/hooks/useMaskLocks';
import type {
	BgProcessingPrefs,
	ClassicCutoutConfig,
	RefinementConfig,
	RemovalMode,
	RgbaBuffer,
	TouchUpTool,
	WandConfig,
} from '@/features/bg-remover/types';

interface UseBgRefinementOptions {
	model: RemovalMode;
	processingPrefs: BgProcessingPrefs;
	setProcessingPrefs: (updater: (prev: BgProcessingPrefs) => BgProcessingPrefs) => void;
	refineFromBase: (
		baseMask: RgbaBuffer,
		originalRgba: RgbaBuffer,
		lockMask: Uint8Array | null,
		mode: RemovalMode,
		refinement: RefinementConfig,
		forcePostV2?: boolean,
	) => Promise<string>;
	recomputeClassic: (
		originalRgba: RgbaBuffer,
		classic: ClassicCutoutConfig,
		lockMask: Uint8Array | null,
		refinement: RefinementConfig,
	) => Promise<{ dataUrl: string; baseMask: RgbaBuffer }>;
	runMagicWand: (
		originalRgba: RgbaBuffer,
		seedX: number,
		seedY: number,
		wand: WandConfig,
	) => Promise<RgbaBuffer>;
	onRefinedImage: (dataUrl: string) => void;
}

/**
 * Coordinates non-destructive `post_process_v2`, Tier-0 classic parameter updates,
 * Keep/Erase brush strokes, and Magic Wand erases against stored raw RGBA buffers.
 */
export function useBgRefinement({
	model,
	processingPrefs,
	setProcessingPrefs,
	refineFromBase,
	recomputeClassic,
	runMagicWand,
	onRefinedImage,
}: UseBgRefinementOptions) {
	const locks = useMaskLocks();
	const [activeTool, setActiveTool] = useState<TouchUpTool>('none');
	const [brushSize, setBrushSize] = useState(20);
	const [hasRawBuffers, setHasRawBuffers] = useState(false);
	const [isRefining, setIsRefining] = useState(false);

	const baseMaskRef = useRef<RgbaBuffer | null>(null);
	const originalRgbaRef = useRef<RgbaBuffer | null>(null);
	const refineTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
	const refineSeqRef = useRef(0);

	useEffect(() => () => clearTimeout(refineTimerRef.current), []);

	const attachBuffers = useCallback(
		(baseMask: RgbaBuffer, originalRgba: RgbaBuffer) => {
			clearTimeout(refineTimerRef.current);
			refineSeqRef.current++;
			baseMaskRef.current = baseMask;
			originalRgbaRef.current = originalRgba;
			locks.resetForImage(originalRgba.width, originalRgba.height);
			setHasRawBuffers(true);
			setIsRefining(false);
		},
		[locks],
	);

	const clearBuffers = useCallback(() => {
		clearTimeout(refineTimerRef.current);
		refineSeqRef.current++;
		baseMaskRef.current = null;
		originalRgbaRef.current = null;
		locks.clearAll();
		setHasRawBuffers(false);
		setActiveTool('none');
		setIsRefining(false);
	}, [locks]);

	const runNonDestructiveRefine = useCallback(
		async (
			nextRefinement: RefinementConfig,
			nextLockMask: Uint8Array | null,
			forcePostV2 = false,
		) => {
			const baseMask = baseMaskRef.current;
			const origRgba = originalRgbaRef.current;
			if (!baseMask || !origRgba) return;
			const seq = ++refineSeqRef.current;
			setIsRefining(true);
			try {
				const dataUrl = await refineFromBase(
					baseMask,
					origRgba,
					nextLockMask,
					model,
					nextRefinement,
					forcePostV2,
				);
				if (seq === refineSeqRef.current) onRefinedImage(dataUrl);
			} finally {
				if (seq === refineSeqRef.current) setIsRefining(false);
			}
		},
		[model, onRefinedImage, refineFromBase],
	);

	const runClassicUpdate = useCallback(
		async (nextClassic: ClassicCutoutConfig) => {
			const origRgba = originalRgbaRef.current;
			if (!origRgba || model !== 'instant') return;
			const seq = ++refineSeqRef.current;
			setIsRefining(true);
			try {
				const { dataUrl, baseMask } = await recomputeClassic(
					origRgba,
					nextClassic,
					locks.maskRef.current,
					processingPrefs.refinement,
				);
				if (seq === refineSeqRef.current) {
					baseMaskRef.current = baseMask;
					onRefinedImage(dataUrl);
				}
			} finally {
				if (seq === refineSeqRef.current) setIsRefining(false);
			}
		},
		[locks.maskRef, model, onRefinedImage, processingPrefs.refinement, recomputeClassic],
	);

	const handleClassicChange = useCallback(
		(patch: Partial<ClassicCutoutConfig>) => {
			const next = { ...processingPrefs.classic, ...patch };
			setProcessingPrefs((prev) => ({ ...prev, classic: next }));
			clearTimeout(refineTimerRef.current);
			refineTimerRef.current = setTimeout(() => void runClassicUpdate(next), 120);
		},
		[processingPrefs.classic, runClassicUpdate, setProcessingPrefs],
	);

	const handleRefinementChange = useCallback(
		(patch: Partial<RefinementConfig>) => {
			const next = { ...processingPrefs.refinement, ...patch };
			setProcessingPrefs((prev) => ({ ...prev, refinement: next }));
			if (patch.enablePreProcess !== undefined && Object.keys(patch).length === 1) return;
			const forcePostV2 = patch.decontamStrength !== undefined && model === 'instant';
			clearTimeout(refineTimerRef.current);
			refineTimerRef.current = setTimeout(
				() => void runNonDestructiveRefine(next, locks.maskRef.current, forcePostV2),
				120,
			);
		},
		[
			locks.maskRef,
			model,
			processingPrefs.refinement,
			runNonDestructiveRefine,
			setProcessingPrefs,
		],
	);

	const handleWandChange = useCallback(
		(patch: Partial<WandConfig>) => {
			setProcessingPrefs((prev) => ({ ...prev, wand: { ...prev.wand, ...patch } }));
		},
		[setProcessingPrefs],
	);

	const handleBrushPoint = useCallback(
		(x: number, y: number) => {
			if (activeTool !== 'keep' && activeTool !== 'erase') return;
			locks.stampPoint(x, y, brushSize, activeTool === 'keep' ? 2 : 1);
		},
		[activeTool, brushSize, locks],
	);

	const handleBrushEnd = useCallback(() => {
		if (locks.endStroke()) {
			void runNonDestructiveRefine(processingPrefs.refinement, locks.maskRef.current, true);
		}
	}, [locks, processingPrefs.refinement, runNonDestructiveRefine]);

	const handleWandClick = useCallback(
		async (seedX: number, seedY: number) => {
			const origRgba = originalRgbaRef.current;
			if (!origRgba) return;
			setIsRefining(true);
			try {
				const wandOut = await runMagicWand(origRgba, seedX, seedY, processingPrefs.wand);
				if (locks.applyWandErase(wandOut.data)) {
					await runNonDestructiveRefine(
						processingPrefs.refinement,
						locks.maskRef.current,
						true,
					);
				}
			} finally {
				setIsRefining(false);
			}
		},
		[
			locks,
			processingPrefs.refinement,
			processingPrefs.wand,
			runMagicWand,
			runNonDestructiveRefine,
		],
	);

	const handleUndoLocks = useCallback(() => {
		const updated = locks.undo();
		if (updated) void runNonDestructiveRefine(processingPrefs.refinement, updated, true);
	}, [locks, processingPrefs.refinement, runNonDestructiveRefine]);

	const handleResetLocks = useCallback(() => {
		const updated = locks.resetLocks();
		if (updated) void runNonDestructiveRefine(processingPrefs.refinement, updated, false);
	}, [locks, processingPrefs.refinement, runNonDestructiveRefine]);

	return {
		activeTool,
		setActiveTool,
		brushSize,
		setBrushSize,
		hasRawBuffers,
		isRefining,
		canUndoLocks: locks.canUndo,
		hasLocks: locks.hasLocks,
		startStroke: locks.startStroke,
		attachBuffers,
		clearBuffers,
		handleClassicChange,
		handleRefinementChange,
		handleWandChange,
		handleBrushPoint,
		handleBrushEnd,
		handleWandClick,
		handleUndoLocks,
		handleResetLocks,
	};
}
