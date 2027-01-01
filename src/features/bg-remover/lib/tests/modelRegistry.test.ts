import { describe, expect, test } from 'bun:test';
import { MODEL_HIERARCHY, MODEL_INFO } from '../../types';
import { pickAutoAiModel } from '../bgRemoverUtils';
import {
	computeModelInputDims,
	getModelCacheKey,
	getModelSpec,
	isPermissiveLicense,
	MODEL_REGISTRY,
} from '../modelRegistry';
import {
	formatOrtError,
	isCorruptModelError,
	ORT_CDN_WASM_PATHS,
	ORT_VERSION,
	resolveExecutionProviders,
	resolveOrtWasmPaths,
	selectWebGpuAdapter,
	WebGpuRuntimeError,
	type WebGpuAdapterLike,
} from '../ortInference';

const SHA1_RE = /^[0-9a-f]{40}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

describe('MODEL_REGISTRY integrity & licensing', () => {
	test('pins every model to a 40-char HF commit SHA, SHA-256 digest, and permissive license', () => {
		for (const id of MODEL_HIERARCHY) {
			const entry = MODEL_REGISTRY[id];
			const info = MODEL_INFO[id];

			expect(entry.id).toBe(id);
			expect(SHA1_RE.test(entry.revision)).toBe(true);
			expect(SHA256_RE.test(entry.sha256)).toBe(true);
			expect(entry.url).toBe(
				`https://huggingface.co/${entry.repo}/resolve/${entry.revision}/${entry.filePath}`,
			);
			expect(entry.url).not.toContain('/resolve/main/');
			expect(entry.sizeBytes).toBeGreaterThan(0);
			expect(entry.sizeBytes).toBe(info.sizeBytes);
			expect(entry.sizeLabel).toBe(info.size);
			expect(isPermissiveLicense(entry.license)).toBe(true);
			expect(entry.license).toBe(info.license);
			expect(getModelCacheKey(id, false)).toBe(
				`hf:${entry.repo}@${entry.revision}:${entry.filePath}`,
			);
		}
	});

	test('resolves birefnet_lite to the pinned 512px MIT mobile variant on mobile targets', () => {
		const desktop = getModelSpec('birefnet_lite', false);
		const mobile = getModelSpec('birefnet_lite', true);
		expect(desktop.input.width).toBe(1024);
		expect(mobile.input.width).toBe(512);
		expect(mobile.input.height).toBe(512);
		expect(SHA1_RE.test(mobile.revision)).toBe(true);
		expect(SHA256_RE.test(mobile.sha256)).toBe(true);
		expect(mobile.url).toBe(
			`https://huggingface.co/${mobile.repo}/resolve/${mobile.revision}/${mobile.filePath}`,
		);
		expect(mobile.sizeBytes).toBe(94_452_639);
		expect(desktop.alphaLevels).toEqual({ low: 8 / 255, high: 247 / 255 });
		expect(mobile.alphaLevels).toEqual({ low: 8 / 255, high: 247 / 255 });
		expect(desktop.alphaLogit).toEqual({ scale: 1.5, bias: -0.5 });
		expect(mobile.alphaLogit).toEqual({ scale: 1.5, bias: -0.5 });
		expect(MODEL_REGISTRY.u2netp.alphaLevels).toBeUndefined();
		expect(MODEL_REGISTRY.modnet.alphaLevels).toBeUndefined();
		expect(MODEL_REGISTRY.ben2.alphaLevels).toBeUndefined();
		expect(MODEL_REGISTRY.ben2.postProcess).toBe('clamp-01');
		expect(MODEL_REGISTRY.ben2.webGpuRecommended).toBe(true);
		expect(isPermissiveLicense(mobile.license)).toBe(true);
		expect(getModelCacheKey('birefnet_lite', true)).not.toBe(
			getModelCacheKey('birefnet_lite', false),
		);
	});

	test('excludes CC BY-NC / AGPL repos', () => {
		const repos = Object.values(MODEL_REGISTRY).map((entry) => entry.repo.toLowerCase());
		for (const repo of repos) {
			expect(repo).not.toContain('rmbg');
			expect(repo).not.toContain('isnet');
		}
		// PramaLLC/BEN2 is explicitly MIT-licensed and permitted for Studio Mix consensus matting.
		expect(MODEL_REGISTRY.ben2.license).toBe('MIT');
	});

	test('computes fixed and dynamic tensor dimensions accurately', () => {
		expect(computeModelInputDims(MODEL_REGISTRY.u2netp, 1920, 1080)).toEqual({
			width: 320,
			height: 320,
		});
		expect(computeModelInputDims(MODEL_REGISTRY.birefnet_lite, 1920, 1080)).toEqual({
			width: 1024,
			height: 1024,
		});

		const modnetPortrait = computeModelInputDims(MODEL_REGISTRY.modnet, 1000, 2000);
		expect(modnetPortrait).toEqual({ width: 512, height: 1024 });

		const modnetWide = computeModelInputDims(MODEL_REGISTRY.modnet, 4000, 3000);
		expect(modnetWide.width % 32).toBe(0);
		expect(modnetWide.height % 32).toBe(0);
		expect(modnetWide).toEqual({ width: 672, height: 512 });

		const modnetExtreme = computeModelInputDims(MODEL_REGISTRY.modnet, 1000, 4000);
		expect(modnetExtreme.height).toBeLessThanOrEqual(1024);
		expect(modnetExtreme.width % 32).toBe(0);
		expect(modnetExtreme.height % 32).toBe(0);
	});
});

