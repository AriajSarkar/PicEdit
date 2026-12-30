// ═══════════════════════════════════════════════════════════════════
// PicEdit — Document Scanner Shared Types & Pure Helpers
// Safe to import from both main thread and Web Workers (no DOM/React).
// ═══════════════════════════════════════════════════════════════════

export interface Point2D {
	x: number;
	y: number;
}

/** Ordered quad corners: [TL, TR, BR, BL], typically normalized to [0, 1]. */
export type Quad = [Point2D, Point2D, Point2D, Point2D];

export const FULL_QUAD: Quad = [
	{ x: 0, y: 0 },
	{ x: 1, y: 0 },
	{ x: 1, y: 1 },
	{ x: 0, y: 1 },
];

export type ScanPresetId = 'original' | 'magic' | 'shadow' | 'bw' | 'gray';

export interface ScanPresetMeta {
	id: ScanPresetId;
	label: string;
	shortLabel: string;
	/** WASM preset integer matching `enhance_scan(..., preset, strength)`. */
	code: number;
	description: string;
	hasStrength: boolean;
}

export const SCAN_PRESETS: readonly ScanPresetMeta[] = [
	{
		id: 'magic',
		label: 'Magic Color',
		shortLabel: 'Magic',
		code: 1,
		description: 'Flattens shadows, boosts contrast & preserves ink color',
		hasStrength: true,
	},
	{
		id: 'original',
		label: 'Original',
		shortLabel: 'Original',
		code: 0,
		description: 'Perspective-corrected image with no color enhancement',
		hasStrength: false,
	},
	{
		id: 'shadow',
		label: 'Shadow-Removed',
		shortLabel: 'No Shadow',
		code: 2,
		description: 'Natural paper tone with harsh shadows removed',
		hasStrength: true,
	},
	{
		id: 'bw',
		label: 'Sauvola B&W',
		shortLabel: 'B&W',
		code: 3,
		description: 'Crisp black & white binarization ideal for text forms',
		hasStrength: true,
	},
	{
		id: 'gray',
		label: 'Grayscale',
		shortLabel: 'Gray',
		code: 4,
		description: 'Clean monochrome with soft ink shading',
		hasStrength: true,
	},
];

export const SCAN_PRESET_CODE: Record<ScanPresetId, number> = {
	original: 0,
	magic: 1,
	shadow: 2,
	bw: 3,
	gray: 4,
};

export interface ScannerConfig {
	preset: ScanPresetId;
	strength: number;
	autoCapture: boolean;
	openPdfAfter: boolean;
	maxEdge: number;
}

export const DEFAULT_SCANNER_CONFIG: ScannerConfig = {
	preset: 'magic',
	strength: 0.55,
	autoCapture: true,
	openPdfAfter: true,
	maxEdge: 2480,
};

export const SCANNER_CONFIG_STORAGE_KEY = 'picedit:scanner-config:v1';

const VALID_PRESETS: readonly ScanPresetId[] = ['original', 'magic', 'shadow', 'bw', 'gray'];
const VALID_MAX_EDGES = [1754, 2480, 3508];

export function sanitizeScannerConfig(
	raw: Partial<ScannerConfig>,
	defaults: ScannerConfig,
): ScannerConfig {
	const preset = VALID_PRESETS.includes(raw.preset as ScanPresetId)
		? (raw.preset as ScanPresetId)
		: defaults.preset;
	const strength =
		typeof raw.strength === 'number' && Number.isFinite(raw.strength)
			? Math.min(Math.max(raw.strength, 0), 1)
			: defaults.strength;
	const autoCapture =
		typeof raw.autoCapture === 'boolean' ? raw.autoCapture : defaults.autoCapture;
	const openPdfAfter =
		typeof raw.openPdfAfter === 'boolean' ? raw.openPdfAfter : defaults.openPdfAfter;
	const maxEdge =
		typeof raw.maxEdge === 'number' && VALID_MAX_EDGES.includes(raw.maxEdge)
			? raw.maxEdge
			: defaults.maxEdge;
	return { preset, strength, autoCapture, openPdfAfter, maxEdge };
}

export interface DetectionResult {
	found: boolean;
	isValid: boolean;
	score: number;
	sharpness: number;
	quad: Quad | null;
}

export interface ScanQuality {
	blurVariance: number;
	glareFraction: number;
	meanBrightness: number;
	shadowBalance: number;
	coverage: number;
}

export interface QualityHint {
	tone: 'warn' | 'info';
	label: string;
}

export type ScannerStep = 'capture' | 'adjust' | 'enhance';

export interface ScanPage {
	id: string;
	sourceBlob: Blob;
	sourceWidth: number;
	sourceHeight: number;
	corners: Quad;
	detectionScore: number;
	detectionValid: boolean;
	preset: ScanPresetId;
	strength: number;
	previewUrl: string;
	thumbUrl: string;
	estimatedWidth: number;
	estimatedHeight: number;
	quality: ScanQuality | null;
}

