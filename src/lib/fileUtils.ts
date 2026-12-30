// ═══════════════════════════════════════════════════════════════════
// PicEdit — Shared File Utilities
// ═══════════════════════════════════════════════════════════════════

/**
 * Sanitize a filename to prevent path traversal, control characters,
 * or invalid separators when downloading, sharing, or zipping files.
 */
export function sanitizeFilename(name: string): string {
	const stripped = name
		.replace(/[\\/]+/g, '_')
		// oxlint-disable-next-line no-control-regex
		.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '')
		.replace(/\.{2,}/g, '.')
		.trim()
		.replace(/^[.\s]+|[.\s]+$/g, '');
	return stripped || 'file';
}

/**
 * Build an output filename by stripping any existing extension and appending
 * a suffix plus normalized format extension.
 */
export function getOutputFilename(originalName: string, suffix: string, format: string): string {
	const normalizedFormat = format.trim().toLowerCase().replace(/^\./, '');
	const ext = normalizedFormat === 'jpeg' ? 'jpg' : normalizedFormat || 'bin';
	const lastDot = originalName.lastIndexOf('.');
	const rawBase = lastDot > 0 ? originalName.slice(0, lastDot) : originalName;
	const baseName = sanitizeFilename(rawBase);
	const cleanSuffix = suffix ? (suffix.startsWith('-') ? suffix : `-${suffix}`) : '';
	return `${baseName}${cleanSuffix}.${ext}`;
}
