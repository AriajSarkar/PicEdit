// Pure, WebWorker-safe metadata helpers for image compression.

import {
	VALID_CONTENT_CLASSES,
	type AlphaClass,
	type ContentClass,
	type ImageClassificationSummary,
	type PngEffort,
} from '@/features/img-compressor/types';

const VALID_ALPHA_CLASSES = new Set<AlphaClass>(['opaque', 'binary', 'soft']);

export const CONTENT_CLASS_LABELS: Record<ContentClass, string> = {
	PHOTO_CLEAN: 'Photo',
	PHOTO_NOISY: 'Noisy Photo',
	SCREENSHOT_TEXT: 'Screenshot',
	UI_GRAPHIC_ALPHA: 'UI Alpha',
	ICON_LOGO_FLAT: 'Icon / Logo',
	GRADIENT_ART: 'Gradient Art',
	DOCUMENT_SCAN: 'Document Scan',
};

export const PNG_EFFORT_LABELS: Record<PngEffort, string> = {
	0: 'Fast',
	1: 'Balanced',
	2: 'Max',
};

/** Parse JSON returned by `wasm/compressor`'s `classify_image()`. */
export function parseClassificationJson(raw: string): ImageClassificationSummary | undefined {
	if (!raw) return undefined;
	try {
		const parsed: unknown = JSON.parse(raw);
		if (typeof parsed !== 'object' || parsed === null) return undefined;
		const rec = parsed as Record<string, unknown>;
		const cls = rec.content_class;
		if (typeof cls !== 'string' || !VALID_CONTENT_CLASSES.has(cls as ContentClass)) {
			return undefined;
		}
		const alphaClass =
			typeof rec.alpha_class === 'string' &&
			VALID_ALPHA_CLASSES.has(rec.alpha_class as AlphaClass)
				? (rec.alpha_class as AlphaClass)
				: undefined;
		return {
			contentClass: cls as ContentClass,
			alphaClass,
			isGrayscale: typeof rec.is_grayscale === 'boolean' ? rec.is_grayscale : undefined,
			noiseSigma:
				typeof rec.noise_sigma === 'number' && Number.isFinite(rec.noise_sigma)
					? rec.noise_sigma
					: undefined,
			recommendedMaxColors:
				typeof rec.recommended_max_colors === 'number' &&
				Number.isFinite(rec.recommended_max_colors)
					? rec.recommended_max_colors
					: undefined,
			recommendedDenoise:
				typeof rec.recommended_denoise === 'boolean' ? rec.recommended_denoise : undefined,
		};
	} catch {
		return undefined;
	}
}
