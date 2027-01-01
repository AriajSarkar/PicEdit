// ═══════════════════════════════════════════════════════════════════
// PicEdit — Pinned ONNX Model Registry (Pure TS, Zero React)
//
// Every entry uses a verified 40-char Hugging Face commit SHA, exact
// LFS byte length, and SHA-256 digest. Only permissive Apache-2.0 / MIT
// weights are allowed (no CC BY-NC / AGPL models).
// ═══════════════════════════════════════════════════════════════════

import type { ModelLicense, ModelType } from '../types';

export type ModelNormalization = 'imagenet' | 'imagenet-max-scaled' | 'minus-one-to-one';
export type ModelPostProcess = 'min-max' | 'clamp-01' | 'sigmoid';
export type ModelExecutionProvider = 'webgpu' | 'wasm';

export interface ModelInputSpec {
	/** Fixed width for static graphs, or shortest target edge for dynamic graphs. */
	width: number;
	height: number;
	/** True when the graph supports dynamic HxW multiples of `sizeDivisibility`. */
	dynamic: boolean;
	sizeDivisibility?: number;
	maxDynamicSide?: number;
	/** True to squash-resize directly to width x height; false preserves aspect ratio. */
	squash: boolean;
}

export interface ModelRegistryEntry {
	id: ModelType;
	label: string;
	repo: string;
	revision: string;
	filePath: string;
	url: string;
	sizeBytes: number;
	sizeLabel: string;
	sha256: string;
	license: ModelLicense;
	input: ModelInputSpec;
	normalization: ModelNormalization;
	postProcess: ModelPostProcess;
	executionProviders: readonly ModelExecutionProvider[];
	webGpuRecommended: boolean;
	/** Optional lower-memory graph automatically selected on mobile browsers (e.g., 512px vs 1024px). */
	mobileVariant?: Omit<ModelRegistryEntry, 'mobileVariant'>;
}

export function isMobileModelTarget(): boolean {
	return (
		typeof navigator !== 'undefined' && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)
	);
}

const HF_BASE = 'https://huggingface.co';
const PERMISSIVE_LICENSES = new Set<string>(['Apache-2.0', 'MIT']);

function hfResolveUrl(repo: string, revision: string, filePath: string): string {
	return `${HF_BASE}/${repo}/resolve/${revision}/${filePath}`;
}

