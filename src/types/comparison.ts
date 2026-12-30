// ═══════════════════════════════════════════════════════════════════
// Shared Comparison Results Types
// Decouples ComparisonResults from tool feature modules.
// ═══════════════════════════════════════════════════════════════════

import type { BatchItem } from './batch';

export interface ComparisonItemBase extends BatchItem {
	file: File;
	preview: string;
	thumbnail: string;
}

export interface CompressionComparisonResult {
	dataUrl: string;
	originalSize: number;
	compressedSize: number;
	compressionRatio: number;
	ssim?: number | undefined;
}

export interface CompressionComparisonItem extends ComparisonItemBase {
	result?: CompressionComparisonResult | undefined;
}

export interface ResizeComparisonResult {
	dataUrl: string;
	newSize: number;
}

export interface ResizeComparisonItem extends ComparisonItemBase {
	originalWidth: number;
	originalHeight: number;
	result?: ResizeComparisonResult | undefined;
}

export interface ConversionComparisonResult {
	dataUrl: string;
	originalFormat: string;
	outputFormat: string;
	originalSize: number;
	convertedSize: number;
	compressionRatio: number;
}

export interface ConversionComparisonItem extends ComparisonItemBase {
	result?: ConversionComparisonResult | undefined;
}
