'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
	DEFAULT_CLASSIC_CONFIG,
	DEFAULT_REFINEMENT_CONFIG,
	DEFAULT_SOFT_ALPHA_CONFIG,
	MODEL_INFO,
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
	deleteModelCacheEntry,
	ensureModel,
	getCachedModelMap,
	preloadModel as preloadStoredModel,
	type ModelDownloadProgress,
} from '@/features/bg-remover/lib/modelStore';
import {
	detectWebGpuSupport,
	isCorruptModelError,
	runInferenceInWorker,
	terminateInferenceWorker,
	WebGpuRuntimeError,
} from '@/features/bg-remover/lib/inferenceClient';
import { getModelSpec, type ModelExecutionProvider } from '@/features/bg-remover/lib/modelRegistry';
import { computeWorkingDimensions, fuseConsensusMasks } from '@/features/bg-remover/lib/ortTensor';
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
	pickAutoAiModel,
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
	u2netp: false,
	modnet: false,
	birefnet_lite: false,
	studio: false,
};

const MAX_NATIVE_SIDE_DESKTOP = 4096;
const MAX_NATIVE_SIDE_MOBILE = 2048;

export interface RemovalResult {
	dataUrl: string;
	baseMask: RgbaBuffer;
	originalRgba: RgbaBuffer;
	mode: RemovalMode;
	resolvedMode: ResolvedRemovalMode;
	autoDecision: string | null;
	executionProvider: ModelExecutionProvider | null;
	durationMs: number;
}

export interface ProcessImageOptions {
	classic?: ClassicCutoutConfig;
	softAlpha?: SoftAlphaConfig;
	refinement?: RefinementConfig;
	lockMask?: Uint8Array | null;
	forceRetryGpu?: boolean;
}

function toPostV2Options(
	refinement: RefinementConfig,
	isLocalZeroMb: boolean,
	resolvedMode?: RemovalMode,
) {
	// High-res neural mattes (`birefnet_lite`, `modnet`) and Tier-0 cutouts already have crisp edges;
	// keep wide guided filtering and heuristic shared matting off high-res mattes so hair/bokeh never smears.
	const needsCoarseSnap = resolvedMode === 'u2netp';
	const isHighResUltra =
		!isLocalZeroMb && (resolvedMode === 'birefnet_lite' || resolvedMode === 'studio');
	const guideRadius =
		refinement.hardEdgeLogo && (isLocalZeroMb || needsCoarseSnap)
			? 2
			: !isLocalZeroMb && needsCoarseSnap
				? Math.min(refinement.guideRadius > 0 ? refinement.guideRadius : 3, 3)
				: 0;
	return {
		enabled: true,
		guideRadius,
		guideEps: refinement.guideEps,
		featherRadius: refinement.featherRadius,
		chokePx: refinement.chokePx,
		decontamStrength: refinement.decontamStrength,
		hardEdgeLogo: refinement.hardEdgeLogo,
		edgeThreshold: refinement.edgeThreshold,
		useSharedMatting: isHighResUltra ? false : refinement.useSharedMatting,
		preserveRgb: isLocalZeroMb,
	};
}

function getMaxWorkingSide(): number {
	if (typeof navigator !== 'undefined' && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)) {
		return MAX_NATIVE_SIDE_MOBILE;
	}
	return MAX_NATIVE_SIDE_DESKTOP;
}

function hasAnyLock(lockMask: Uint8Array | null | undefined): boolean {
	if (!lockMask) return false;
	for (let i = 0; i < lockMask.length; i++) {
		if (lockMask[i] !== 0) return true;
	}
	return false;
}

function isAbortError(error: unknown): boolean {
	return error instanceof DOMException && error.name === 'AbortError';
}

export interface ProcessingProgressStore {
	getSnapshot: () => ProcessingProgress;
	subscribe: (listener: () => void) => () => void;
	set: (next: ProcessingProgress) => void;
}

