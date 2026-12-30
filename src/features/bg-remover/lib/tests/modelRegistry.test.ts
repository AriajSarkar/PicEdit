import { describe, expect, test } from 'bun:test';
import { MODEL_HIERARCHY, MODEL_INFO } from '../../types';
import {
	computeModelInputDims,
	getModelCacheKey,
	isPermissiveLicense,
	MODEL_REGISTRY,
} from '../modelRegistry';
import {
	ORT_CDN_WASM_PATHS,
	resolveOrtWasmPaths,
	selectWebGpuAdapter,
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
			expect(getModelCacheKey(id)).toBe(
				`hf:${entry.repo}@${entry.revision}:${entry.filePath}`,
			);
		}
	});

	test('excludes CC BY-NC / AGPL repos', () => {
		const repos = Object.values(MODEL_REGISTRY).map((entry) => entry.repo.toLowerCase());
		for (const repo of repos) {
			expect(repo).not.toContain('rmbg');
			expect(repo).not.toContain('isnet');
			expect(repo).not.toContain('ben2');
		}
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
