'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Config } from '@imgly/background-removal';
import {
	DEFAULT_CLASSIC_CONFIG,
	DEFAULT_REFINEMENT_CONFIG,
	DEFAULT_SOFT_ALPHA_CONFIG,
	MODEL_INFO,
	ORT_RUNTIME_INFO,
	type ClassicCutoutConfig,
	type DeviceType,
	type ModelType,
	type ProcessingProgress,
	type RefinementConfig,
	type RemovalMode,
	type ResolvedRemovalMode,
	type RgbaBuffer,
	type SoftAlphaConfig,
	type WandConfig,
	type WebGpuStatus,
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
	computeDownloadPercent,
	formatAutoDecision,
	formatDownloadEta,
	getInferenceLoadMessage,
	isModelCachedInMeta,
	pickPreferredAiModel,
	shouldRefineClassicOutput,
	shouldRefineSoftAlphaOutput,
} from '@/features/bg-remover/lib/bgRemoverUtils';
import { preProcess } from '@/features/bg-remover/pre-refinement';
import {
	analyzeBackdrop,
	classicRemoveBg,
	magicWandCutout,
	postProcessV2,
	softAlphaRemoveBg,
} from '@/features/bg-remover/post-refinement';

const DEFAULT_PROGRESS: ProcessingProgress = {
	stage: 'complete',
	progress: 0,
	message: '',
};

const INITIAL_CACHE_MAP: Record<RemovalMode, boolean> = {
	auto: true,
	'soft-alpha': true,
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
	resolvedMode: ResolvedRemovalMode;
	autoDecision: string | null;
	durationMs: number;
}

export interface ProcessImageOptions {
	classic?: ClassicCutoutConfig;
	softAlpha?: SoftAlphaConfig;
	refinement?: RefinementConfig;
	lockMask?: Uint8Array | null;
}

function toPostV2Options(refinement: RefinementConfig, isLocalZeroMb: boolean) {
	return {
		enabled: true,
		guideRadius: isLocalZeroMb ? (refinement.hardEdgeLogo ? 2 : 0) : refinement.guideRadius,
		guideEps: refinement.guideEps,
		featherRadius: refinement.featherRadius,
		chokePx: refinement.chokePx,
		decontamStrength: refinement.decontamStrength,
		hardEdgeLogo: refinement.hardEdgeLogo,
		edgeThreshold: refinement.edgeThreshold,
		useSharedMatting: refinement.useSharedMatting,
	};
}

interface NavigatorWithGpu {
	gpu?: {
		requestAdapter?: () => Promise<unknown | null>;
	};
}

const DOWNLOAD_THROTTLE_MS = 100;
const SPEED_SAMPLE_MIN_MS = 250;

