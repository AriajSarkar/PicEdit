'use client';

import { useCallback, useRef, useState } from 'react';
import type { LockMaskValue } from '@/features/bg-remover/types';
import {
	applyLockBrushDelta,
	countLockedPixels,
	mergeWandIntoLockMask,
} from '@/features/bg-remover/lib/bgRemoverUtils';

interface LockUndoEntry {
	indices: Uint32Array;
	prevValues: Uint8Array;
}

const MAX_UNDO_STEPS = 25;

/**
 * Sparse delta-compressed tri-state lock mask (`0 = auto, 1 = erase, 2 = keep`).
 * Keeps undo memory tiny even on 4K images (stores only modified pixels per stroke).
 */
export function useMaskLocks() {
	const maskRef = useRef<Uint8Array | null>(null);
	const dimsRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
	const undoStackRef = useRef<LockUndoEntry[]>([]);
	const activeStrokeRef = useRef<Map<number, number> | null>(null);

	const [undoCount, setUndoCount] = useState(0);
	const [lockedPixelCount, setLockedPixelCount] = useState(0);

	const syncCounters = useCallback(() => {
		setUndoCount(undoStackRef.current.length);
		setLockedPixelCount(countLockedPixels(maskRef.current));
	}, []);

	const resetForImage = useCallback(
		(width: number, height: number) => {
			maskRef.current = width > 0 && height > 0 ? new Uint8Array(width * height) : null;
			dimsRef.current = { width, height };
			undoStackRef.current = [];
			activeStrokeRef.current = null;
			syncCounters();
		},
		[syncCounters],
	);

	const clearAll = useCallback(() => {
		maskRef.current = null;
		dimsRef.current = { width: 0, height: 0 };
		undoStackRef.current = [];
		activeStrokeRef.current = null;
		syncCounters();
	}, [syncCounters]);

	const pushUndoEntry = useCallback((indices: number[], prevValues: number[]) => {
		if (indices.length === 0) return;
		const stack = undoStackRef.current;
		stack.push({
			indices: Uint32Array.from(indices),
			prevValues: Uint8Array.from(prevValues),
		});
		if (stack.length > MAX_UNDO_STEPS) {
			stack.shift();
		}
	}, []);

	const startStroke = useCallback(() => {
		activeStrokeRef.current = new Map<number, number>();
	}, []);

	const stampPoint = useCallback((x: number, y: number, radius: number, value: LockMaskValue) => {
		const mask = maskRef.current;
		const { width, height } = dimsRef.current;
		if (!mask || width <= 0 || height <= 0) return false;

		const delta = applyLockBrushDelta(mask, width, height, x, y, radius, value);
		if (delta.indices.length === 0) return false;

		const strokeMap = activeStrokeRef.current;
		if (strokeMap) {
			for (let i = 0; i < delta.indices.length; i++) {
				const idx = delta.indices[i]!;
				if (!strokeMap.has(idx)) {
					strokeMap.set(idx, delta.prevValues[i]!);
				}
			}
		}
		return true;
	}, []);

	const endStroke = useCallback(() => {
		const strokeMap = activeStrokeRef.current;
		activeStrokeRef.current = null;
		if (!strokeMap || strokeMap.size === 0) return false;

		const indices: number[] = [];
		const prevValues: number[] = [];
		for (const [idx, prev] of strokeMap) {
			indices.push(idx);
			prevValues.push(prev);
		}
		pushUndoEntry(indices, prevValues);
		syncCounters();
		return true;
	}, [pushUndoEntry, syncCounters]);

	const applyWandErase = useCallback(
		(wandRgba: Uint8Array): boolean => {
			const mask = maskRef.current;
			if (!mask) return false;
			const delta = mergeWandIntoLockMask(mask, wandRgba, 128, true);
			if (delta.indices.length === 0) return false;
			pushUndoEntry(delta.indices, delta.prevValues);
			syncCounters();
			return true;
		},
		[pushUndoEntry, syncCounters],
	);

	const undo = useCallback((): Uint8Array | null => {
		const mask = maskRef.current;
		const entry = undoStackRef.current.pop();
		if (!mask || !entry) return null;

		for (let i = 0; i < entry.indices.length; i++) {
			mask[entry.indices[i]!] = entry.prevValues[i]!;
		}
		syncCounters();
		return mask;
	}, [syncCounters]);

	const resetLocks = useCallback((): Uint8Array | null => {
		const mask = maskRef.current;
		if (!mask) return null;
		const indices: number[] = [];
		const prevValues: number[] = [];
		for (let i = 0; i < mask.length; i++) {
			if (mask[i] !== 0) {
				indices.push(i);
				prevValues.push(mask[i]!);
				mask[i] = 0;
			}
		}
		if (indices.length > 0) {
			pushUndoEntry(indices, prevValues);
		}
		syncCounters();
		return mask;
	}, [pushUndoEntry, syncCounters]);

	return {
		maskRef,
		undoCount,
		lockedPixelCount,
		hasLocks: lockedPixelCount > 0,
		canUndo: undoCount > 0,
		resetForImage,
		clearAll,
		startStroke,
		stampPoint,
		endStroke,
		applyWandErase,
		undo,
		resetLocks,
	};
}
