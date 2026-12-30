'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useMaskLocks } from '@/features/bg-remover/hooks/useMaskLocks';
import {
	DEFAULT_BG_PROCESSING_PREFS,
	type BgProcessingPrefs,
	type ClassicCutoutConfig,
	type RefinementConfig,
	type RemovalMode,
	type ResolvedRemovalMode,
	type RgbaBuffer,
	type SoftAlphaConfig,
	type TouchUpTool,
	type WandConfig,
} from '@/features/bg-remover/types';

interface UseBgRefinementOptions {
	model: RemovalMode;
	resolvedMode: ResolvedRemovalMode | null;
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
	recomputeSoftAlpha: (
		originalRgba: RgbaBuffer,
		softAlpha: SoftAlphaConfig,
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
 * Coordinates non-destructive `post_process_v2`, Tier-0 Soft Alpha / Classic parameter updates,
 * Keep/Erase brush strokes, and Magic Wand erases against stored raw RGBA buffers.
 */
export function useBgRefinement({
	model,
	resolvedMode,
	processingPrefs,
	setProcessingPrefs,
	refineFromBase,
	recomputeClassic,
	recomputeSoftAlpha,
	runMagicWand,
	onRefinedImage,
}: UseBgRefinementOptions) {
	const effectiveMode: ResolvedRemovalMode =
		model === 'auto' ? (resolvedMode ?? 'instant') : model;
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
					effectiveMode,
					nextRefinement,
					forcePostV2,
				);
				if (seq === refineSeqRef.current) onRefinedImage(dataUrl);
			} finally {
				if (seq === refineSeqRef.current) setIsRefining(false);
			}
		},
		[effectiveMode, onRefinedImage, refineFromBase],
	);

	const runClassicUpdate = useCallback(
		async (nextClassic: ClassicCutoutConfig) => {
			const origRgba = originalRgbaRef.current;
			if (!origRgba || effectiveMode !== 'instant') return;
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
		[
			effectiveMode,
			locks.maskRef,
			onRefinedImage,
			processingPrefs.refinement,
			recomputeClassic,
		],
	);

	const runSoftAlphaUpdate = useCallback(
		async (nextSoftAlpha: SoftAlphaConfig) => {
			const origRgba = originalRgbaRef.current;
			if (!origRgba || effectiveMode !== 'soft-alpha') return;
			const seq = ++refineSeqRef.current;
			setIsRefining(true);
			try {
				const { dataUrl, baseMask } = await recomputeSoftAlpha(
					origRgba,
					nextSoftAlpha,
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
		[
			effectiveMode,
			locks.maskRef,
			onRefinedImage,
			processingPrefs.refinement,
			recomputeSoftAlpha,
		],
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

	const handleSoftAlphaChange = useCallback(
		(patch: Partial<SoftAlphaConfig>) => {
			const next = { ...processingPrefs.softAlpha, ...patch };
			setProcessingPrefs((prev) => ({ ...prev, softAlpha: next }));
			clearTimeout(refineTimerRef.current);
			refineTimerRef.current = setTimeout(() => void runSoftAlphaUpdate(next), 120);
		},
		[processingPrefs.softAlpha, runSoftAlphaUpdate, setProcessingPrefs],
	);

	const handleRefinementChange = useCallback(
		(patch: Partial<RefinementConfig>) => {
			const next = { ...processingPrefs.refinement, ...patch };
			setProcessingPrefs((prev) => ({ ...prev, refinement: next }));
			if (patch.enablePreProcess !== undefined && Object.keys(patch).length === 1) return;
			const isLocalZeroMb = effectiveMode === 'soft-alpha' || effectiveMode === 'instant';
			if (
				isLocalZeroMb &&
				patch.decontamStrength !== undefined &&
				Object.keys(patch).length === 1
			) {
				return;
			}
			const forcePostV2 = effectiveMode === 'soft-alpha';
			clearTimeout(refineTimerRef.current);
			refineTimerRef.current = setTimeout(
				() => void runNonDestructiveRefine(next, locks.maskRef.current, forcePostV2),
				120,
			);
		},
		[
			effectiveMode,
			locks.maskRef,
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

	const handleResetDefaults = useCallback(() => {
		clearTimeout(refineTimerRef.current);
		const defaults = DEFAULT_BG_PROCESSING_PREFS;
		setProcessingPrefs((prev) => ({
			...prev,
			classic: defaults.classic,
			softAlpha: defaults.softAlpha,
			refinement: defaults.refinement,
			wand: defaults.wand,
		}));
		const origRgba = originalRgbaRef.current;
		if (!origRgba) return;
		if (effectiveMode === 'instant') {
			void (async () => {
				const seq = ++refineSeqRef.current;
				setIsRefining(true);
				try {
					const { dataUrl, baseMask } = await recomputeClassic(
						origRgba,
						defaults.classic,
						locks.maskRef.current,
						defaults.refinement,
					);
					if (seq === refineSeqRef.current) {
						baseMaskRef.current = baseMask;
						onRefinedImage(dataUrl);
					}
				} finally {
					if (seq === refineSeqRef.current) setIsRefining(false);
				}
			})();
			return;
		}
		if (effectiveMode === 'soft-alpha') {
			void (async () => {
				const seq = ++refineSeqRef.current;
				setIsRefining(true);
				try {
					const { dataUrl, baseMask } = await recomputeSoftAlpha(
						origRgba,
						defaults.softAlpha,
						locks.maskRef.current,
						defaults.refinement,
					);
					if (seq === refineSeqRef.current) {
						baseMaskRef.current = baseMask;
						onRefinedImage(dataUrl);
					}
				} finally {
					if (seq === refineSeqRef.current) setIsRefining(false);
				}
			})();
			return;
		}
		void runNonDestructiveRefine(defaults.refinement, locks.maskRef.current, false);
	}, [
		effectiveMode,
		locks.maskRef,
		onRefinedImage,
		recomputeClassic,
		recomputeSoftAlpha,
		runNonDestructiveRefine,
		setProcessingPrefs,
	]);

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
		handleSoftAlphaChange,
		handleRefinementChange,
		handleWandChange,
		handleBrushPoint,
		handleBrushEnd,
		handleWandClick,
		handleUndoLocks,
		handleResetLocks,
		handleResetDefaults,
	};
}