describe('ORT wasmPaths resolution', () => {
	test('defaults to version-pinned CDN and prefixes basePath for self-hosted paths', () => {
		expect(resolveOrtWasmPaths()).toBe(ORT_CDN_WASM_PATHS);
		expect(resolveOrtWasmPaths(undefined, '/PicEdit')).toBe(ORT_CDN_WASM_PATHS);
		expect(resolveOrtWasmPaths('/wasm/ort', '')).toBe('/wasm/ort/');
		expect(resolveOrtWasmPaths('/wasm/ort/', '/PicEdit')).toBe('/PicEdit/wasm/ort/');
		expect(resolveOrtWasmPaths('wasm/ort', '/PicEdit/')).toBe('/PicEdit/wasm/ort/');
		expect(resolveOrtWasmPaths('https://example.com/ort')).toBe('https://example.com/ort/');
	});
});

describe('WebGPU adapter selection', () => {
	function makeAdapter(opts: { f16?: boolean; fallback?: boolean }): WebGpuAdapterLike {
		return {
			features: { has: (feature) => feature === 'shader-f16' && Boolean(opts.f16) },
			info: { isFallbackAdapter: Boolean(opts.fallback) },
			limits: {},
			requestDevice: () => Promise.resolve({}),
		};
	}

	test('prefers low-power shader-f16 adapter on hybrid Optimus GPUs', async () => {
		const intelF16 = makeAdapter({ f16: true });
		const nvidiaNoF16 = makeAdapter({ f16: false });
		const result = await selectWebGpuAdapter({
			requestAdapter: async (options) =>
				options?.powerPreference === 'low-power' ? intelF16 : nvidiaNoF16,
		});
		expect(result.adapter).toBe(intelF16);
		expect(result.hasShaderF16).toBe(true);
	});

	test('picks high-performance shader-f16 adapter when low-power lacks shader-f16', async () => {
		const igpuNoF16 = makeAdapter({ f16: false });
		const dgpuF16 = makeAdapter({ f16: true });
		const result = await selectWebGpuAdapter({
			requestAdapter: async (options) =>
				options?.powerPreference === 'low-power' ? igpuNoF16 : dgpuF16,
		});
		expect(result.adapter).toBe(dgpuF16);
		expect(result.hasShaderF16).toBe(true);
	});

	test('falls back to hardware adapter without shader-f16 when none exposes f16', async () => {
		const software = makeAdapter({ f16: true, fallback: true });
		const hardware = makeAdapter({ f16: false, fallback: false });
		const result = await selectWebGpuAdapter({
			requestAdapter: async (options) =>
				options?.powerPreference === 'low-power' ? software : hardware,
		});
		expect(result.adapter).toBe(hardware);
		expect(result.hasShaderF16).toBe(false);
	});
});

