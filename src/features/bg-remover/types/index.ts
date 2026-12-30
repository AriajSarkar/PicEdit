export type DeviceType = 'cpu' | 'gpu';
export type WebGpuStatus = 'checking' | 'available' | 'unavailable';
export type ModelType = 'isnet' | 'isnet_fp16' | 'isnet_quint8';
export type RemovalMode = 'auto' | 'soft-alpha' | 'instant' | ModelType;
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
};

export const DEFAULT_REFINEMENT_CONFIG: RefinementConfig = {
	guideRadius: 8,
	guideEps: 0.01,
	featherRadius: 1,
	chokePx: 0,
	decontamStrength: 0.85,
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
	// New compression fields
	compressionEnabled: boolean;
	compressionScale: number; // 0.1 to 1.0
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
	/** Exact first/last chunk hashes from @imgly/background-removal-data 1.7.0 resources.json */
	cacheSentinels: readonly [string, string];
}

export const ORT_RUNTIME_INFO: Record<DeviceType, { size: string; sizeBytes: number }> = {
	cpu: { size: '11.3 MiB', sizeBytes: 11_845_354 },
	gpu: { size: '22.0 MiB', sizeBytes: 23_062_350 },
};

export const ORT_RUNTIME_NOTE = 'Plus one-time ORT runtime: 11.3 MiB (CPU) or 22.0 MiB (WebGPU)';

/** Honest @imgly/background-removal-data 1.7.0 payload sizes (excluding ORT runtime). */
export const MODEL_INFO: Record<ModelType, ModelMetadata> = {
	isnet_quint8: {
		name: 'Fast AI',
		shortName: 'Fast',
		size: '42.3 MiB',
		sizeBytes: 44_348_940,
		precision: 'Good',
		description: 'IS-Net quantized (one-time download)',
		cacheSentinels: [
			'f27ae13d9f59f61a6a1b5d9a91c203f2c613346083f02072c27c91672ccda8cf',
			'b275d60a2e1790daff7c9040fd99a3897bfdf7d1550da1ccf8bea60902e9c585',
		],
	},
	isnet_fp16: {
		name: 'Balanced AI',
		shortName: 'Balanced',
		size: '84.1 MiB',
		sizeBytes: 88_152_708,
		precision: 'Better',
		description: 'IS-Net FP16 (one-time download)',
		cacheSentinels: [
			'a2a1f2d68cd58b5a6262755e434dee496fc0f27c0ba8fcbb5d57c56ffa1bb15f',
			'af8fb2b72ffb03ed999778c4de73fd4ade196890be6e0253230b198dd11e9db0',
		],
	},
	isnet: {
		name: 'Precise AI',
		shortName: 'Precise',
		size: '168.0 MiB',
		sizeBytes: 176_149_806,
		precision: 'Best',
		description: 'IS-Net FP32 (one-time download)',
		cacheSentinels: [
			'2a9f2f43b3c0b04201eebe1106da3d6871c1ea2c1eb9e55ee6b697a3f4708e2b',
			'42d63b4a2ea543a5886321042be8d3cf390412ed4daea8a972dd76e745956717',
		],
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
		description: 'Color-to-Alpha for watercolor, smoke, splatter art & logos on white',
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
	isnet_quint8: { ...MODEL_INFO.isnet_quint8, isAi: true },
	isnet_fp16: { ...MODEL_INFO.isnet_fp16, isAi: true },
	isnet: { ...MODEL_INFO.isnet, isAi: true },
};

export const MODEL_HIERARCHY: ModelType[] = ['isnet_quint8', 'isnet_fp16', 'isnet'];
export const MODE_HIERARCHY: RemovalMode[] = [
	'auto',
	'soft-alpha',
	'instant',
	'isnet_quint8',
	'isnet_fp16',
	'isnet',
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
