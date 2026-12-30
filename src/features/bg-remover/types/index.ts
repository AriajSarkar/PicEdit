export type DeviceType = 'cpu' | 'gpu';
export type ModelType = 'isnet' | 'isnet_fp16' | 'isnet_quint8';
export type OutputFormat = 'image/png' | 'image/jpeg' | 'image/webp';
export type BackgroundType = 'transparent' | 'solid' | 'image' | 'blur';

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
	model: ModelType;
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

export const MODEL_INFO: Record<
	ModelType,
	{ name: string; size: string; sizeBytes: number; precision: string }
> = {
	isnet_quint8: { name: 'Fast', size: '~20MB', sizeBytes: 20 * 1024 * 1024, precision: 'Good' },
	isnet_fp16: {
		name: 'Balanced',
		size: '~40MB',
		sizeBytes: 40 * 1024 * 1024,
		precision: 'Better',
	},
	isnet: { name: 'Precise', size: '~80MB', sizeBytes: 80 * 1024 * 1024, precision: 'Best' },
};

export const MODEL_HIERARCHY: ModelType[] = ['isnet_quint8', 'isnet_fp16', 'isnet'];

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
