import type { PostRefinementWasmModule } from '@/types/wasm';

export interface PostRefinementWasmV3Module extends PostRefinementWasmModule {
	post_process_v3: (
		mask_rgba: Uint8Array,
		original_rgba: Uint8Array,
		lock_mask: Uint8Array,
		width: number,
		height: number,
		guide_radius: number,
		guide_eps: number,
		feather_radius: number,
		choke_px: number,
		decontam_strength: number,
		hard_edge_logo: boolean,
		edge_threshold: number,
		use_shared_matting: boolean,
		preserve_rgb: boolean,
	) => Uint8Array;
	soft_alpha_remove_bg_v2: (
		rgba: Uint8Array,
		width: number,
		height: number,
		tolerance: number,
		softness: number,
		bg_mode: number,
		protect_interior_whites: boolean,
		despill_strength: number,
	) => Uint8Array;
}

export interface PostProcessingConfig {
	enabled: boolean;
	/** Guided filter window radius (default 0 to preserve high-res neural matte edges) */
	guideRadius: number;
	/** Guided filter regularization epsilon (default 0.01) */
	guideEps: number;
	/** Scharr edge strength threshold for hard-edge/logo mode (default 12) */
	edgeThreshold: number;
	/** Unknown-band feather radius (default 1, range 0..5) */
	featherRadius: number;
}

export interface PostProcessV2Config extends PostProcessingConfig {
	/** Unknown-band choke/expand in pixels (-5..+5) */
	chokePx: number;
	/** Germer et al. (2020) foreground decontamination strength (0..1, default 0.85) */
	decontamStrength: number;
	/** Opt-in Scharr hard-edge / logo sharpening (default false for hair/portraits) */
	hardEdgeLogo: boolean;
	/** Opt-in upgraded Shared Matting inside unknown band (default false) */
	useSharedMatting: boolean;
	/** Preserve unmixed/despilled RGB from `maskRgba` and skip Germer decontamination (default false). */
	preserveRgb?: boolean;
}

export interface ClassicBgParams {
	tolerance: number;
	softness: number;
	removeHoles: boolean;
	despillStrength: number;
}

export interface MagicWandParams {
	seedX: number;
	seedY: number;
	tolerance: number;
	softness: number;
	contiguous: boolean;
}

export interface SoftAlphaBgParams {
	tolerance: number;
	softness: number;
	bgMode: 0 | 1 | 2;
	/** Preserve enclosed white regions via border-connected flood fill (default true). */
	protectInteriorWhites?: boolean;
	/** Chroma/color despill strength in `[0, 1]` (default 0.5). */
	despillStrength?: number;
}

export const DEFAULT_POST_PROCESSING_CONFIG: PostProcessingConfig = {
	enabled: true,
	guideRadius: 0,
	guideEps: 0.0005,
	edgeThreshold: 12,
	featherRadius: 0,
};

export const DEFAULT_POST_PROCESS_V2_CONFIG: PostProcessV2Config = {
	...DEFAULT_POST_PROCESSING_CONFIG,
	chokePx: 0,
	decontamStrength: 0.9,
	hardEdgeLogo: false,
	useSharedMatting: false,
	preserveRgb: false,
};

export type PostProcessMessage =
	| {
			type: 'init';
			wasmJsUrl: string;
			wasmBgUrl: string;
	  }
	| {
			type: 'process';
			requestId: number;
			maskRgba: ArrayBuffer;
			originalRgba: ArrayBuffer;
			width: number;
			height: number;
			config: PostProcessingConfig;
	  }
	| {
			type: 'process_v2';
			requestId: number;
			maskRgba: ArrayBuffer;
			originalRgba: ArrayBuffer;
			lockMask: ArrayBuffer;
			width: number;
			height: number;
			config: PostProcessV2Config;
	  }
	| {
			type: 'decontaminate';
			requestId: number;
			rgba: ArrayBuffer;
			width: number;
			height: number;
			strength: number;
	  }
	| {
			type: 'classic';
			requestId: number;
			rgba: ArrayBuffer;
			width: number;
			height: number;
			params: ClassicBgParams;
	  }
	| {
			type: 'wand';
			requestId: number;
			rgba: ArrayBuffer;
			width: number;
			height: number;
			params: MagicWandParams;
	  }
	| {
			type: 'soft_alpha';
			requestId: number;
			rgba: ArrayBuffer;
			width: number;
			height: number;
			params: SoftAlphaBgParams;
	  }
	| {
			type: 'analyze_backdrop';
			requestId: number;
			rgba: ArrayBuffer;
			width: number;
			height: number;
	  };

export type PostProcessResult =
	| { type: 'ready' }
	| {
			type: 'result';
			requestId: number;
			rgba: ArrayBuffer;
			width: number;
			height: number;
	  }
	| {
			type: 'analysis';
			requestId: number;
			stats: ArrayBuffer;
	  }
	| {
			type: 'error';
			requestId?: number;
			message: string;
	  };