/** Parse 12-float output from `detect_document_quad`. */
export function parseDetectionOutput(out: Float32Array): DetectionResult {
	if (out.length < 12) {
		return { found: false, isValid: false, score: 0, sharpness: 0, quad: null };
	}
	const found = (out[0] ?? 0) > 0.5;
	const isValid = (out[1] ?? 0) > 0.5;
	const score = out[2] ?? 0;
	const sharpness = out[3] ?? 0;
	if (!found) {
		return { found: false, isValid: false, score, sharpness, quad: null };
	}
	const clamp = (v: number | undefined): number =>
		v !== undefined && Number.isFinite(v) ? Math.min(Math.max(v, 0), 1) : 0;
	const quad: Quad = [
		{ x: clamp(out[4]), y: clamp(out[5]) },
		{ x: clamp(out[6]), y: clamp(out[7]) },
		{ x: clamp(out[8]), y: clamp(out[9]) },
		{ x: clamp(out[10]), y: clamp(out[11]) },
	];
	return { found: true, isValid, score, sharpness, quad };
}

/** Parse 5-float output from `analyze_scan_quality`. */
export function parseQualityOutput(out: Float32Array): ScanQuality | null {
	if (out.length < 5) return null;
	return {
		blurVariance: out[0] ?? 0,
		glareFraction: out[1] ?? 0,
		meanBrightness: out[2] ?? 0,
		shadowBalance: out[3] ?? 0,
		coverage: out[4] ?? 0,
	};
}

/** Pack a normalized quad into a flat 8-float pixel-space array. */
export function quadToCornersArray(quad: Quad, scaleX: number, scaleY: number): Float32Array {
	return new Float32Array([
		quad[0].x * scaleX,
		quad[0].y * scaleY,
		quad[1].x * scaleX,
		quad[1].y * scaleY,
		quad[2].x * scaleX,
		quad[2].y * scaleY,
		quad[3].x * scaleX,
		quad[3].y * scaleY,
	]);
}

export interface QuadBoundingBox {
	x0: number;
	y0: number;
	w: number;
	h: number;
	localCorners: Float32Array;
}

/** Compute a padded pixel bounding box around a normalized quad to minimize full-res RGBA copies. */
export function computeQuadBoundingBox(
	quad: Quad,
	width: number,
	height: number,
	padPx = 4,
): QuadBoundingBox {
	const xs = quad.map((p) => p.x * width);
	const ys = quad.map((p) => p.y * height);
	const x0 = Math.max(0, Math.floor(Math.min(...xs) - padPx));
	const y0 = Math.max(0, Math.floor(Math.min(...ys) - padPx));
	const x1 = Math.min(width, Math.ceil(Math.max(...xs) + padPx));
	const y1 = Math.min(height, Math.ceil(Math.max(...ys) + padPx));
	const w = Math.max(1, x1 - x0);
	const h = Math.max(1, y1 - y0);
	const localCorners = new Float32Array([
		quad[0].x * width - x0,
		quad[0].y * height - y0,
		quad[1].x * width - x0,
		quad[1].y * height - y0,
		quad[2].x * width - x0,
		quad[2].y * height - y0,
		quad[3].x * width - x0,
		quad[3].y * height - y0,
	]);
	return { x0, y0, w, h, localCorners };
}

/** Produce concise user-facing quality hints from `analyze_scan_quality` metrics. */
export function getQualityHints(quality: ScanQuality | null): QualityHint[] {
	if (!quality) return [];
	const hints: QualityHint[] = [];
	if (quality.blurVariance < 60) {
		hints.push({ tone: 'warn', label: 'Slightly soft — try retaking steadier' });
	}
	if (quality.glareFraction > 0.08) {
		hints.push({ tone: 'warn', label: 'Glare detected — tilt away from light' });
	}
	if (quality.meanBrightness < 95) {
		hints.push({ tone: 'info', label: 'Dim lighting — Shadow-Removed helps' });
	}
	if (quality.shadowBalance < 0.72) {
		hints.push({ tone: 'info', label: 'Uneven shadow — Magic Color recommended' });
	}
	return hints;
}

/** Format a human-friendly paper/card aspect label for a rectified size. */
export function formatAspectLabel(w: number, h: number): string {
	if (w <= 0 || h <= 0) return 'Auto';
	const ratio = Math.max(w, h) / Math.min(w, h);
	if (Math.abs(ratio - 1.414) < 0.06) return h >= w ? 'A4 Portrait' : 'A4 Landscape';
	if (Math.abs(ratio - 1.294) < 0.06) return h >= w ? 'Letter' : 'Letter Wide';
	if (Math.abs(ratio - 1.586) < 0.06) return 'ID Card';
	if (Math.abs(ratio - 1.647) < 0.06) return 'Legal';
	if (Math.abs(ratio - 1.0) < 0.05) return 'Square';
	return `${ratio.toFixed(2)}:1`;
}

export interface ContainRect {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** Compute rendered content bounds of `object-contain` media inside a stage box. */
export function computeContainRect(
	boxW: number,
	boxH: number,
	mediaW: number,
	mediaH: number,
): ContainRect {
	if (boxW <= 0 || boxH <= 0 || mediaW <= 0 || mediaH <= 0) {
		return { x: 0, y: 0, w: Math.max(0, boxW), h: Math.max(0, boxH) };
	}
	const scale = Math.min(boxW / mediaW, boxH / mediaH);
	const w = mediaW * scale;
	const h = mediaH * scale;
	return { x: (boxW - w) * 0.5, y: (boxH - h) * 0.5, w, h };
}
