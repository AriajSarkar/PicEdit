export type DeviceType = 'cpu' | 'gpu';
export type WebGpuStatus = 'checking' | 'available' | 'unavailable';
export type ModelLicense = 'Apache-2.0' | 'MIT';
export type ModelType = 'u2netp' | 'modnet' | 'birefnet_lite' | 'ben2';
export type RemovalMode =
	| 'auto'
	| 'soft-alpha'
	| 'instant'
	| 'u2netp'
	| 'modnet'
	| 'birefnet_lite'
	| 'studio';
export type ResolvedRemovalMode = Exclude<RemovalMode, 'auto'>;
export type SoftAlphaBgMode = 0 | 1 | 2;
export type BackdropRoute = 0 | 1 | 2;
export type OutputFormat = 'image/png' | 'image/jpeg' | 'image/webp';
export type BackgroundType = 'transparent' | 'solid' | 'image' | 'blur';
export type PreviewBackdrop = 'checker' | 'black' | 'white' | 'red';
export type TouchUpTool = 'none' | 'keep' | 'erase' | 'wand';
/** Tri-state lock mask matching `wasm/post-refinement`: 0 = auto, 1 = lock_bg, 2 = lock_fg. */
export type LockMaskValue = 0 | 1 | 2;

export interface RgbaBuffer {
	data: Uint8Array;
	width: number;
	height: number;
}

export interface ClassicCutoutConfig {
	tolerance: number;
	softness: number;
	removeHoles: boolean;
	despillStrength: number;
}

export interface SoftAlphaConfig {
	tolerance: number;
	softness: number;
	bgMode: SoftAlphaBgMode;
	/** Preserve enclosed white regions (e.g. flag stripes, eyes, shirts) via border flood-fill. */
	protectInteriorWhites: boolean;
}

export interface BackdropAnalysis {
	mode: BackdropRoute;
	whiteFraction: number;
	borderMad: number;
	bgColor: [number, number, number];
}

export interface BgModePrefs {
	mode: RemovalMode;
	device: DeviceType;
}

export interface RefinementConfig {
	guideRadius: number;
	guideEps: number;
	featherRadius: number;
	chokePx: number;
	decontamStrength: number;
	hardEdgeLogo: boolean;
	edgeThreshold: number;
	useSharedMatting: boolean;
	/** Opt-in pre-refinement before AI inference (disabled by default to protect trained distributions). */
	enablePreProcess: boolean;
}

export interface WandConfig {
	tolerance: number;
	softness: number;
	contiguous: boolean;
}

export interface BgProcessingPrefs {
	classic: ClassicCutoutConfig;
	softAlpha: SoftAlphaConfig;
	refinement: RefinementConfig;
	wand: WandConfig;
	previewBackdrop: PreviewBackdrop;
}

export const DEFAULT_CLASSIC_CONFIG: ClassicCutoutConfig = {
	tolerance: 18,
	softness: 8,
	removeHoles: true,
	despillStrength: 0.85,
};

export const DEFAULT_SOFT_ALPHA_CONFIG: SoftAlphaConfig = {
	tolerance: 4,
	softness: 8,
	bgMode: 0,
	protectInteriorWhites: true,
};

export const DEFAULT_REFINEMENT_CONFIG: RefinementConfig = {
	/** Guided-filter radius (0 by default so sharp BiRefNet/MODNet mattes never get halo-smeared). */
	guideRadius: 0,
	/** Tight regularization keeps crisp hair/product edges without smearing across color boundaries. */
	guideEps: 0.0005,
	/** Zero default blur avoids softening sharp edges; users can dial up feathering when desired. */
	featherRadius: 0,
	chokePx: 0,
	decontamStrength: 0.9,
	hardEdgeLogo: false,
	edgeThreshold: 12,
	useSharedMatting: false,
	enablePreProcess: false,
};

export const DEFAULT_WAND_CONFIG: WandConfig = {
	tolerance: 18,
	softness: 6,
	contiguous: true,
};

export const DEFAULT_BG_PROCESSING_PREFS: BgProcessingPrefs = {
	classic: DEFAULT_CLASSIC_CONFIG,
	softAlpha: DEFAULT_SOFT_ALPHA_CONFIG,
	refinement: DEFAULT_REFINEMENT_CONFIG,
	wand: DEFAULT_WAND_CONFIG,
	previewBackdrop: 'checker',
};

export const DEFAULT_BG_MODE_PREFS: BgModePrefs = {
	mode: 'auto',
	device: 'gpu',
};

export const BG_REMOVER_MODE_STORAGE_KEY = 'picedit:bg-remover-mode:v1';
export const BG_REMOVER_PROCESSING_STORAGE_KEY = 'picedit:bg-remover-processing:v1';

