'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Config } from '@imgly/background-removal';
import {
	DEFAULT_CLASSIC_CONFIG,
	DEFAULT_REFINEMENT_CONFIG,
	MODEL_INFO,
	type ClassicCutoutConfig,
	type DeviceType,
	type ModelType,
	type ProcessingProgress,
	type RefinementConfig,
	type RemovalMode,
	type RgbaBuffer,
	type WandConfig,
} from '@/features/bg-remover/types';
import { formatBytes, formatSpeed, blobToDataUrl } from '@/lib/imageUtils';
import {
	installFetchInterceptor,
	uninstallFetchInterceptor,
	clearModelCache,
	modelCache,
} from '@/features/bg-remover/lib/modelCache';
import {
	dataUrlToImageData,
	blobToImageData,
	imageDataToBlob,
	upsampleMaskToSize,
} from '@/features/bg-remover/lib/dataConversion';
import {
	isModelCachedInMeta,
	shouldRefineClassicOutput,
} from '@/features/bg-remover/lib/bgRemoverUtils';
import { preProcess } from '@/features/bg-remover/pre-refinement';
import {
	classicRemoveBg,
	magicWandCutout,
	postProcessV2,
} from '@/features/bg-remover/post-refinement';

const DEFAULT_PROGRESS: ProcessingProgress = {
	stage: 'complete',
	progress: 0,
	message: '',
};

const INITIAL_CACHE_MAP: Record<RemovalMode, boolean> = {
	instant: true,
	isnet_quint8: false,
	isnet_fp16: false,
	isnet: false,
};

export interface RemovalResult {
	dataUrl: string;
	baseMask: RgbaBuffer;
	originalRgba: RgbaBuffer;
	mode: RemovalMode;
	durationMs: number;
}

export interface ProcessImageOptions {
	classic?: ClassicCutoutConfig;
	refinement?: RefinementConfig;
	lockMask?: Uint8Array | null;
}

function toPostV2Options(refinement: RefinementConfig, isInstant: boolean) {
	return {
		enabled: true,
		guideRadius: isInstant ? (refinement.hardEdgeLogo ? 2 : 0) : refinement.guideRadius,
		guideEps: refinement.guideEps,
		featherRadius: refinement.featherRadius,
		chokePx: refinement.chokePx,
		decontamStrength: refinement.decontamStrength,
		hardEdgeLogo: refinement.hardEdgeLogo,
		edgeThreshold: refinement.edgeThreshold,
		useSharedMatting: refinement.useSharedMatting,
	};
}

function hasAnyLock(lockMask: Uint8Array | null | undefined): boolean {
	if (!lockMask) return false;
	for (let i = 0; i < lockMask.length; i++) {
		if (lockMask[i] !== 0) return true;
	}
	return false;
}

