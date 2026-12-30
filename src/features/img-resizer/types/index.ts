// ═══════════════════════════════════════════════════════════════════
// PicEdit — Image Resizer v2 Types
// ═══════════════════════════════════════════════════════════════════

import type { BatchItem } from '@/types/batch';
import {
	PLATFORM_PACKS,
	RESIZE_PRESETS,
	CAROUSEL_PRESET_IDS,
	type PlatformPack,
	type ResizePreset,
	type SafeZoneType,
} from '../lib/resizePresets';

export {
	PLATFORM_PACKS,
	RESIZE_PRESETS,
	CAROUSEL_PRESET_IDS,
	type PlatformPack,
	type ResizePreset,
	type SafeZoneType,
};

/** Resize method — how the target dimensions / outputs are determined */
export type ResizeMethod = 'dimensions' | 'percentage' | 'preset' | 'pack' | 'carousel';

/** How the image fits within the target dimensions */
export type ResizeFit =
	| 'contain'
	| 'cover'
	| 'stretch'
	| 'contain-blur'
	| 'contain-gradient'
	| 'contain-mirror'
	| 'contain-solid';

/** WASM resampling filter kernel IDs (matches wasm/resizer v2 exports) */
export type ResizeFilter = 0 | 1 | 2 | 3;

/** Smart-crop anchor mode for cover / pack / carousel crops */
export type CropMode = 'auto' | 'center' | 'pin';

export interface CropRect {
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface FocalPoint {
	x: number;
	y: number;
}

export interface TargetCompliance {
	targetMaxBytes: number;
	targetMinBytes: number;
	withinBudget: boolean;
	exceededMax: boolean;
	belowMin: boolean;
	quality: number;
}

/** Resizer configuration (v2; backwards-compatible with v1 persisted JSON) */
export interface ResizerConfig {
	method: ResizeMethod;
	width: number;
	height: number;
	lockAspectRatio: boolean;
	percentage: number;
	presetId: string;
	fit: ResizeFit;
	outputFormat: 'preserve' | 'jpeg' | 'png' | 'webp';
	quality: number;
	filter: ResizeFilter;
	autoSharpen: boolean;
	cropMode: CropMode;
	fillColor: string;
	targetMaxKB: number;
	targetMinKB: number;
	filenameTemplate: string;
	packId: string;
	packPresetIds: string[];
	carouselPresetId: string;
	carouselSlides: number;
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
	filter: 0,
	autoSharpen: true,
	cropMode: 'auto',
	fillColor: '#000000',
	targetMaxKB: 0,
	targetMinKB: 0,
	filenameTemplate: '{name}-{preset}-{w}x{h}.{ext}',
	packId: 'ig-creator',
	packPresetIds: ['ig-feed-34', 'ig-feed-45', 'ig-story'],
	carouselPresetId: 'ig-feed-34',
	carouselSlides: 5,
};

/** Per-image visual-resizer override (output dims decoupled from source crop & focal pin) */
export interface PerImageOverride {
	width: number;
	height: number;
	crop?: CropRect | undefined;
	focalPoint?: FocalPoint | undefined;
}

export type PerImageDims = Map<string, PerImageOverride>;

/** An item in the resize batch */
export interface ResizeItem extends BatchItem {
	file: File;
	preview: string;
	thumbnail: string;
	originalWidth: number;
	originalHeight: number;
	result?: ResizeResult | undefined;
}

export interface ResizeResult {
	blob: Blob;
	/** Revocable blob: Object URL (zero base64 RAM overhead) */
	dataUrl: string;
	width: number;
	height: number;
	originalSize: number;
	newSize: number;
	format: string;
	targetCompliance?: TargetCompliance | undefined;
}

export interface PackOutputItem {
	presetId: string;
	label: string;
	platform: string;
	width: number;
	height: number;
	format: string;
	blob: Blob;
	url: string;
	newSize: number;
	targetCompliance?: TargetCompliance | undefined;
}

export interface CarouselSliceOutput {
	index: number;
	total: number;
	width: number;
	height: number;
	format: string;
	blob: Blob;
	url: string;
	newSize: number;
}