export const MODEL_REGISTRY: Record<ModelType, ModelRegistryEntry> = {
	u2netp: {
		id: 'u2netp',
		label: 'Fast AI (U²-Net-p)',
		repo: 'edgetools/u2netp',
		revision: '25dee37ab19c5b6ad64ba6578eba63f1ae07720c',
		filePath: 'u2netp.onnx',
		url: hfResolveUrl(
			'edgetools/u2netp',
			'25dee37ab19c5b6ad64ba6578eba63f1ae07720c',
			'u2netp.onnx',
		),
		sizeBytes: 4_574_861,
		sizeLabel: '4.4 MiB',
		sha256: '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8',
		license: 'Apache-2.0',
		input: {
			width: 320,
			height: 320,
			dynamic: false,
			squash: true,
		},
		normalization: 'imagenet-max-scaled',
		postProcess: 'min-max',
		executionProviders: ['wasm', 'webgpu'],
		webGpuRecommended: false,
	},
	modnet: {
		id: 'modnet',
		label: 'Portrait AI (MODNet)',
		repo: 'Xenova/modnet',
		revision: 'fa2fa546052fba4c08921230a26cc69a333fca12',
		filePath: 'onnx/model_quantized.onnx',
		url: hfResolveUrl(
			'Xenova/modnet',
			'fa2fa546052fba4c08921230a26cc69a333fca12',
			'onnx/model_quantized.onnx',
		),
		sizeBytes: 6_632_188,
		sizeLabel: '6.3 MiB',
		sha256: '92e49898c3e05a6d7a944fc67a8cb87c4aad754ffb6ebd949528c7d1105fee3a',
		license: 'Apache-2.0',
		input: {
			width: 512,
			height: 512,
			dynamic: true,
			sizeDivisibility: 32,
			maxDynamicSide: 1024,
			squash: false,
		},
		normalization: 'minus-one-to-one',
		postProcess: 'clamp-01',
		executionProviders: ['wasm', 'webgpu'],
		webGpuRecommended: false,
	},
	birefnet_lite: {
		id: 'birefnet_lite',
		label: 'Ultra AI (BiRefNet-lite)',
		repo: 'wonfy/BiRefNet_lite-ONNX-webgpu',
		revision: 'c40eaa22fb1af9edcf75c7b79d25ed8a8e901140',
		filePath: 'onnx/model_fp16.onnx',
		url: hfResolveUrl(
			'wonfy/BiRefNet_lite-ONNX-webgpu',
			'c40eaa22fb1af9edcf75c7b79d25ed8a8e901140',
			'onnx/model_fp16.onnx',
		),
		sizeBytes: 123_210_389,
		sizeLabel: '117.5 MiB',
		sha256: '2290313b335cfdb867eefac47b46aa2b225793fc3deb4da8dbc86e71e9cff2d7',
		license: 'MIT',
		input: {
			width: 1024,
			height: 1024,
			dynamic: false,
			squash: true,
		},
		normalization: 'imagenet',
		postProcess: 'sigmoid',
		executionProviders: ['webgpu', 'wasm'],
		webGpuRecommended: true,
		mobileVariant: {
			id: 'birefnet_lite',
			label: 'Ultra AI (BiRefNet-lite 512)',
			repo: 'dayfolie/birefnet-lite-512-webgpu',
			revision: '8344c12149fc5b7e7a92321e19c0dcec00e8c202',
			filePath: 'model.onnx',
			url: hfResolveUrl(
				'dayfolie/birefnet-lite-512-webgpu',
				'8344c12149fc5b7e7a92321e19c0dcec00e8c202',
				'model.onnx',
			),
			sizeBytes: 98_580_996,
			sizeLabel: '94.0 MiB',
			sha256: 'd3a900ffb9837d9473f08f6ac5ac21ad8651c9d8b1dbc00a78dcd3289941d507',
			license: 'MIT',
			input: {
				width: 512,
				height: 512,
				dynamic: false,
				squash: true,
			},
			normalization: 'imagenet',
			postProcess: 'sigmoid',
			executionProviders: ['webgpu', 'wasm'],
			webGpuRecommended: true,
		},
	},
};

export function getModelSpec(
	model: ModelType,
	isMobile = isMobileModelTarget(),
): ModelRegistryEntry {
	const entry = MODEL_REGISTRY[model];
	return isMobile && entry.mobileVariant ? entry.mobileVariant : entry;
}

export function getModelCacheKey(model: ModelType, isMobile = isMobileModelTarget()): string {
	const entry = getModelSpec(model, isMobile);
	return `hf:${entry.repo}@${entry.revision}:${entry.filePath}`;
}

export function isPermissiveLicense(license: string): license is ModelLicense {
	return PERMISSIVE_LICENSES.has(license);
}

function roundToMultiple(value: number, multiple: number): number {
	return Math.max(multiple, Math.round(value / multiple) * multiple);
}

/**
 * Computes model tensor input dimensions matching each model's contract.
 * Fixed graphs squash to `(width, height)`; dynamic graphs (MODNet) keep aspect
 * ratio with `shortest_edge = input.width`, capped at `maxDynamicSide`, aligned to `sizeDivisibility`.
 */
export function computeModelInputDims(
	spec: ModelRegistryEntry,
	srcWidth: number,
	srcHeight: number,
): { width: number; height: number } {
	const { input } = spec;
	if (!input.dynamic || srcWidth <= 0 || srcHeight <= 0) {
		return { width: input.width, height: input.height };
	}

	const div = input.sizeDivisibility ?? 32;
	const shortest = Math.min(srcWidth, srcHeight);
	let scale = input.width / shortest;
	const maxSide = input.maxDynamicSide;
	if (maxSide && Math.max(srcWidth, srcHeight) * scale > maxSide) {
		scale = maxSide / Math.max(srcWidth, srcHeight);
	}

	return {
		width: roundToMultiple(srcWidth * scale, div),
		height: roundToMultiple(srcHeight * scale, div),
	};
}
