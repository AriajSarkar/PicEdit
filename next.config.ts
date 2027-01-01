import type { NextConfig } from 'next';

// Only set basePath for GitHub Pages. Vercel serves at root "/".
// Set PAGES_BASE_PATH="/PicEdit" in the GH Pages workflow; leave unset elsewhere.
const basePath = process.env.PAGES_BASE_PATH || '';

const nextConfig: NextConfig = {
	output: 'export',
	images: { unoptimized: true },
	...(basePath ? { basePath, assetPrefix: `${basePath}/` } : {}),
	env: {
		NEXT_PUBLIC_BASE_PATH: basePath,
	},
	// Use ORT's extern-wasm builds so Turbopack does not emit 42+ MiB of unused
	// `ort-wasm-*.wasm` binaries into `_next/static/media/` (runtime loads from CDN).
	turbopack: {
		resolveAlias: {
			'onnxruntime-web/webgpu': './node_modules/onnxruntime-web/dist/ort.webgpu.min.mjs',
			'onnxruntime-web/wasm': './node_modules/onnxruntime-web/dist/ort.wasm.min.mjs',
		},
	},
};

export default nextConfig;
