'use client';

import { memo } from 'react';
import { calculateOutputDimensions, findPreset } from '@/features/img-resizer/lib/resizeUtils';
import { VisualResizerInner } from './VisualResizerInner';
import type { VisualResizerProps } from './utils/types';

/**
 * Thin wrapper resolving per-image output dims, crop rect, focal pin, and safe-zone guide.
 */
export const VisualResizer = memo(function VisualResizer({
	items,
	selectedIndex,
	onSelectIndex,
	config,
	onResize,
	onFocalChange,
	onToggleAspectLock,
	disabled = false,
	perImageDims,
	viewStateCache,
	onClose,
	fillHeight = false,
}: VisualResizerProps) {
	const item = items[selectedIndex];
	if (!item) return null;

	const override = perImageDims?.get(item.id);
	const computed = calculateOutputDimensions(item.originalWidth, item.originalHeight, config);
	const effectiveW = override && override.width > 0 ? override.width : computed.width;
	const effectiveH = override && override.height > 0 ? override.height : computed.height;
	const preset = config.method === 'preset' ? findPreset(config.presetId) : undefined;
	const safeZone = preset?.safeZone ?? 'none';

	return (
		<VisualResizerInner
			key={`${item.id}-${config.method}-${config.presetId}-${config.fit}`}
			imageId={item.id}
			file={item.file}
			imageSrc={item.preview}
			originalWidth={item.originalWidth}
			originalHeight={item.originalHeight}
			config={config}
			effectiveW={effectiveW}
			effectiveH={effectiveH}
			initialCrop={override?.crop}
			initialFocal={override?.focalPoint}
			safeZone={safeZone}
			onResize={onResize}
			onFocalChange={onFocalChange}
			onToggleAspectLock={onToggleAspectLock}
			disabled={disabled}
			items={items}
			selectedIndex={selectedIndex}
			onSelectIndex={onSelectIndex}
			viewStateCache={viewStateCache}
			onClose={onClose}
			fillHeight={fillHeight}
		/>
	);
});

export type { VisualResizerProps } from './utils/types';