describe('ORT 1.31.1 provider routing & error classification', () => {
	test('pins ORT_VERSION to 1.31.1 and enforces strict provider routing', () => {
		expect(ORT_VERSION).toBe('1.31.1');
		expect(ORT_CDN_WASM_PATHS).toContain('@1.31.1/dist/');

		expect(resolveExecutionProviders(MODEL_REGISTRY.birefnet_lite, 'gpu', true)).toEqual([
			'webgpu',
		]);
		expect(resolveExecutionProviders(MODEL_REGISTRY.birefnet_lite, 'gpu', false)).toEqual([]);
		expect(resolveExecutionProviders(MODEL_REGISTRY.birefnet_lite, 'cpu', true)).toEqual([]);

		expect(resolveExecutionProviders(MODEL_REGISTRY.u2netp, 'cpu', true)).toEqual(['wasm']);
		expect(resolveExecutionProviders(MODEL_REGISTRY.u2netp, 'gpu', false)).toEqual(['wasm']);
		expect(resolveExecutionProviders(MODEL_REGISTRY.u2netp, 'gpu', true)).toEqual([
			'webgpu',
			'wasm',
		]);
		expect(resolveExecutionProviders(MODEL_REGISTRY.modnet, 'gpu', true)).toEqual([
			'webgpu',
			'wasm',
		]);
		expect(resolveExecutionProviders(MODEL_REGISTRY.modnet, 'gpu', false)).toEqual(['wasm']);
	});

	test('never routes cached birefnet_lite via pickAutoAiModel when WebGPU is unavailable', () => {
		expect(pickAutoAiModel(false, { birefnet_lite: true })).toBe('u2netp');
		expect(pickAutoAiModel(false, { birefnet_lite: true }, true)).toBe('modnet');
		expect(pickAutoAiModel(true, { birefnet_lite: true })).toBe('birefnet_lite');
	});

	test('classifies WebGPU validation, OOM, device-lost, numeric, and corrupt model errors', () => {
		const validation = formatOrtError(
			new Error('[Invalid ComputePipeline "Concat"]'),
			'Ultra AI',
			'webgpu',
		);
		expect(validation instanceof WebGpuRuntimeError).toBe(true);
		expect((validation as WebGpuRuntimeError).code).toBe('validation');
		expect(validation.message).toContain('Invalid ComputePipeline');
		expect(isCorruptModelError(validation)).toBe(false);

		const lost = formatOrtError(new Error('GPU device lost'), 'Ultra AI', 'webgpu');
		expect(lost instanceof WebGpuRuntimeError).toBe(true);
		expect((lost as WebGpuRuntimeError).code).toBe('device-lost');

		const oom = formatOrtError(
			new Error('Out of memory allocating buffer'),
			'Ultra AI',
			'webgpu',
		);
		expect(oom instanceof WebGpuRuntimeError).toBe(true);
		expect((oom as WebGpuRuntimeError).code).toBe('oom');

		const numeric = formatOrtError(new Error('123456'), 'Fast AI', 'wasm');
		expect(numeric.message).toContain('code: 123456');

		const corrupt = formatOrtError(
			new Error('Load model failed: Protobuf parsing failed.'),
			'Ultra AI',
			'webgpu',
		);
		expect(corrupt instanceof WebGpuRuntimeError).toBe(false);
		expect(isCorruptModelError(corrupt)).toBe(true);
		expect(isCorruptModelError(new Error('Network timeout'))).toBe(false);
	});
});
