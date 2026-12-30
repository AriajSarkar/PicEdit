// ═══════════════════════════════════════════════════════════════════
// PicEdit — Browser Capability Probe
//
// Detects runtime features safely (SSR-safe, cached once per session)
// so tools and the Diagnostics Drawer can surface clear inline notices.
// ═══════════════════════════════════════════════════════════════════

import { isFileShareSupported } from './shareUtils';
import { detectWasmSimdSupport } from './wasmModuleCache';
import { computePoolSize } from './workerPoolBridge';

export interface BrowserCapabilities {
	isSecureContext: boolean;
	crossOriginIsolated: boolean;
	sharedArrayBuffer: boolean;
	webAssembly: boolean;
	wasmSimd: boolean;
	offscreenCanvas: boolean;
	createImageBitmap: boolean;
	showSaveFilePicker: boolean;
	storageEstimate: boolean;
	opfs: boolean;
	shareFiles: boolean;
	avifCanvasEncode: boolean;
	hardwareConcurrency: number;
	deviceMemory: number | null;
	isMobile: boolean;
	recommendedPoolSize: number;
}

let cachedCapabilities: BrowserCapabilities | null = null;

function probeAvifEncode(): boolean {
	if (typeof document === 'undefined') return false;
	let canvas: HTMLCanvasElement | null = null;
	try {
		canvas = document.createElement('canvas');
		canvas.width = 1;
		canvas.height = 1;
		return canvas.toDataURL('image/avif').startsWith('data:image/avif');
	} catch {
		return false;
	} finally {
		if (canvas) {
			canvas.width = 0;
			canvas.height = 0;
		}
	}
}

/** Probe browser capabilities once per session (SSR-safe). */
export function probeCapabilities(): BrowserCapabilities {
	if (cachedCapabilities) return cachedCapabilities;

	const hasWindow = typeof window !== 'undefined';
	const hasNav = typeof navigator !== 'undefined';
	const navExt = hasNav
		? (navigator as Navigator & {
				deviceMemory?: number;
				storage?: { estimate?: unknown; getDirectory?: unknown };
			})
		: null;

	const isSecureContext = hasWindow ? Boolean(window.isSecureContext) : false;
	const crossOriginIsolated = hasWindow ? Boolean(window.crossOriginIsolated) : false;

	const capabilities: BrowserCapabilities = {
		isSecureContext,
		crossOriginIsolated,
		sharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
		webAssembly: typeof WebAssembly !== 'undefined',
		wasmSimd: detectWasmSimdSupport(),
		offscreenCanvas: typeof OffscreenCanvas !== 'undefined',
		createImageBitmap: typeof createImageBitmap === 'function',
		showSaveFilePicker:
			hasWindow &&
			isSecureContext &&
			typeof (window as Window & { showSaveFilePicker?: unknown }).showSaveFilePicker ===
				'function',
		storageEstimate: Boolean(
			isSecureContext && navExt?.storage && typeof navExt.storage.estimate === 'function',
		),
		opfs: Boolean(
			isSecureContext && navExt?.storage && typeof navExt.storage.getDirectory === 'function',
		),
		shareFiles: isFileShareSupported(),
		avifCanvasEncode: probeAvifEncode(),
		hardwareConcurrency: hasNav ? (navigator.hardwareConcurrency ?? 2) : 1,
		deviceMemory: navExt?.deviceMemory ?? null,
		isMobile: hasNav ? /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) : false,
		recommendedPoolSize: computePoolSize(),
	};

	if (hasWindow) {
		cachedCapabilities = capabilities;
	}
	return capabilities;
}

/** Clear cached capability probe (primarily for tests). */
export function resetCapabilitiesCache(): void {
	cachedCapabilities = null;
}