export const PASSPORT_BG_PRESETS = [
	{ color: '#FFFFFF', label: 'White (US / Schengen / India)' },
	{ color: '#E3F2FD', label: 'Light Blue (Visa / ID)' },
	{ color: '#E5E7EB', label: 'Light Gray (Studio / ID)' },
] as const;

export interface EditorState {
	backgroundType: BackgroundType;
	backgroundColor: string;
	backgroundImage: string | null;
	backgroundBlur: number;
	width: number;
	height: number;
	originalWidth: number;
	originalHeight: number;
	aspectLocked: boolean;
	rotation: number;
	flipH: boolean;
	flipV: boolean;
	cropX: number;
	cropY: number;
	cropWidth: number;
	cropHeight: number;
	outputFormat: OutputFormat;
	outputQuality: number;
	compressionEnabled: boolean;
	compressionScale: number;
}

export interface ImageInfo {
	fileName: string;
	fileSize: number;
	width: number;
	height: number;
	type: string;
}

export interface HistoryItem {
	id: string;
	originalImage: string;
	processedImage: string;
	model: RemovalMode;
	device: DeviceType;
	timestamp: number;
	editorState: EditorState;
	imageInfo: ImageInfo;
}

export type ProcessingStage =
	| 'preprocessing'
	| 'downloading'
	| 'processing'
	| 'postprocessing'
	| 'complete'
	| 'error';

export interface ProcessingProgress {
	stage: ProcessingStage;
	progress: number;
	message: string;
	/** Bytes downloaded so far (download stage only) */
	bytesLoaded?: number;
	/** Total bytes to download (download stage only) */
	bytesTotal?: number;
	/** Download speed in bytes/sec (download stage only) */
	speed?: number;
	/** Elapsed time in ms since stage started */
	elapsed?: number;
}

export interface ModelCacheStatus {
	model: ModelType;
	device: DeviceType;
	cached: boolean;
	loading: boolean;
	error: string | null;
	sizeBytes: number | null;
}

export interface ModelMetadata {
	name: string;
	shortName: string;
	size: string;
	sizeBytes: number;
	precision: string;
	description: string;
	license: ModelLicense;
	webGpuRecommended: boolean;
}

/** Exact `onnxruntime-web@1.31.1` (MIT) WASM payload sizes (uncompressed). */
export const ORT_RUNTIME_INFO: Record<DeviceType, { size: string; sizeBytes: number }> = {
	cpu: { size: '14.2 MiB', sizeBytes: 14_848_852 },
	gpu: { size: '27.4 MiB', sizeBytes: 28_747_738 },
};

export const ORT_RUNTIME_NOTE =
	'Plus one-time MIT ORT runtime: 14.2 MiB (CPU) or 27.4 MiB (WebGPU)';

/** Honest verified Hugging Face LFS payload sizes & permissive licenses. */
export const MODEL_INFO: Record<ModelType, ModelMetadata> = {
	u2netp: {
		name: 'Fast AI',
		shortName: 'Fast',
		size: '4.4 MiB',
		sizeBytes: 4_574_861,
		precision: 'Fast',
		description: 'U²-Net-p salient segmentation · Apache-2.0 (one-time download)',
		license: 'Apache-2.0',
		webGpuRecommended: false,
	},
	modnet: {
		name: 'Portrait AI',
		shortName: 'Portrait',
		size: '6.3 MiB',
		sizeBytes: 6_632_188,
		precision: 'Hair / People',
		description: 'MODNet INT8 trimap-free portrait matting · Apache-2.0 (one-time download)',
		license: 'Apache-2.0',
		webGpuRecommended: false,
	},
	birefnet_lite: {
		name: 'Ultra AI',
		shortName: 'Ultra',
		size: '96.6 MiB',
		sizeBytes: 101_269_233,
		precision: 'Best (WebGPU)',
		description: 'BiRefNet-lite-matting FP16 WebGPU alpha matting · MIT (one-time download)',
		license: 'MIT',
		webGpuRecommended: true,
	},
	ben2: {
		name: 'BEN2',
		shortName: 'BEN2',
		size: '224.0 MiB',
		sizeBytes: 234_827_825,
		precision: 'Refiner (WebGPU)',
		description: 'BEN2 Base FP16 WebGPU-clean matting · MIT (used inside Studio Mix)',
		license: 'MIT',
		webGpuRecommended: true,
	},
};

export interface ModeMetadata {
	name: string;
	shortName: string;
	size: string;
	sizeBytes: number;
	precision: string;
	description: string;
	isAi: boolean;
	license?: ModelLicense;
	webGpuRecommended?: boolean;
}