async function probeWebGpu(): Promise<'available' | 'unavailable'> {
	if (typeof navigator === 'undefined') return 'unavailable';
	const gpu = (navigator as NavigatorWithGpu).gpu;
	if (!gpu || typeof gpu.requestAdapter !== 'function') return 'unavailable';
	try {
		const adapter = await gpu.requestAdapter();
		return adapter ? 'available' : 'unavailable';
	} catch {
		return 'unavailable';
	}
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
	const [webGpuStatus, setWebGpuStatus] = useState<WebGpuStatus>('checking');
	const [lastAutoDecision, setLastAutoDecision] = useState<string | null>(null);
	const [lastResolvedMode, setLastResolvedMode] = useState<ResolvedRemovalMode | null>(null);

	const cachedModesRef = useRef<Record<RemovalMode, boolean>>(INITIAL_CACHE_MAP);
	const webGpuStatusRef = useRef<WebGpuStatus>('checking');
	const downloadStartRef = useRef(0);
	const liveBytesRef = useRef(0);
	const networkBytesRef = useRef(0);
	const lastSpeedBytesRef = useRef(0);
	const lastSpeedTimeRef = useRef(0);
	const speedRef = useRef(0);
	const lastEmitTimeRef = useRef(0);
	const throttleTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const inInferencePhaseRef = useRef(false);

	useEffect(() => {
		cachedModesRef.current = cachedModes;
	}, [cachedModes]);

	useEffect(() => {
		webGpuStatusRef.current = webGpuStatus;
	}, [webGpuStatus]);

	useEffect(() => {
		let active = true;
		void probeWebGpu().then((status) => {
			if (!active) return;
			webGpuStatusRef.current = status;
			setWebGpuStatus(status);
		});
		return () => {
			active = false;
			clearTimeout(throttleTimerRef.current);
			throttleTimerRef.current = undefined;
		};
	}, []);

	const updateProgress = useCallback((next: ProcessingProgress) => {
		setProgress(next);
	}, []);

	const resetDownloadTracking = useCallback(() => {
		const now = performance.now();
		clearTimeout(throttleTimerRef.current);
		throttleTimerRef.current = undefined;
		downloadStartRef.current = now;
		liveBytesRef.current = 0;
		networkBytesRef.current = 0;
		lastSpeedBytesRef.current = 0;
		lastSpeedTimeRef.current = now;
		speedRef.current = 0;
		lastEmitTimeRef.current = 0;
		inInferencePhaseRef.current = false;
	}, []);

	const refreshCacheStatus = useCallback(async () => {
		try {
			const entries = await modelCache.listMeta();
			const next: Record<RemovalMode, boolean> = {
				auto: true,
				'soft-alpha': true,
				instant: true,
				isnet_quint8: isModelCachedInMeta(entries, 'isnet_quint8'),
				isnet_fp16: isModelCachedInMeta(entries, 'isnet_fp16'),
				isnet: isModelCachedInMeta(entries, 'isnet'),
			};
			cachedModesRef.current = next;
			setCachedModes(next);
		} catch {
			// Leave cache status conservative when IndexedDB is unavailable.
		}
	}, []);

	useEffect(() => {
		void refreshCacheStatus();
	}, [refreshCacheStatus]);

	const isModelCached = useCallback(
		(mode: RemovalMode): boolean => {
			if (mode === 'auto' || mode === 'soft-alpha' || mode === 'instant') return true;
			return cachedModes[mode];
		},
		[cachedModes],
	);

	const preloadModel = useCallback(
		async (mode: RemovalMode): Promise<boolean> => {
			if (mode === 'auto' || mode === 'soft-alpha' || mode === 'instant') return true;
			await refreshCacheStatus();
			return cachedModesRef.current[mode];
		},
		[refreshCacheStatus],
	);

	const runAiInference = useCallback(
		async (
			sourceForAI: string | File | Blob,
			device: DeviceType,
			model: ModelType,
			myRunId: number,
		): Promise<Blob> => {
			resetDownloadTracking();

			const resolveExpectedTotal = () => {
				const effectiveDevice: DeviceType =
					device === 'gpu' && webGpuStatusRef.current === 'unavailable' ? 'cpu' : device;
				return MODEL_INFO[model].sizeBytes + ORT_RUNTIME_INFO[effectiveDevice].sizeBytes;
			};

			const initialExpectedTotal = resolveExpectedTotal();

			updateProgress({
				stage: 'downloading',
				progress: 0,
				message: `Preparing ${MODEL_INFO[model].name} (${MODEL_INFO[model].size})...`,
				bytesLoaded: 0,
				bytesTotal: initialExpectedTotal,
				elapsed: 0,
			});

			const emitDownloadProgress = (fallbackLoaded?: number, fallbackTotal?: number) => {
				if (
					cancelledRef.current ||
					myRunId !== runIdRef.current ||
					inInferencePhaseRef.current
				) {
					return;
				}

				const now = performance.now();
				const expectedTotal =
					fallbackTotal && fallbackTotal > 0 ? fallbackTotal : resolveExpectedTotal();
				const rawLoaded =
					fallbackLoaded !== undefined ? fallbackLoaded : liveBytesRef.current;
				const displayLoaded = Math.min(rawLoaded, expectedTotal);
				const elapsed = now - downloadStartRef.current;

				if (fallbackLoaded === undefined) {
					const networkBytes = networkBytesRef.current;
					if (networkBytes < lastSpeedBytesRef.current) {
						lastSpeedBytesRef.current = networkBytes;
						lastSpeedTimeRef.current = now;
					} else if (
						now - lastSpeedTimeRef.current >= SPEED_SAMPLE_MIN_MS &&
						networkBytes > lastSpeedBytesRef.current
					) {
						const dt = (now - lastSpeedTimeRef.current) / 1000;
						const instantSpeed = (networkBytes - lastSpeedBytesRef.current) / dt;
						speedRef.current =
							speedRef.current === 0
								? instantSpeed
								: speedRef.current * 0.7 + instantSpeed * 0.3;
						lastSpeedBytesRef.current = networkBytes;
						lastSpeedTimeRef.current = now;
					}
				}

				const pct = computeDownloadPercent(rawLoaded, expectedTotal);
				const speed = speedRef.current;
				const eta = formatDownloadEta(expectedTotal - displayLoaded, speed);
				const summaryParts = [
					`${formatBytes(displayLoaded)} / ${formatBytes(expectedTotal)}`,
				];
				if (speed > 0) summaryParts.push(formatSpeed(speed));
				if (eta) summaryParts.push(eta);

				lastEmitTimeRef.current = now;
				updateProgress({
					stage: 'downloading',
					progress: pct,
					message: `Downloading · ${summaryParts.join(' · ')}`,
					bytesLoaded: displayLoaded,
					bytesTotal: expectedTotal,
					...(speed > 0 ? { speed } : {}),
					elapsed,
				});
			};

			const onBytesDelta = (deltaBytes: number, fromCache = false) => {
				if (
					cancelledRef.current ||
					myRunId !== runIdRef.current ||
					inInferencePhaseRef.current
				) {
					return;
				}
				liveBytesRef.current = Math.max(0, liveBytesRef.current + deltaBytes);
				if (!fromCache) {
					networkBytesRef.current = Math.max(0, networkBytesRef.current + deltaBytes);
				}

				const elapsedSinceEmit = performance.now() - lastEmitTimeRef.current;
				if (elapsedSinceEmit >= DOWNLOAD_THROTTLE_MS) {
					clearTimeout(throttleTimerRef.current);
					throttleTimerRef.current = undefined;
					emitDownloadProgress();
				} else if (throttleTimerRef.current === undefined) {
					throttleTimerRef.current = setTimeout(() => {
						throttleTimerRef.current = undefined;
						emitDownloadProgress();
					}, DOWNLOAD_THROTTLE_MS - elapsedSinceEmit);
				}
			};

			const config: Partial<Config> = {
				device,
				model,
				output: { format: 'image/png', quality: 1 },
				progress: (progressKey: string, current: number, total: number) => {
					if (cancelledRef.current || myRunId !== runIdRef.current) return;
					const now = performance.now();

					if (progressKey.includes('fetch') || progressKey.includes('download')) {
						if (inInferencePhaseRef.current) return;
						// Ignore @imgly per-chunk 0%/lower resets once streamed bytes are ahead.
						if (liveBytesRef.current > 0 || current <= liveBytesRef.current) return;
						if (total > 0) {
							emitDownloadProgress(current, resolveExpectedTotal());
						}
						return;
					}

					inInferencePhaseRef.current = true;
					clearTimeout(throttleTimerRef.current);
					throttleTimerRef.current = undefined;

					const pct = total > 0 ? Math.round((current / total) * 100) : 0;
					const message =
						pct < 15
							? getInferenceLoadMessage(device, webGpuStatusRef.current)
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
				},
			};

			// Lazy-import @imgly only for AI modes — zero network or bundle hit in Instant mode.
			installFetchInterceptor(onBytesDelta);
			try {
				const { removeBackground } = await import('@imgly/background-removal');
				try {
					return await removeBackground(sourceForAI, config);
				} catch (firstErr) {
					const msg = firstErr instanceof Error ? firstErr.message : '';
					if (msg.includes('but got') && msg.includes('with size')) {
						await clearModelCache();
						void refreshCacheStatus();
						resetDownloadTracking();
						return await removeBackground(sourceForAI, config);
					}
					throw firstErr;
				}
			} finally {
				clearTimeout(throttleTimerRef.current);
				throttleTimerRef.current = undefined;
				uninstallFetchInterceptor();
			}
		},
		[refreshCacheStatus, resetDownloadTracking, updateProgress],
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
			const softAlphaCfg = options?.softAlpha ?? DEFAULT_SOFT_ALPHA_CONFIG;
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

				// ── Auto backdrop router (~3 ms, 0 MB local WASM) ───────────────
				let effectiveMode: ResolvedRemovalMode;
				let autoDecision: string | null = null;
				if (mode === 'auto') {
					updateProgress({
						stage: 'preprocessing',
						progress: 15,
						message: 'Analyzing backdrop...',
					});
					const analysis = await analyzeBackdrop(originalRgba);
					if (cancelledRef.current || myRunId !== runIdRef.current) return null;
					effectiveMode =
						analysis.mode === 0
							? 'soft-alpha'
							: analysis.mode === 1
								? 'instant'
								: pickPreferredAiModel(cachedModesRef.current);
					autoDecision = formatAutoDecision(effectiveMode);
					setLastAutoDecision(autoDecision);
					setLastResolvedMode(effectiveMode);
				} else {
					effectiveMode = mode;
					setLastAutoDecision(null);
					setLastResolvedMode(mode);
				}

				// ── Tier 0a: Soft Alpha Color-to-Alpha (0 MB, local WASM) ───────
				if (effectiveMode === 'soft-alpha') {
					updateProgress({
						stage: 'processing',
						progress: 40,
						message: autoDecision ?? 'Running Soft Alpha cutout (0 MB)...',
					});

					const baseMask = await softAlphaRemoveBg(originalRgba, softAlphaCfg);
					if (cancelledRef.current || myRunId !== runIdRef.current) return null;

					const refined = shouldRefineSoftAlphaOutput(refinementCfg, hasAnyLock(lockMask))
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
					return {
						dataUrl,
						baseMask,
						originalRgba,
						mode,
						resolvedMode: effectiveMode,
						autoDecision,
						durationMs,
					};
				}

				// ── Tier 0b: Instant Classic (0 MB download, local WASM) ────────
				if (effectiveMode === 'instant') {
					updateProgress({
						stage: 'processing',
						progress: 35,
						message: autoDecision ?? 'Running Instant Classic cutout (0 MB)...',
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
					return {
						dataUrl,
						baseMask,
						originalRgba,
						mode,
						resolvedMode: effectiveMode,
						autoDecision,
						durationMs,
					};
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

				const aiBlob = await runAiInference(sourceForAI, device, effectiveMode, myRunId);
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
				return {
					dataUrl,
					baseMask,
					originalRgba,
					mode,
					resolvedMode: effectiveMode,
					autoDecision,
					durationMs,
				};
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
			const isLocalZeroMb = mode === 'instant' || mode === 'soft-alpha';
			const shouldRun =
				!isLocalZeroMb ||
				forcePostV2 ||
				(mode === 'soft-alpha'
					? shouldRefineSoftAlphaOutput(refinement, hasAnyLock(lockMask))
					: shouldRefineClassicOutput(refinement, hasAnyLock(lockMask)));
			const refined = shouldRun
				? await postProcessV2(
						baseMask,
						originalRgba,
						lockMask,
						toPostV2Options(refinement, isLocalZeroMb),
					)
				: baseMask;
			const blob = await imageDataToBlob(refined.data, refined.width, refined.height);
			return blobToDataUrl(blob);
		},
		[],
	);

	/** Re-run Tier-0 `soft_alpha_remove_bg` directly from `originalRgba` + optional `post_process_v2`. */
	const recomputeSoftAlpha = useCallback(
		async (
			originalRgba: RgbaBuffer,
			softAlpha: SoftAlphaConfig,
			lockMask: Uint8Array | null,
			refinement: RefinementConfig,
		): Promise<{ dataUrl: string; baseMask: RgbaBuffer }> => {
			const baseMask = await softAlphaRemoveBg(originalRgba, softAlpha);
			const refined = shouldRefineSoftAlphaOutput(refinement, hasAnyLock(lockMask))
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
		clearTimeout(throttleTimerRef.current);
		throttleTimerRef.current = undefined;
		processingRef.current = false;
		setIsProcessing(false);
		setProgress({ stage: 'complete', progress: 0, message: 'Cancelled' });
	}, []);

	const clearAutoDecision = useCallback(() => {
		setLastAutoDecision(null);
		setLastResolvedMode(null);
	}, []);

	return {
		processImage,
		refineFromBase,
		recomputeClassic,
		recomputeSoftAlpha,
		runMagicWand,
		preloadModel,
		isModelCached,
		cachedModes,
		refreshCacheStatus,
		webGpuStatus,
		lastAutoDecision,
		lastResolvedMode,
		clearAutoDecision,
		progress,
		isProcessing,
		cancel,
	};
}
