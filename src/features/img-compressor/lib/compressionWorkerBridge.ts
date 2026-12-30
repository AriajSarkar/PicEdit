/**
 * Compression Worker Bridge — thin wrapper around WorkerPoolBridge.
 *
 * Reconstructs Blob + revocable Object URL on the main thread from the transferred
 * ArrayBuffer (eliminates base64 dataUrl double-RAM copy inside workers).
 */

import type {
	CompressorConfig,
	ContentClass,
	TargetBudgetInfo,
} from '@/features/img-compressor/types';
import type { CompressedResult } from '@/features/img-compressor/lib/compressionUtils';
import { WorkerPoolBridge } from '@/lib/workerPoolBridge';
import { getMimeType, workerTimeout } from '@/lib/imageUtils';

// ── Bridge instance ─────────────────────────────────────────────────────────

const bridge = new WorkerPoolBridge<CompressedResult>({
	workerFactory: () =>
		new Worker(new URL('./compressionWorker.ts', import.meta.url), { type: 'module' }),
	wasmJsPath: '/wasm/compressor/compressor.js',
	wasmBgPath: '/wasm/compressor/compressor_bg.wasm',
	messageType: 'compress',
	transformResult: (r) => {
		const format = r.format as string;
		const mimeType = getMimeType(format);
		const blob = new Blob([r.arrayBuf as ArrayBuffer], { type: mimeType });
		const objectUrl = URL.createObjectURL(blob);
		return {
			blob,
			dataUrl: objectUrl,
			width: r.width as number,
			height: r.height as number,
			originalSize: r.originalSize as number,
			compressedSize: r.compressedSize as number,
			compressionRatio: r.compressionRatio as number,
			format,
			ssim: r.ssim as number | undefined,
			msSsim: r.msSsim as number | undefined,
			contentClass: r.contentClass as ContentClass | undefined,
			targetBudget: r.targetBudget as TargetBudgetInfo | undefined,
			keptOriginal: r.keptOriginal as boolean | undefined,
			metadataStripped: r.metadataStripped as boolean | undefined,
			usedNativePng: r.usedNativePng as boolean | undefined,
		};
	},
});

// ── Public API ──────────────────────────────────────────────────────────────

/**
 * Initialize the compression worker pool.
 * Safe to call multiple times — returns cached promise.
 */
export function initCompressionWorkers(): Promise<boolean> {
	return bridge.init();
}

/**
 * Compress a single image file in a background worker.
 * Falls back to main-thread compression if workers are unavailable.
 */
export async function compressImageInWorker(
	file: File,
	config: CompressorConfig,
	onProgress?: (stage: string, percent: number) => void,
): Promise<CompressedResult> {
	const timeout = workerTimeout({ fileSize: file.size });
	const result = await bridge.execute({ file, config }, onProgress, timeout);
	if (result === null) {
		console.warn('[compressor] No workers available, falling back to main thread');
		const { compressImage } = await import('./compressionUtils');
		return compressImage(file, config, onProgress);
	}
	return result;
}

/**
 * Terminate all workers and reset state. Call on unmount / cleanup.
 */
export function terminateCompressionWorkers(): void {
	bridge.terminate();
}
