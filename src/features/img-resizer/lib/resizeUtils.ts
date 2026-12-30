/**
 * Image Resizer — barrel re-export.
 */

export {
	applyFit,
	calculateOutputDimensions,
	clampCropRect,
	computeCarouselSlices,
	computeCarouselStripRect,
	computeContainRect,
	computeCropRectFromFocus,
	getCoverTargetDimensions,
	getPresetDimensions,
	isCropFrameMode,
	isExactTargetFit,
	isSmartFillFit,
} from './dimensions';
export { resizeImage } from './resizeImage';
export {
	RESIZER_CONFIG_STORAGE_KEY,
	hasItemOverride,
	resolveItemResizerConfig,
	sanitizeResizerConfig,
	shouldClearManualCrops,
} from './configSanitizer';
export { findPack, findPreset, resolvePackPresets } from './resizePresets';
