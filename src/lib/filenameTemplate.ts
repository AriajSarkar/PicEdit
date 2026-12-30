// ═══════════════════════════════════════════════════════════════════
// PicEdit — Shared Batch Filename Template Formatter
// Pure utility (zero React / DOM deps) usable in main thread and workers.
// ═══════════════════════════════════════════════════════════════════

import { sanitizeFilename } from './fileUtils';

export const DEFAULT_FILENAME_TEMPLATE = '{name}-{preset}-{w}x{h}.{ext}';

export interface FilenameTemplateContext {
	originalName: string;
	preset?: string | undefined;
	platform?: string | undefined;
	width: number;
	height: number;
	index?: number | undefined;
	total?: number | undefined;
	ext: string;
	date?: string | undefined;
}

export const FILENAME_TEMPLATE_TOKENS = [
	'{name}',
	'{preset}',
	'{platform}',
	'{ratio}',
	'{w}',
	'{h}',
	'{idx}',
	'{idx2}',
	'{total}',
	'{date}',
	'{ext}',
] as const;

function stripExtension(filename: string): string {
	const clean = sanitizeFilename(filename);
	const dot = clean.lastIndexOf('.');
	return dot > 0 ? clean.slice(0, dot) : clean;
}

function gcd(a: number, b: number): number {
	let x = Math.abs(Math.round(a));
	let y = Math.abs(Math.round(b));
	while (y !== 0) {
		const t = y;
		y = x % y;
		x = t;
	}
	return x || 1;
}

function formatRatio(width: number, height: number): string {
	if (width <= 0 || height <= 0) return '1x1';
	const d = gcd(width, height);
	const rw = Math.round(width / d);
	const rh = Math.round(height / d);
	if (rw > 32 || rh > 32) {
		return width >= height
			? `${Math.round((width / height) * 10) / 10}x1`
			: `1x${Math.round((height / width) * 10) / 10}`;
	}
	return `${rw}x${rh}`;
}

function normalizeExt(ext: string): string {
	const lower = ext.trim().toLowerCase().replace(/^\./, '');
	if (lower === 'jpeg') return 'jpg';
	return lower.replace(/[^a-z0-9]/g, '') || 'png';
}

function slugPart(value: string, fallback: string): string {
	const cleaned = value
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9_-]+/g, '-')
		.replace(/-+/g, '-')
		.replace(/^-|-$/g, '');
	return cleaned || fallback;
}

function formatDateIso(override?: string): string {
	if (override && /^\d{4}-\d{2}-\d{2}$/.test(override)) return override;
	const now = new Date();
	const y = String(now.getUTCFullYear());
	const m = String(now.getUTCMonth() + 1).padStart(2, '0');
	const d = String(now.getUTCDate()).padStart(2, '0');
	return `${y}-${m}-${d}`;
}

/**
 * Expand a user filename template into a safe, sanitized filename.
 * Collapses duplicate dashes, guards against zip-slip, and preserves extension.
 */
export function formatFilenameTemplate(template: string, ctx: FilenameTemplateContext): string {
	const safeTemplate = template.trim() || DEFAULT_FILENAME_TEMPLATE;
	const base = slugPart(stripExtension(ctx.originalName), 'image');
	const preset = slugPart(ctx.preset ?? '', 'resized');
	const platform = slugPart(ctx.platform ?? '', 'custom');
	const w = String(Math.max(1, Math.round(ctx.width)));
	const h = String(Math.max(1, Math.round(ctx.height)));
	const idxNum = Math.max(1, Math.floor(ctx.index ?? 1));
	const idx = String(idxNum);
	const idx2 = idx.padStart(2, '0');
	const total = String(Math.max(idxNum, Math.floor(ctx.total ?? 1)));
	const ext = normalizeExt(ctx.ext);
	const date = formatDateIso(ctx.date);
	const ratio = formatRatio(ctx.width, ctx.height);

	const expanded = safeTemplate.replace(/\{([a-z0-9]+)\}/gi, (match, token: string) => {
		switch (token.toLowerCase()) {
			case 'name':
				return base;
			case 'preset':
				return preset;
			case 'platform':
				return platform;
			case 'ratio':
				return ratio;
			case 'w':
				return w;
			case 'h':
				return h;
			case 'idx':
				return idx;
			case 'idx2':
				return idx2;
			case 'total':
				return total;
			case 'date':
				return date;
			case 'ext':
				return ext;
			default:
				return match;
		}
	});

	const stripped = expanded
		.replace(/[\\/:*?"<>|]+/g, '-')
		.replace(/-+/g, '-')
		.replace(/^\.+/, '');

	const hasExt = stripped.toLowerCase().endsWith(`.${ext}`);
	const withExt = hasExt ? stripped : `${stripped.replace(/\.+$/, '')}.${ext}`;

	// Cap basename to 100 chars while preserving extension
	const dot = withExt.lastIndexOf('.');
	const stem =
		(dot > 0 ? withExt.slice(0, dot) : withExt).replace(/^-|-$/g, '').slice(0, 100) || 'image';

	return sanitizeFilename(`${stem}.${ext}`);
}
