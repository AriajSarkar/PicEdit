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
	/** Optional sigmoid-tail levels remap (`[0, 1]`) for soft matting checkpoints to remove faint haze. */
	alphaLevels?: { low: number; high: number };
	/** Optional logit calibration `sigmoid(scale * logit(p) + bias)` suppressing background fog while keeping crisp cores. */
	alphaLogit?: { scale: number; bias: number };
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
		label: 'Ultra AI (BiRefNet-lite Matting)',
		repo: 'Ariaj/birefnet-lite-matting-webgpu',
		revision: '9858c2d3136b540c2c586268ab79f18dd95b98e8',
		filePath: 'onnx/model_1024_fp16.onnx',
		url: hfResolveUrl(
			'Ariaj/birefnet-lite-matting-webgpu',
			'9858c2d3136b540c2c586268ab79f18dd95b98e8',
			'onnx/model_1024_fp16.onnx',
		),
		sizeBytes: 101_269_233,
		sizeLabel: '96.6 MiB',
		sha256: '301630a7b09920c563c1954f14848185ed5fab50c50d886a2b2812bc2219cc4c',
		license: 'MIT',
		input: {
			width: 1024,
			height: 1024,
			dynamic: false,
			squash: true,
		},
		normalization: 'imagenet',
		postProcess: 'sigmoid',
		alphaLevels: { low: 8 / 255, high: 247 / 255 },
		alphaLogit: { scale: 1.5, bias: -0.5 },
		executionProviders: ['webgpu', 'wasm'],
		webGpuRecommended: true,
		mobileVariant: {
			id: 'birefnet_lite',
			label: 'Ultra AI (BiRefNet-lite Matting 512)',
			repo: 'Ariaj/birefnet-lite-matting-webgpu',
			revision: '9858c2d3136b540c2c586268ab79f18dd95b98e8',
			filePath: 'onnx/model_512_fp16.onnx',
			url: hfResolveUrl(
				'Ariaj/birefnet-lite-matting-webgpu',
				'9858c2d3136b540c2c586268ab79f18dd95b98e8',
				'onnx/model_512_fp16.onnx',
			),
			sizeBytes: 94_452_639,
			sizeLabel: '90.1 MiB',
			sha256: 'ef2d2fae3181d404fca270d7e0efea63d01a24566523b704707538ae0793b56f',
			license: 'MIT',
			input: {
				width: 512,
				height: 512,
				dynamic: false,
				squash: true,
			},
			normalization: 'imagenet',
			postProcess: 'sigmoid',
			alphaLevels: { low: 8 / 255, high: 247 / 255 },
			alphaLogit: { scale: 1.5, bias: -0.5 },
			executionProviders: ['webgpu', 'wasm'],
			webGpuRecommended: true,
		},
	},
	ben2: {
		id: 'ben2',
		label: 'BEN2 Base',
		repo: 'Ariaj/ben2-base-webgpu',
		revision: 'b317701ad9cebb5c0c03b0b2f1158265dbd97f03',
		filePath: 'onnx/model_fp16.onnx',
		url: hfResolveUrl(
			'Ariaj/ben2-base-webgpu',
			'b317701ad9cebb5c0c03b0b2f1158265dbd97f03',
			'onnx/model_fp16.onnx',
		),
		sizeBytes: 234_827_825,
		sizeLabel: '224.0 MiB',
		sha256: '1b71cb9a270fdb24a73a88177df56ac584991ae6362beca87b92c5feeb249897',
		license: 'MIT',
		input: {
			width: 1024,
			height: 1024,
			dynamic: false,
			squash: true,
		},
		normalization: 'imagenet',
		postProcess: 'clamp-01',
		executionProviders: ['webgpu', 'wasm'],
		webGpuRecommended: true,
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
