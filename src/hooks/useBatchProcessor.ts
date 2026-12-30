'use client';

import { useState, useCallback, useRef, useMemo, useEffect } from 'react';
import type { BatchItem, BatchItemStatus, ProcessFn } from '@/types/batch';

export type { BatchItem, BatchItemStatus, ProcessFn };

interface UseBatchProcessorOptions<T extends BatchItem> {
	/** The async function that processes a single item */
	processFn: ProcessFn<T>;
	/** Max concurrent items (defaults to min(hardwareConcurrency, 6)) */
	maxConcurrency?: number;
	/** Optional decoded-byte estimator enabling memory-aware backpressure */
	estimateBytes?: (item: T) => number;
	/** Called when an item is removed (for cleanup like revoking URLs) */
	onRemove?: (item: T) => void;
	/** Called when all items are cleared */
	onClear?: (items: T[]) => void;
}

// ── Adaptive progress throttle & memory budget ──────────────────────────────

const MOBILE_MEMORY_BUDGET_BYTES = 128 * 1024 * 1024;
const DESKTOP_MEMORY_BUDGET_BYTES = 384 * 1024 * 1024;

function getProgressThrottleMs(itemCount: number): number {
	if (itemCount <= 10) return 50;
	if (itemCount <= 30) return 150;
	return 300;
}

function getMemoryBudgetBytes(): number {
	if (typeof navigator === 'undefined') return DESKTOP_MEMORY_BUDGET_BYTES;
	const memGb = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
	const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
	return isMobile || (memGb !== undefined && memGb <= 4)
		? MOBILE_MEMORY_BUDGET_BYTES
		: DESKTOP_MEMORY_BUDGET_BYTES;
}

function resetItemToPending<T extends BatchItem>(item: T): T {
	return {
		...item,
		status: 'pending' as const,
		progress: 0,
		stage: '',
		error: undefined,
	};
}

// ─── Hook ────────────────────────────────────────────────────────────────────