export const MODE_INFO: Record<RemovalMode, ModeMetadata> = {
	auto: {
		name: 'Auto',
		shortName: 'Auto',
		size: 'Smart',
		sizeBytes: 0,
		precision: 'Adaptive',
		description:
			'Analyzes backdrop (~3 ms): Soft Alpha for white/art, Instant for studio, AI for photos',
		isAi: false,
	},
	'soft-alpha': {
		name: 'Soft Alpha',
		shortName: 'Soft Alpha',
		size: '0 MB',
		sizeBytes: 0,
		precision: 'White / Art',
		description: 'Linear Color-to-Alpha for watercolor, smoke, splatter art & logos on white',
		isAi: false,
	},
	instant: {
		name: 'Instant',
		shortName: 'Instant',
		size: '0 MB',
		sizeBytes: 0,
		precision: 'Solid / Logo',
		description: 'Local LAB flood-fill for white sweeps, logos, screenshots & chroma screens',
		isAi: false,
	},
	u2netp: { ...MODEL_INFO.u2netp, isAi: true },
	modnet: { ...MODEL_INFO.modnet, isAi: true },
	birefnet_lite: { ...MODEL_INFO.birefnet_lite, isAi: true },
	studio: {
		name: 'Studio Mix',
		shortName: 'Studio',
		size: '321 MiB',
		sizeBytes: MODEL_INFO.birefnet_lite.sizeBytes + MODEL_INFO.ben2.sizeBytes,
		precision: 'Dual AI',
		description:
			'Consensus mix of BiRefNet-lite-matting + BEN2 — razor-sharp hair wisps & clean gaps (WebGPU)',
		isAi: true,
		license: 'MIT',
		webGpuRecommended: true,
	},
};

export const MODEL_HIERARCHY: ModelType[] = ['u2netp', 'modnet', 'birefnet_lite', 'ben2'];
export const MODE_HIERARCHY: RemovalMode[] = [
	'auto',
	'soft-alpha',
	'instant',
	'u2netp',
	'modnet',
	'birefnet_lite',
	'studio',
];

export const DEFAULT_EDITOR_STATE: EditorState = {
	backgroundType: 'transparent',
	backgroundColor: '#000000',
	backgroundImage: null,
	backgroundBlur: 0,
	width: 0,
	height: 0,
	originalWidth: 0,
	originalHeight: 0,
	aspectLocked: true,
	rotation: 0,
	flipH: false,
	flipV: false,
	cropX: 0,
	cropY: 0,
	cropWidth: 0,
	cropHeight: 0,
	outputFormat: 'image/png',
	outputQuality: 0.9,
	compressionEnabled: false,
	compressionScale: 1.0,
};

export const DEFAULT_IMAGE_INFO: ImageInfo = {
	fileName: '',
	fileSize: 0,
	width: 0,
	height: 0,
	type: '',
};

export const BG_REMOVER_EXPORT_STORAGE_KEY = 'picedit:bg-remover-export:v1';

export interface BgExportPrefs {
	outputFormat: OutputFormat;
	outputQuality: number;
	backgroundType: BackgroundType;
	backgroundColor: string;
	backgroundBlur: number;
}

export const DEFAULT_BG_EXPORT_PREFS: BgExportPrefs = {
	outputFormat: DEFAULT_EDITOR_STATE.outputFormat,
	outputQuality: DEFAULT_EDITOR_STATE.outputQuality,
	backgroundType: DEFAULT_EDITOR_STATE.backgroundType,
	backgroundColor: DEFAULT_EDITOR_STATE.backgroundColor,
	backgroundBlur: DEFAULT_EDITOR_STATE.backgroundBlur,
};

const VALID_OUTPUT_FORMATS = new Set<OutputFormat>(['image/png', 'image/jpeg', 'image/webp']);
const VALID_BG_TYPES = new Set<BackgroundType>(['transparent', 'solid', 'blur']);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function sanitizeBgExportPrefs(
	raw: Partial<BgExportPrefs>,
	defaults: BgExportPrefs,
): BgExportPrefs {
	return {
		outputFormat:
			typeof raw.outputFormat === 'string' &&
			VALID_OUTPUT_FORMATS.has(raw.outputFormat as OutputFormat)
				? (raw.outputFormat as OutputFormat)
				: defaults.outputFormat,
		outputQuality:
			typeof raw.outputQuality === 'number' && Number.isFinite(raw.outputQuality)
				? Math.max(0.1, Math.min(1, raw.outputQuality))
				: defaults.outputQuality,
		backgroundType:
			typeof raw.backgroundType === 'string' &&
			VALID_BG_TYPES.has(raw.backgroundType as BackgroundType)
				? (raw.backgroundType as BackgroundType)
				: defaults.backgroundType,
		backgroundColor:
			typeof raw.backgroundColor === 'string' && HEX_COLOR_RE.test(raw.backgroundColor)
				? raw.backgroundColor
				: defaults.backgroundColor,
		backgroundBlur:
			typeof raw.backgroundBlur === 'number' && Number.isFinite(raw.backgroundBlur)
				? Math.max(0, Math.min(50, Math.round(raw.backgroundBlur)))
				: defaults.backgroundBlur,
	};
}
