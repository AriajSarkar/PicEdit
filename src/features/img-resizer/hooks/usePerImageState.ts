'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
	CropRect,
	FocalPoint,
	PerImageDims,
	ResizerConfig,
} from '@/features/img-resizer/types';
import {
	resolveItemResizerConfig,
	shouldClearManualCrops,
} from '@/features/img-resizer/lib/resizeUtils';

export function usePerImageState(configRef: React.RefObject<ResizerConfig>) {
	const [perImageDims, setPerImageDimsState] = useState<PerImageDims>(() => new Map());
	const perImageDimsRef = useRef(perImageDims);
	useEffect(() => {
		perImageDimsRef.current = perImageDims;
	}, [perImageDims]);

	const [itemOverrides, setItemOverridesState] = useState<Map<string, Partial<ResizerConfig>>>(
		() => new Map(),
	);
	const itemOverridesRef = useRef(itemOverrides);
	useEffect(() => {
		itemOverridesRef.current = itemOverrides;
	}, [itemOverrides]);

	const [selectedItemId, setSelectedItemId] = useState<string | null>(null);

	const setPerImageDims = useCallback(
		(id: string, width: number, height: number, crop?: CropRect, focalPoint?: FocalPoint) => {
			setPerImageDimsState((prev) => {
				const next = new Map(prev);
				const existing = prev.get(id);
				const resolvedFocal = focalPoint ?? existing?.focalPoint;
				next.set(id, {
					width,
					height,
					...(crop !== undefined ? { crop } : {}),
					...(resolvedFocal !== undefined ? { focalPoint: resolvedFocal } : {}),
				});
				return next;
			});
		},
		[],
	);

	const setFocalPoint = useCallback((id: string, focalPoint: FocalPoint | null) => {
		setPerImageDimsState((prev) => {
			const next = new Map(prev);
			const existing = prev.get(id);
			if (focalPoint === null) {
				if (!existing) return prev;
				if (!existing.crop && existing.width <= 0) {
					next.delete(id);
				} else {
					next.set(id, {
						width: existing.width,
						height: existing.height,
						...(existing.crop !== undefined ? { crop: existing.crop } : {}),
					});
				}
				return next;
			}
			next.set(id, {
				width: existing?.width ?? 0,
				height: existing?.height ?? 0,
				focalPoint: {
					x: Math.max(0, Math.min(1, focalPoint.x)),
					y: Math.max(0, Math.min(1, focalPoint.y)),
				},
			});
			return next;
		});
	}, []);

	const clearPerImageDims = useCallback((id: string) => {
		setPerImageDimsState((prev) => {
			if (!prev.has(id)) return prev;
			const next = new Map(prev);
			next.delete(id);
			return next;
		});
	}, []);

	const clearAllPerImageDims = useCallback(
		(preserveFocalPoints = false, skipIds?: ReadonlySet<string>) => {
			setPerImageDimsState((prev) => {
				if (prev.size === 0) return prev;
				if (!preserveFocalPoints && (!skipIds || skipIds.size === 0)) return new Map();
				const next: PerImageDims = new Map();
				for (const [id, entry] of prev.entries()) {
					if (skipIds?.has(id)) {
						next.set(id, entry);
					} else if (preserveFocalPoints && entry.focalPoint) {
						next.set(id, { width: 0, height: 0, focalPoint: entry.focalPoint });
					}
				}
				return next;
			});
		},
		[],
	);

	const clearSingleManualCrop = useCallback((id: string) => {
		setPerImageDimsState((prev) => {
			const existing = prev.get(id);
			if (!existing) return prev;
			const next = new Map(prev);
			if (existing.focalPoint) {
				next.set(id, { width: 0, height: 0, focalPoint: existing.focalPoint });
			} else {
				next.delete(id);
			}
			return next;
		});
	}, []);

	const setItemOverride = useCallback(
		(id: string, patch: Partial<ResizerConfig>) => {
			if (Object.keys(patch).length === 0) return;
			const prevOverride = itemOverridesRef.current.get(id);
			const nextOverride = { ...prevOverride, ...patch };
			const prevResolved = resolveItemResizerConfig(configRef.current, prevOverride);
			const nextResolved = resolveItemResizerConfig(configRef.current, nextOverride);
			setItemOverridesState((prev) => {
				const next = new Map(prev);
				next.set(id, nextOverride);
				return next;
			});
			if (shouldClearManualCrops(prevResolved, nextResolved)) {
				clearSingleManualCrop(id);
			}
		},
		[configRef, clearSingleManualCrop],
	);

	const resetItemOverride = useCallback(
		(id: string) => {
			const prevOverride = itemOverridesRef.current.get(id);
			if (!prevOverride) return;
			const prevResolved = resolveItemResizerConfig(configRef.current, prevOverride);
			setItemOverridesState((prev) => {
				if (!prev.has(id)) return prev;
				const next = new Map(prev);
				next.delete(id);
				return next;
			});
			if (shouldClearManualCrops(prevResolved, configRef.current)) {
				clearSingleManualCrop(id);
			}
		},
		[configRef, clearSingleManualCrop],
	);

	const clearAllOverrides = useCallback(() => {
		setItemOverridesState((prev) => (prev.size === 0 ? prev : new Map()));
	}, []);

	const removeItemState = useCallback((id: string) => {
		setPerImageDimsState((prev) => {
			if (!prev.has(id)) return prev;
			const next = new Map(prev);
			next.delete(id);
			return next;
		});
		setItemOverridesState((prev) => {
			if (!prev.has(id)) return prev;
			const next = new Map(prev);
			next.delete(id);
			return next;
		});
		setSelectedItemId((prev) => (prev === id ? null : prev));
	}, []);

	const clearAllItemState = useCallback(() => {
		setPerImageDimsState(new Map());
		setItemOverridesState(new Map());
		setSelectedItemId(null);
	}, []);

	return {
		perImageDims,
		perImageDimsRef,
		setPerImageDims,
		setFocalPoint,
		clearPerImageDims,
		clearAllPerImageDims,
		itemOverrides,
		itemOverridesRef,
		selectedItemId,
		setSelectedItemId,
		setItemOverride,
		resetItemOverride,
		clearAllOverrides,
		removeItemState,
		clearAllItemState,
	};
}