export function useBatchProcessor<T extends BatchItem>({
	processFn,
	maxConcurrency: rawMaxConcurrency = typeof navigator !== 'undefined'
		? (navigator.hardwareConcurrency ?? 4)
		: 4,
	estimateBytes,
	onRemove,
	onClear,
}: UseBatchProcessorOptions<T>) {
	const maxConcurrency = Math.max(
		1,
		Math.min(Number.isFinite(rawMaxConcurrency) ? Math.floor(rawMaxConcurrency) : 4, 6),
	);
	const [items, setItems] = useState<T[]>([]);
	const [isProcessing, setIsProcessing] = useState(false);

	const itemsRef = useRef(items);
	useEffect(() => {
		itemsRef.current = items;
	}, [items]);

	// Coalesced progress updates via requestAnimationFrame (with adaptive throttle)
	const progressQueue = useRef<Map<string, { stage: string; progress: number }>>(new Map());
	const progressRafRef = useRef<number | null>(null);
	const progressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const lastFlushAtRef = useRef(0);

	// Memory-aware backpressure state
	const inFlightBytesRef = useRef(0);
	const inFlightCountRef = useRef(0);
	const memoryWaitersRef = useRef<(() => void)[]>([]);

	const abortControllers = useRef<Map<string, AbortController>>(new Map());
	const batchAbortRef = useRef<AbortController | null>(null);

	const cancelScheduledFlush = useCallback(() => {
		if (progressRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
			cancelAnimationFrame(progressRafRef.current);
			progressRafRef.current = null;
		}
		if (progressTimerRef.current !== null) {
			clearTimeout(progressTimerRef.current);
			progressTimerRef.current = null;
		}
	}, []);

	const notifyMemoryWaiters = useCallback(() => {
		const waiters = memoryWaitersRef.current;
		if (waiters.length === 0) return;
		memoryWaitersRef.current = [];
		for (const wake of waiters) wake();
	}, []);

	useEffect(() => cancelScheduledFlush, [cancelScheduledFlush]);

	const flushProgress = useCallback(() => {
		cancelScheduledFlush();
		const updates = new Map(progressQueue.current);
		progressQueue.current.clear();
		if (updates.size === 0) return;
		lastFlushAtRef.current = Date.now();
		setItems((prev) =>
			prev.map((i) => {
				const u = updates.get(i.id);
				if (!u) return i;
				if (i.status === 'done' || i.status === 'error') return i;
				if (u.progress <= i.progress && i.stage === u.stage) return i;
				return { ...i, stage: u.stage, progress: u.progress };
			}),
		);
	}, [cancelScheduledFlush]);

	const throttledProgress = useCallback(
		(id: string, stage: string, percent: number) => {
			progressQueue.current.set(id, { stage, progress: percent });
			if (progressRafRef.current !== null || progressTimerRef.current !== null) return;

			const throttle = getProgressThrottleMs(itemsRef.current.length);
			const elapsed = Date.now() - lastFlushAtRef.current;
			const waitMs = Math.max(0, throttle - elapsed);

			if (waitMs === 0 && typeof requestAnimationFrame === 'function') {
				progressRafRef.current = requestAnimationFrame(flushProgress);
			} else {
				progressTimerRef.current = setTimeout(() => {
					progressTimerRef.current = null;
					if (typeof requestAnimationFrame === 'function') {
						progressRafRef.current = requestAnimationFrame(flushProgress);
					} else {
						flushProgress();
					}
				}, waitMs);
			}
		},
		[flushProgress],
	);

	// ── Add / Remove ────────────────────────────────────────────────────────

	const addItems = useCallback((newItems: T[]) => {
		setItems((prev) => [...prev, ...newItems]);
	}, []);

	const removeItem = useCallback(
		(id: string) => {
			const ctrl = abortControllers.current.get(id);
			if (ctrl) {
				ctrl.abort();
				abortControllers.current.delete(id);
			}
			setItems((prev) => {
				const item = prev.find((i) => i.id === id);
				if (item && onRemove) onRemove(item);
				const next = prev.filter((i) => i.id !== id);
				itemsRef.current = next;
				return next;
			});
		},
		[onRemove],
	);

	const clearAll = useCallback(() => {
		abortControllers.current.forEach((ctrl) => ctrl.abort());
		abortControllers.current.clear();
		batchAbortRef.current?.abort();
		batchAbortRef.current = null;
		progressQueue.current.clear();
		cancelScheduledFlush();
		if (onClear) onClear(itemsRef.current);
		itemsRef.current = [];
		setItems([]);
		setIsProcessing(false);
		notifyMemoryWaiters();
	}, [onClear, cancelScheduledFlush, notifyMemoryWaiters]);

	// ── Process ─────────────────────────────────────────────────────────────

	const processOne = useCallback(
		async (id: string) => {
			const item = itemsRef.current.find((i) => i.id === id);
			if (!item) return;

			const estBytes = estimateBytes ? Math.max(0, estimateBytes(item)) : 0;
			const budgetBytes = getMemoryBudgetBytes();

			while (
				estBytes > 0 &&
				inFlightCountRef.current >= 1 &&
				inFlightBytesRef.current + estBytes > budgetBytes &&
				!batchAbortRef.current?.signal.aborted
			) {
				await new Promise<void>((resolve) => {
					memoryWaitersRef.current.push(resolve);
				});
			}

			if (batchAbortRef.current?.signal.aborted) return;
			if (!itemsRef.current.some((i) => i.id === id)) return;

			const controller = new AbortController();
			abortControllers.current.set(id, controller);

			const batchSignal = batchAbortRef.current?.signal ?? null;
			const onBatchAbort = () => controller.abort();
			if (batchSignal) {
				if (batchSignal.aborted) {
					controller.abort();
				} else {
					batchSignal.addEventListener('abort', onBatchAbort, { once: true });
				}
			}

			inFlightCountRef.current += 1;
			inFlightBytesRef.current += estBytes;

			setItems((prev) =>
				prev.map((i) =>
					i.id === id
						? {
								...i,
								status: 'processing' as const,
								stage: 'Starting',
								progress: 0,
								error: undefined,
							}
						: i,
				),
			);

			try {
				if (controller.signal.aborted) {
					throw new DOMException('Cancelled', 'AbortError');
				}

				const freshItem = itemsRef.current.find((i) => i.id === id) ?? item;
				const updates = await processFn(
					{ ...freshItem },
					controller.signal,
					(stage, pct) => {
						if (controller.signal.aborted) return;
						throttledProgress(id, stage, pct);
					},
				);

				if (controller.signal.aborted) {
					throw new DOMException('Cancelled', 'AbortError');
				}

				progressQueue.current.delete(id);
				setItems((prev) =>
					prev.map((i) =>
						i.id === id
							? {
									...i,
									...updates,
									status: 'done' as const,
									stage: 'Done',
									progress: 100,
								}
							: i,
					),
				);
			} catch (err) {
				const isAbort =
					controller.signal.aborted ||
					(err instanceof DOMException && err.name === 'AbortError');

				progressQueue.current.delete(id);
				setItems((prev) =>
					prev.map((i) =>
						i.id === id
							? {
									...i,
									status: isAbort ? ('pending' as const) : ('error' as const),
									stage: isAbort ? '' : 'Failed',
									progress: 0,
									error: isAbort ? undefined : String(err),
								}
							: i,
					),
				);
			} finally {
				batchSignal?.removeEventListener('abort', onBatchAbort);
				abortControllers.current.delete(id);
				inFlightCountRef.current = Math.max(0, inFlightCountRef.current - 1);
				inFlightBytesRef.current = Math.max(0, inFlightBytesRef.current - estBytes);
				notifyMemoryWaiters();
			}
		},
		[processFn, throttledProgress, estimateBytes, notifyMemoryWaiters],
	);

	const runQueue = useCallback(
		async (queueIds: string[]) => {
			if (queueIds.length === 0) return;

			setIsProcessing(true);
			batchAbortRef.current = new AbortController();

			let cursor = 0;
			const runNext = async (): Promise<void> => {
				while (cursor < queueIds.length) {
					if (batchAbortRef.current?.signal.aborted) return;
					const id = queueIds[cursor++];
					if (!id) continue;
					if (!itemsRef.current.some((i) => i.id === id)) continue;
					await processOne(id);
				}
			};

			const workerCount = Math.min(maxConcurrency, queueIds.length);
			await Promise.all(Array.from({ length: workerCount }, () => runNext()));

			flushProgress();
			batchAbortRef.current = null;
			setIsProcessing(false);
		},
		[processOne, maxConcurrency, flushProgress],
	);

	const processAll = useCallback(async () => {
		const pendingIds = itemsRef.current
			.filter((i) => i.status === 'pending' || i.status === 'error')
			.map((i) => i.id);
		await runQueue(pendingIds);
	}, [runQueue]);

	// ── Retry (synchronous ref update — no setTimeout(0) race) ─────────────

	const retryOne = useCallback(
		async (id: string) => {
			itemsRef.current = itemsRef.current.map((i) =>
				i.id === id ? resetItemToPending(i) : i,
			);
			setItems((prev) => prev.map((i) => (i.id === id ? resetItemToPending(i) : i)));
			await processOne(id);
		},
		[processOne],
	);

	const retryAll = useCallback(async () => {
		const retryIds = new Set(
			itemsRef.current
				.filter((i) => i.status === 'error' || i.status === 'done')
				.map((i) => i.id),
		);
		if (retryIds.size === 0) return;

		itemsRef.current = itemsRef.current.map((i) =>
			retryIds.has(i.id) ? resetItemToPending(i) : i,
		);
		setItems((prev) => prev.map((i) => (retryIds.has(i.id) ? resetItemToPending(i) : i)));

		const orderedIds = itemsRef.current.filter((i) => retryIds.has(i.id)).map((i) => i.id);
		await runQueue(orderedIds);
	}, [runQueue]);

	// ── Cancel ──────────────────────────────────────────────────────────────

	const cancelOne = useCallback(
		(id: string) => {
			abortControllers.current.get(id)?.abort();
			notifyMemoryWaiters();
		},
		[notifyMemoryWaiters],
	);

	const cancelAll = useCallback(() => {
		batchAbortRef.current?.abort();
		abortControllers.current.forEach((ctrl) => ctrl.abort());
		progressQueue.current.clear();
		cancelScheduledFlush();
		setIsProcessing(false);
		notifyMemoryWaiters();
	}, [cancelScheduledFlush, notifyMemoryWaiters]);

	// ── Derived counts ─────────────────────────────────────────────────────

	const processingCount = useMemo(
		() => items.filter((i) => i.status === 'processing').length,
		[items],
	);
	const pendingCount = useMemo(() => items.filter((i) => i.status === 'pending').length, [items]);
	const doneCount = useMemo(() => items.filter((i) => i.status === 'done').length, [items]);
	const errorCount = useMemo(() => items.filter((i) => i.status === 'error').length, [items]);
	const retryableCount = useMemo(
		() => items.filter((i) => i.status === 'done' || i.status === 'error').length,
		[items],
	);

	return {
		items,
		setItems,
		addItems,
		removeItem,
		clearAll,
		processOne,
		processAll,
		retryOne,
		retryAll,
		cancelOne,
		cancelAll,
		isProcessing,
		processingCount,
		pendingCount,
		doneCount,
		errorCount,
		retryableCount,
	};
}