function createProgressStore(initial: ProcessingProgress): ProcessingProgressStore {
	let current = initial;
	const listeners = new Set<() => void>();
	return {
		getSnapshot: () => current,
		subscribe: (listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		set: (next) => {
			current = next;
			for (const listener of listeners) listener();
		},
	};
}

export function useBackgroundRemoval() {
	const processingRef = useRef(false);
	const cancelledRef = useRef(false);
	const runIdRef = useRef(0);
	const activeAbortRef = useRef<AbortController | null>(null);
	const [isProcessing, setIsProcessing] = useState(false);
	const [progressStore] = useState<ProcessingProgressStore>(() =>
		createProgressStore(DEFAULT_PROGRESS),
	);
	const [cachedModes, setCachedModes] = useState<Record<RemovalMode, boolean>>(INITIAL_CACHE_MAP);
	const [webGpuStatus, setWebGpuStatus] = useState<WebGpuStatus>('checking');
	const [lastAutoDecision, setLastAutoDecision] = useState<string | null>(null);
	const [lastResolvedMode, setLastResolvedMode] = useState<ResolvedRemovalMode | null>(null);
	const [lastExecutionProvider, setLastExecutionProvider] =
		useState<ModelExecutionProvider | null>(null);
	const [lastWebGpuError, setLastWebGpuError] = useState<string | null>(null);
	const [webGpuRuntimeFailed, setWebGpuRuntimeFailed] = useState(false);
	const [lastError, setLastError] = useState<string | null>(null);

	const cachedModesRef = useRef<Record<RemovalMode, boolean>>(INITIAL_CACHE_MAP);
	const cachedModelsRef = useRef<Record<ModelType, boolean>>({
		u2netp: false,
		modnet: false,
		birefnet_lite: false,
		ben2: false,
	});
	const cacheStatusHydratedRef = useRef(false);
	const webGpuStatusRef = useRef<WebGpuStatus>('checking');
	const webGpuRuntimeFailedRef = useRef(false);

	useEffect(() => {
		cachedModesRef.current = cachedModes;
	}, [cachedModes]);

	useEffect(() => {
		webGpuStatusRef.current = webGpuStatus;
	}, [webGpuStatus]);

	useEffect(() => {
		let active = true;
		void detectWebGpuSupport().then((available) => {
			if (!active) return;
			const status: WebGpuStatus = available ? 'available' : 'unavailable';
			webGpuStatusRef.current = status;
			setWebGpuStatus(status);
		});
		return () => {
			active = false;
			activeAbortRef.current?.abort();
			activeAbortRef.current = null;
		};
	}, []);

	const updateProgress = useCallback(
		(next: ProcessingProgress) => {
			progressStore.set(next);
		},
		[progressStore],
	);

	const resolveWebGpuAvailable = useCallback(async (forceRefresh = false): Promise<boolean> => {
		if (!forceRefresh) {
			if (webGpuStatusRef.current === 'available') return true;
			if (webGpuStatusRef.current === 'unavailable') return false;
		}
		const available = await detectWebGpuSupport();
		const status: WebGpuStatus = available ? 'available' : 'unavailable';
		webGpuStatusRef.current = status;
		setWebGpuStatus(status);
		return available;
	}, []);

	const refreshCacheStatus = useCallback(async () => {
		try {
			const map = await getCachedModelMap();
			const next: Record<RemovalMode, boolean> = {
				auto: true,
				'soft-alpha': true,
				instant: true,
				u2netp: map.u2netp,
				modnet: map.modnet,
				birefnet_lite: map.birefnet_lite,
				studio: map.birefnet_lite && map.ben2,
			};
			cacheStatusHydratedRef.current = true;
			cachedModelsRef.current = map;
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
			const ok =
				mode === 'studio'
					? (await preloadStoredModel('birefnet_lite')) &&
						(await preloadStoredModel('ben2'))
					: await preloadStoredModel(mode);
			await refreshCacheStatus();
			return ok;
		},
		[refreshCacheStatus],
	);

	const runAiInference = useCallback(
		async (
			inputRgba: RgbaBuffer,
			device: DeviceType,
			model: ModelType,
			myRunId: number,
			signal: AbortSignal,
			startedAt: number,
			forceRetryGpu: boolean,
			onInferenceStart: () => void,
		): Promise<{
			maskRgba: RgbaBuffer;
			executionProvider: ModelExecutionProvider;
			webGpuFallbackReason?: string;
		}> => {
			const cacheHydrated = cacheStatusHydratedRef.current;
			const alreadyCached = cacheHydrated && cachedModelsRef.current[model];
			const meta = MODEL_INFO[model];
			const spec = getModelSpec(model);
			const webGpuAvailable =
				device === 'gpu' && !webGpuRuntimeFailedRef.current
					? await resolveWebGpuAvailable(forceRetryGpu)
					: false;

			if (!cacheHydrated) {
				updateProgress({
					stage: 'processing',
					progress: 10,
					message: `Preparing ${meta.name}...`,
					elapsed: performance.now() - startedAt,
				});
			} else if (!alreadyCached) {
				updateProgress({
					stage: 'downloading',
					progress: 0,
					message: `Preparing ${meta.name} (${spec.sizeLabel})...`,
					bytesLoaded: 0,
					bytesTotal: spec.sizeBytes,
					elapsed: 0,
				});
			} else {
				updateProgress({
					stage: 'processing',
					progress: 10,
					message: getInferenceLoadMessage(device, webGpuStatusRef.current),
					elapsed: performance.now() - startedAt,
				});
			}

			let redownloadingCorrupt = false;
			const onDownloadProgress = (p: ModelDownloadProgress) => {
				if (cancelledRef.current || myRunId !== runIdRef.current) return;
				if (
					alreadyCached &&
					!redownloadingCorrupt &&
					p.bytesLoaded >= p.bytesTotal &&
					p.speed === 0
				) {
					return;
				}

				const pct = computeDownloadPercent(p.bytesLoaded, p.bytesTotal);
				const eta = formatDownloadEta(p.bytesTotal - p.bytesLoaded, p.speed);
				const parts = [`${formatBytes(p.bytesLoaded)} / ${formatBytes(p.bytesTotal)}`];
				if (p.speed > 0) parts.push(formatSpeed(p.speed));
				if (eta) parts.push(eta);

				updateProgress({
					stage: 'downloading',
					progress: pct,
					message: `${redownloadingCorrupt ? 'Re-downloading' : 'Downloading'} ${meta.name} · ${parts.join(' · ')}`,
					bytesLoaded: p.bytesLoaded,
					bytesTotal: p.bytesTotal,
					...(p.speed > 0 ? { speed: p.speed } : {}),
					elapsed: p.elapsed,
				});
			};

			let modelBytes = await ensureModel(model, {
				signal,
				onProgress: onDownloadProgress,
			});
			void refreshCacheStatus();

			const runOnce = async (bytes: ArrayBuffer) => {
				if (cancelledRef.current || myRunId !== runIdRef.current || signal.aborted) {
					throw new DOMException('Processing cancelled', 'AbortError');
				}
				updateProgress({
					stage: 'processing',
					progress: 20,
					message: getInferenceLoadMessage(
						webGpuAvailable ? device : 'cpu',
						webGpuStatusRef.current,
					),
					elapsed: performance.now() - startedAt,
				});
				onInferenceStart();
				return runInferenceInWorker(inputRgba, {
					model,
					modelBytes: bytes,
					device,
					webGpuAvailable,
					signal,
					onProvider: (provider) => {
						if (cancelledRef.current || myRunId !== runIdRef.current) return;
						setLastExecutionProvider(provider);
					},
					onStatus: (message) => {
						if (cancelledRef.current || myRunId !== runIdRef.current) return;
						updateProgress({
							stage: 'processing',
							progress: 55,
							message,
							elapsed: performance.now() - startedAt,
						});
					},
				});
			};

			let result;
			try {
				result = await runOnce(modelBytes);
			} catch (err) {
				if (
					cancelledRef.current ||
					myRunId !== runIdRef.current ||
					signal.aborted ||
					!isCorruptModelError(err)
				) {
					throw err;
				}
				redownloadingCorrupt = true;
				updateProgress({
					stage: 'downloading',
					progress: 0,
					message: `Cached ${meta.name} appears corrupted — re-downloading...`,
					bytesLoaded: 0,
					bytesTotal: meta.sizeBytes,
					elapsed: performance.now() - startedAt,
				});
				await deleteModelCacheEntry(model);
				void refreshCacheStatus();
				modelBytes = await ensureModel(model, {
					signal,
					onProgress: onDownloadProgress,
				});
				void refreshCacheStatus();
				result = await runOnce(modelBytes);
			}

			return {
				maskRgba: { data: result.rgba, width: result.width, height: result.height },
				executionProvider: result.executionProvider,
				...(result.webGpuFallbackReason
					? { webGpuFallbackReason: result.webGpuFallbackReason }
					: {}),
			};
		},
		[refreshCacheStatus, resolveWebGpuAvailable, updateProgress],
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
			const controller = new AbortController();
			activeAbortRef.current = controller;
			const myRunId = ++runIdRef.current;
			const t0 = performance.now();
			const classicCfg = options?.classic ?? DEFAULT_CLASSIC_CONFIG;
			const softAlphaCfg = options?.softAlpha ?? DEFAULT_SOFT_ALPHA_CONFIG;
			const refinementCfg = options?.refinement ?? DEFAULT_REFINEMENT_CONFIG;
			const lockMask = options?.lockMask ?? null;
			const forceRetryGpu = Boolean(options?.forceRetryGpu);
			const shouldResetWebGpuFailure =
				forceRetryGpu || mode === 'birefnet_lite' || mode === 'studio';
			let activeMode: ResolvedRemovalMode | null = null;
			let inferenceStarted = false;
			setLastError(null);
			if (shouldResetWebGpuFailure) {
				webGpuRuntimeFailedRef.current = false;
				setWebGpuRuntimeFailed(false);
				setLastWebGpuError(null);
			} else if (!webGpuRuntimeFailedRef.current) {
				setLastWebGpuError(null);
			}
			setLastExecutionProvider(null);
			setIsProcessing(true);

			try {
				const origDataUrl =
					originalImageDataUrl || (typeof imageSource === 'string' ? imageSource : null);
				const decodedRgba = origDataUrl
					? await dataUrlToImageData(origDataUrl)
					: await blobToImageData(imageSource as Blob);

				if (cancelledRef.current || myRunId !== runIdRef.current) return null;

				// Cap extreme images (4K desktop / 2K mobile) so WASM & Canvas never OOM.
				const working = computeWorkingDimensions(
					decodedRgba.width,
					decodedRgba.height,
					getMaxWorkingSide(),
				);
				const originalRgba = working.scaled
					? upsampleMaskToSize(decodedRgba, working.width, working.height)
					: decodedRgba;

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
					if (analysis.mode === 0) {
						effectiveMode = 'soft-alpha';
					} else if (analysis.mode === 1) {
						effectiveMode = 'instant';
					} else {
						const webGpuAvailable =
							device === 'gpu' && !webGpuRuntimeFailedRef.current
								? await resolveWebGpuAvailable(forceRetryGpu)
								: false;
						effectiveMode = pickAutoAiModel(
							webGpuAvailable,
							cachedModesRef.current,
							false,
						);
					}
					autoDecision = formatAutoDecision(effectiveMode);
					setLastAutoDecision(autoDecision);
					setLastResolvedMode(effectiveMode);
				} else if (mode === 'birefnet_lite' || mode === 'studio') {
					const webGpuAvailable =
						device === 'gpu' ? await resolveWebGpuAvailable(forceRetryGpu) : false;
					if (!webGpuAvailable) {
						effectiveMode = cachedModesRef.current.modnet ? 'modnet' : 'u2netp';
						const modeLabel = mode === 'studio' ? 'Studio Mix' : 'Ultra';
						autoDecision = `${modeLabel} requires WebGPU — switched to ${formatAutoDecision(effectiveMode).replace(/^Auto → /, '')}`;
						setLastAutoDecision(autoDecision);
						setLastResolvedMode(effectiveMode);
					} else {
						effectiveMode = mode;
						setLastAutoDecision(null);
						setLastResolvedMode(mode);
					}
				} else {
					effectiveMode = mode;
					setLastAutoDecision(null);
					setLastResolvedMode(mode);
				}
				activeMode = effectiveMode;

				// ── Tier 0a: Soft Alpha Color-to-Alpha (0 MB, local WASM) ───────
				if (effectiveMode === 'soft-alpha') {
					setLastExecutionProvider(null);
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
						executionProvider: null,
						durationMs,
					};
				}

				// ── Tier 0b: Instant Classic (0 MB download, local WASM) ────────
				if (effectiveMode === 'instant') {
					setLastExecutionProvider(null);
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
						executionProvider: null,
						durationMs,
					};
				}

				// ── AI Modes: Optional pre-process (OFF by default) ─────────────
				let inputForAi: RgbaBuffer = originalRgba;
				if (refinementCfg.enablePreProcess) {
					updateProgress({
						stage: 'preprocessing',
						progress: 35,
						message: 'Applying optional pre-enhancement...',
					});
					try {
						inputForAi = await preProcess(originalRgba);
					} catch (err) {
						console.warn('[pipeline] Pre-processing failed, using original:', err);
					}
				}

				if (cancelledRef.current || myRunId !== runIdRef.current) return null;

				let rawMask: RgbaBuffer;
				let executionProvider: ModelExecutionProvider;
				let webGpuFallbackReason: string | undefined;
				if (effectiveMode === 'studio') {
					const primary = await runAiInference(
						inputForAi,
						device,
						'birefnet_lite',
						myRunId,
						controller.signal,
						t0,
						forceRetryGpu,
						() => {
							inferenceStarted = true;
						},
					);
					if (cancelledRef.current || myRunId !== runIdRef.current) return null;
					rawMask = primary.maskRgba;
					executionProvider = primary.executionProvider;
					webGpuFallbackReason = primary.webGpuFallbackReason;

					// Terminate the primary worker before reading/parsing BEN2 so WebAssembly linear
					// memory and WebGPU allocations from BiRefNet-lite return to the OS immediately
					// (prevents Android LOW_MEMORY "Aw, Snap!" kills on 8 GB unified-RAM phones).
					terminateInferenceWorker();

					try {
						const secondary = await runAiInference(
							inputForAi,
							device,
							'ben2',
							myRunId,
							controller.signal,
							t0,
							false,
							() => {
								inferenceStarted = true;
							},
						);
						terminateInferenceWorker();
						if (cancelledRef.current || myRunId !== runIdRef.current) return null;
						const alignedSecondary =
							secondary.maskRgba.width === primary.maskRgba.width &&
							secondary.maskRgba.height === primary.maskRgba.height
								? secondary.maskRgba
								: upsampleMaskToSize(
										secondary.maskRgba,
										primary.maskRgba.width,
										primary.maskRgba.height,
									);
						const primaryLogit = getModelSpec('birefnet_lite').alphaLogit;
						rawMask = {
							data: fuseConsensusMasks(
								primary.maskRgba.data,
								alignedSecondary.data,
								primaryLogit ? { primaryAlphaLogit: primaryLogit } : undefined,
							),
							width: primary.maskRgba.width,
							height: primary.maskRgba.height,
						};
						webGpuFallbackReason =
							secondary.webGpuFallbackReason ?? webGpuFallbackReason;
					} catch (mixErr) {
						if (
							cancelledRef.current ||
							myRunId !== runIdRef.current ||
							isAbortError(mixErr)
						) {
							throw mixErr;
						}
						const mixMsg =
							mixErr instanceof Error ? mixErr.message : 'BEN2 refiner failed';
						console.warn(
							'[bg-remover] Studio Mix BEN2 pass failed, keeping BiRefNet-lite result:',
							mixErr,
						);
						webGpuFallbackReason = `BEN2 refiner unavailable (showing Ultra AI result): ${mixMsg}`;
					}
				} else {
					const single = await runAiInference(
						inputForAi,
						device,
						effectiveMode,
						myRunId,
						controller.signal,
						t0,
						forceRetryGpu,
						() => {
							inferenceStarted = true;
						},
					);
					rawMask = single.maskRgba;
					executionProvider = single.executionProvider;
					webGpuFallbackReason = single.webGpuFallbackReason;
				}
				setLastExecutionProvider(executionProvider);
				if (webGpuFallbackReason) {
					webGpuRuntimeFailedRef.current = true;
					setWebGpuRuntimeFailed(true);
					setLastWebGpuError(webGpuFallbackReason);
				}
				if (cancelledRef.current || myRunId !== runIdRef.current) return null;

				// ── Stage 3: Upsample mask to working resolution + post_process_v3 ─
				updateProgress({
					stage: 'postprocessing',
					progress: 25,
					message: 'Matching mask to working resolution...',
				});

				const baseMask =
					rawMask.width === originalRgba.width && rawMask.height === originalRgba.height
						? rawMask
						: upsampleMaskToSize(rawMask, originalRgba.width, originalRgba.height);

				updateProgress({
					stage: 'postprocessing',
					progress: 60,
					message: 'Refining edges & decontaminating foreground...',
				});

				const refined = await postProcessV2(
					baseMask,
					originalRgba,
					lockMask,
					toPostV2Options(refinementCfg, false, effectiveMode),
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
					executionProvider,
					durationMs,
				};
			} catch (error) {
				if (cancelledRef.current || myRunId !== runIdRef.current || isAbortError(error)) {
					updateProgress({ stage: 'complete', progress: 0, message: 'Cancelled' });
					return null;
				}
				const msg = error instanceof Error ? error.message : 'Processing failed';
				console.error('[bg-remover] processing failed:', error);
				if (
					error instanceof WebGpuRuntimeError ||
					(inferenceStarted &&
						(activeMode === 'birefnet_lite' || activeMode === 'studio'))
				) {
					webGpuRuntimeFailedRef.current = true;
					setWebGpuRuntimeFailed(true);
					setLastWebGpuError(msg);
				}
				setLastError(msg);
				updateProgress({ stage: 'error', progress: 0, message: msg });
				return null;
			} finally {
				if (activeAbortRef.current === controller) {
					activeAbortRef.current = null;
				}
				if (myRunId === runIdRef.current) {
					processingRef.current = false;
					setIsProcessing(false);
				}
			}
		},
		[resolveWebGpuAvailable, runAiInference, updateProgress],
	);

	/** Non-destructively re-run `post_process_v3` from stored `baseMask` + `originalRgba`. */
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
						toPostV2Options(refinement, isLocalZeroMb, mode),
					)
				: baseMask;
			const blob = await imageDataToBlob(refined.data, refined.width, refined.height);
			return blobToDataUrl(blob);
		},
		[],
	);

	/** Re-run Tier-0 `soft_alpha_remove_bg_v2` directly from `originalRgba` + optional `post_process_v3`. */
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

	/** Re-run Tier-0 `classic_remove_bg` directly from `originalRgba` + optional `post_process_v3`. */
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
		activeAbortRef.current?.abort();
		activeAbortRef.current = null;
		terminateInferenceWorker();
		processingRef.current = false;
		setIsProcessing(false);
		progressStore.set({ stage: 'complete', progress: 0, message: 'Cancelled' });
	}, [progressStore]);

	const clearAutoDecision = useCallback(() => {
		setLastAutoDecision(null);
		setLastResolvedMode(null);
		setLastExecutionProvider(null);
		if (!webGpuRuntimeFailedRef.current) {
			setLastWebGpuError(null);
		}
		setLastError(null);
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
		webGpuRuntimeFailed,
		lastAutoDecision,
		lastResolvedMode,
		lastExecutionProvider,
		lastWebGpuError,
		lastError,
		clearAutoDecision,
		progressStore,
		isProcessing,
		cancel,
	};
}