export function useBackgroundRemoval() {
	const processingRef = useRef(false);
	const cancelledRef = useRef(false);
	const runIdRef = useRef(0);
	const [isProcessing, setIsProcessing] = useState(false);
	const [progress, setProgress] = useState<ProcessingProgress>(DEFAULT_PROGRESS);
	const [cachedModes, setCachedModes] = useState<Record<RemovalMode, boolean>>(INITIAL_CACHE_MAP);

	const downloadStartRef = useRef(0);
	const lastBytesRef = useRef(0);
	const lastSpeedTimeRef = useRef(0);
	const speedRef = useRef(0);

	const updateProgress = useCallback((next: ProcessingProgress) => {
		setProgress(next);
	}, []);

	const refreshCacheStatus = useCallback(async () => {
		try {
			const entries = await modelCache.listMeta();
			setCachedModes({
				instant: true,
				isnet_quint8: isModelCachedInMeta(entries, 'isnet_quint8'),
				isnet_fp16: isModelCachedInMeta(entries, 'isnet_fp16'),
				isnet: isModelCachedInMeta(entries, 'isnet'),
			});
		} catch {
			// Leave cache status conservative when IndexedDB is unavailable.
		}
	}, []);

	useEffect(() => {
		void refreshCacheStatus();
	}, [refreshCacheStatus]);

	const isModelCached = useCallback(
		(mode: RemovalMode): boolean => {
			if (mode === 'instant') return true;
			return cachedModes[mode];
		},
		[cachedModes],
	);

	const preloadModel = useCallback(
		async (mode: RemovalMode): Promise<boolean> => {
			if (mode === 'instant') return true;
			await refreshCacheStatus();
			return cachedModes[mode];
		},
		[cachedModes, refreshCacheStatus],
	);

	const runAiInference = useCallback(
		async (
			sourceForAI: string | File | Blob,
			device: DeviceType,
			model: ModelType,
		): Promise<Blob> => {
			downloadStartRef.current = performance.now();
			lastBytesRef.current = 0;
			lastSpeedTimeRef.current = performance.now();
			speedRef.current = 0;

			updateProgress({
				stage: 'downloading',
				progress: 0,
				message: `Loading ${MODEL_INFO[model].name} (${MODEL_INFO[model].size})...`,
			});

			const config: Partial<Config> = {
				device,
				model,
				output: { format: 'image/png', quality: 1 },
				progress: (progressKey: string, current: number, total: number) => {
					const pct = total > 0 ? Math.round((current / total) * 100) : 0;
					const now = performance.now();

					if (progressKey.includes('fetch') || progressKey.includes('download')) {
						const elapsed = now - downloadStartRef.current;
						if (
							now - lastSpeedTimeRef.current > 200 &&
							current > lastBytesRef.current
						) {
							const dt = (now - lastSpeedTimeRef.current) / 1000;
							const instantSpeed = (current - lastBytesRef.current) / dt;
							speedRef.current =
								speedRef.current === 0
									? instantSpeed
									: speedRef.current * 0.7 + instantSpeed * 0.3;
							lastBytesRef.current = current;
							lastSpeedTimeRef.current = now;
						}
						const speedStr =
							speedRef.current > 0 ? ` - ${formatSpeed(speedRef.current)}` : '';
						updateProgress({
							stage: 'downloading',
							progress: pct,
							message: `Downloading: ${formatBytes(current)} / ${formatBytes(total)}${speedStr}`,
							bytesLoaded: current,
							bytesTotal: total,
							speed: speedRef.current,
							elapsed,
						});
					} else {
						const message =
							pct < 15
								? `Loading model into ${device === 'gpu' ? 'GPU' : 'CPU'}...`
								: pct < 40
									? 'Running segmentation network...'
									: pct < 70
										? 'Computing foreground mask...'
										: pct < 95
											? 'Generating alpha matte...'
											: 'Finalizing mask output...';
						updateProgress({
							stage: 'processing',
							progress: pct,
							message,
							elapsed: now - downloadStartRef.current,
						});
					}
				},
			};

			// Lazy-import @imgly only for AI modes — zero network or bundle hit in Instant mode.
			installFetchInterceptor();
			try {
				const { removeBackground } = await import('@imgly/background-removal');
				try {
					return await removeBackground(sourceForAI, config);
				} catch (firstErr) {
					const msg = firstErr instanceof Error ? firstErr.message : '';
					if (msg.includes('but got') && msg.includes('with size')) {
						await clearModelCache();
						void refreshCacheStatus();
						return await removeBackground(sourceForAI, config);
					}
					throw firstErr;
				}
			} finally {
				uninstallFetchInterceptor();
			}
		},
		[refreshCacheStatus, updateProgress],
	);

	const processImage = useCallback(
		async (
			imageSource: string | File | Blob,
			device: DeviceType,
			mode: RemovalMode,
			originalImageDataUrl?: string,
			options?: ProcessImageOptions,
		): Promise<RemovalResult | null> => {
			if (processingRef.current) return null;
			processingRef.current = true;
			cancelledRef.current = false;
			const myRunId = ++runIdRef.current;
			const t0 = performance.now();
			const classicCfg = options?.classic ?? DEFAULT_CLASSIC_CONFIG;
			const refinementCfg = options?.refinement ?? DEFAULT_REFINEMENT_CONFIG;
			const lockMask = options?.lockMask ?? null;
			setIsProcessing(true);

			try {
				const origDataUrl =
					originalImageDataUrl || (typeof imageSource === 'string' ? imageSource : null);
				const originalRgba = origDataUrl
					? await dataUrlToImageData(origDataUrl)
					: await blobToImageData(imageSource as Blob);

				if (cancelledRef.current || myRunId !== runIdRef.current) return null;

				// ── Tier 0: Instant Classic (0 MB download, local WASM) ─────────
				if (mode === 'instant') {
					updateProgress({
						stage: 'processing',
						progress: 35,
						message: 'Running Instant Classic cutout (0 MB)...',
					});

					const baseMask = await classicRemoveBg(originalRgba, classicCfg);
					if (cancelledRef.current || myRunId !== runIdRef.current) return null;

					const refined = shouldRefineClassicOutput(refinementCfg, hasAnyLock(lockMask))
						? await postProcessV2(
								baseMask,
								originalRgba,
								lockMask,
								toPostV2Options(refinementCfg, true),
							)
						: baseMask;

					const blob = await imageDataToBlob(refined.data, refined.width, refined.height);
					const dataUrl = await blobToDataUrl(blob);
					const durationMs = performance.now() - t0;
					updateProgress({
						stage: 'complete',
						progress: 100,
						message: `Done in ${Math.round(durationMs)}ms (0 MB downloaded)`,
						elapsed: durationMs,
					});
					return { dataUrl, baseMask, originalRgba, mode, durationMs };
				}

				// ── AI Modes: Optional pre-process (OFF by default) ─────────────
				let sourceForAI: string | File | Blob = imageSource;
				if (refinementCfg.enablePreProcess) {
					updateProgress({
						stage: 'preprocessing',
						progress: 35,
						message: 'Applying optional pre-enhancement...',
					});
					try {
						const enhanced = await preProcess(originalRgba);
						sourceForAI = await imageDataToBlob(
							enhanced.data,
							enhanced.width,
							enhanced.height,
						);
					} catch (err) {
						console.warn('[pipeline] Pre-processing failed, using original:', err);
					}
				}

				if (cancelledRef.current || myRunId !== runIdRef.current) return null;

				const aiBlob = await runAiInference(sourceForAI, device, mode);
				void refreshCacheStatus();
				if (cancelledRef.current || myRunId !== runIdRef.current) return null;

				// ── Stage 3: Upsample mask to native resolution + post_process_v2 ─
				updateProgress({
					stage: 'postprocessing',
					progress: 20,
					message: 'Matching mask to native resolution...',
				});

				const rawMask = await blobToImageData(aiBlob);
				const baseMask =
					rawMask.width === originalRgba.width && rawMask.height === originalRgba.height
						? rawMask
						: upsampleMaskToSize(rawMask, originalRgba.width, originalRgba.height);

				updateProgress({
					stage: 'postprocessing',
					progress: 55,
					message: 'Refining edges & decontaminating foreground...',
				});

				const refined = await postProcessV2(
					baseMask,
					originalRgba,
					lockMask,
					toPostV2Options(refinementCfg, false),
				);
				if (cancelledRef.current || myRunId !== runIdRef.current) return null;

				const finalBlob = await imageDataToBlob(
					refined.data,
					refined.width,
					refined.height,
				);
				const dataUrl = await blobToDataUrl(finalBlob);
				const durationMs = performance.now() - t0;
				updateProgress({
					stage: 'complete',
					progress: 100,
					message: 'Done!',
					elapsed: durationMs,
				});
				return { dataUrl, baseMask, originalRgba, mode, durationMs };
			} catch (error) {
				if (cancelledRef.current || myRunId !== runIdRef.current) {
					updateProgress({ stage: 'complete', progress: 0, message: 'Cancelled' });
					return null;
				}
				const msg = error instanceof Error ? error.message : 'Processing failed';
				updateProgress({ stage: 'error', progress: 0, message: msg });
				return null;
			} finally {
				if (myRunId === runIdRef.current) {
					processingRef.current = false;
					setIsProcessing(false);
				}
			}
		},
		[refreshCacheStatus, runAiInference, updateProgress],
	);

	/** Non-destructively re-run `post_process_v2` from stored `baseMask` + `originalRgba`. */
	const refineFromBase = useCallback(
		async (
			baseMask: RgbaBuffer,
			originalRgba: RgbaBuffer,
			lockMask: Uint8Array | null,
			mode: RemovalMode,
			refinement: RefinementConfig,
			forcePostV2 = false,
		): Promise<string> => {
			const isInstant = mode === 'instant';
			const shouldRun =
				!isInstant ||
				forcePostV2 ||
				shouldRefineClassicOutput(refinement, hasAnyLock(lockMask));
			const refined = shouldRun
				? await postProcessV2(
						baseMask,
						originalRgba,
						lockMask,
						toPostV2Options(refinement, isInstant),
					)
				: baseMask;
			const blob = await imageDataToBlob(refined.data, refined.width, refined.height);
			return blobToDataUrl(blob);
		},
		[],
	);

	/** Re-run Tier-0 `classic_remove_bg` directly from `originalRgba` + optional `post_process_v2`. */
	const recomputeClassic = useCallback(
		async (
			originalRgba: RgbaBuffer,
			classic: ClassicCutoutConfig,
			lockMask: Uint8Array | null,
			refinement: RefinementConfig,
		): Promise<{ dataUrl: string; baseMask: RgbaBuffer }> => {
			const baseMask = await classicRemoveBg(originalRgba, classic);
			const refined = shouldRefineClassicOutput(refinement, hasAnyLock(lockMask))
				? await postProcessV2(
						baseMask,
						originalRgba,
						lockMask,
						toPostV2Options(refinement, true),
					)
				: baseMask;
			const blob = await imageDataToBlob(refined.data, refined.width, refined.height);
			return { dataUrl: await blobToDataUrl(blob), baseMask };
		},
		[],
	);

	const runMagicWand = useCallback(
		async (
			originalRgba: RgbaBuffer,
			seedX: number,
			seedY: number,
			wand: WandConfig,
		): Promise<RgbaBuffer> => {
			return magicWandCutout(originalRgba, {
				seedX,
				seedY,
				tolerance: wand.tolerance,
				softness: wand.softness,
				contiguous: wand.contiguous,
			});
		},
		[],
	);

	const cancel = useCallback(() => {
		cancelledRef.current = true;
		runIdRef.current++;
		processingRef.current = false;
		setIsProcessing(false);
		setProgress({ stage: 'complete', progress: 0, message: 'Cancelled' });
	}, []);

	return {
		processImage,
		refineFromBase,
		recomputeClassic,
		runMagicWand,
		preloadModel,
		isModelCached,
		cachedModes,
		refreshCacheStatus,
		progress,
		isProcessing,
		cancel,
	};
}
