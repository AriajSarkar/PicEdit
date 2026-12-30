// ═══════════════════════════════════════════════════════════════════
// PicEdit — Image Resizer Types
// ═══════════════════════════════════════════════════════════════════

import type { BatchItem } from '@/types/batch';
import { RESIZE_PRESETS, type ResizePreset } from '../lib/resizePresets';

export { RESIZE_PRESETS, type ResizePreset };

/** Resize method — how the target dimensions are determined */
export type ResizeMethod = 'dimensions' | 'percentage' | 'preset';

/** How the image fits within the target dimensions */
export type ResizeFit = 'contain' | 'cover' | 'stretch';

/** Resizer configuration */
export interface ResizerConfig {
	method: ResizeMethod;
	/** Target width (px) — used when method is 'dimensions' */
	width: number;
	/** Target height (px) — used when method is 'dimensions' */
	height: number;
	/** Lock aspect ratio */
	lockAspectRatio: boolean;
	/** Scale percentage 1-500 — used when method is 'percentage' */
	percentage: number;
	/** Preset ID — used when method is 'preset' */
	presetId: string;
	/** Fit mode */
	fit: ResizeFit;
	/** Output format (preserve = keep original) */
	outputFormat: 'preserve' | 'jpeg' | 'png' | 'webp';
	/** JPEG/WebP quality 0.1–1.0 */
	quality: number;
}

export const DEFAULT_RESIZER_CONFIG: ResizerConfig = {
	method: 'dimensions',
	width: 1920,
	height: 1080,
	lockAspectRatio: true,
	percentage: 50,
	presetId: '',
	fit: 'contain',
	outputFormat: 'preserve',
	quality: 0.9,
};

/** An item in the resize batch */
export interface ResizeItem extends BatchItem {
	file: File;
	preview: string;
	/** Tiny ~88px JPEG thumbnail for strips/lists (saves GPU memory vs full-res preview) */
	thumbnail: string;
	originalWidth: number;
	originalHeight: number;
	result?: ResizeResult;
}

export interface ResizeResult {
	blob: Blob;
	dataUrl: string;
	width: number;
	height: number;
	originalSize: number;
	newSize: number;
	format: string;
}
