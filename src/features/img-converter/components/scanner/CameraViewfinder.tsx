'use client';

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { QuadTracker, type QuadTrackState } from '@/features/img-converter/lib/quadTracker';
import { downscaleVideoFrameToRgba } from '@/features/img-converter/lib/scannerCanvasUtils';
import {
	computeContainRect,
	type ContainRect,
	type Quad,
} from '@/features/img-converter/lib/scannerTypes';
import { detectDocumentInWorker } from '@/features/img-converter/lib/scannerWorkerBridge';
import type { CameraStatus } from '@/features/img-converter/hooks/useScannerCamera';

const DETECT_INTERVAL_MS = 100; // 10 Hz throttled live detection
const DETECT_MAX_EDGE = 512;
const RING_RADIUS = 36;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const INITIAL_TRACK: QuadTrackState = {
	quad: null,
	isValid: false,
	score: 0,
	sharpness: 0,
	phase: 'searching',
	progress: 0,
	hint: 'Point camera at a document',
	shouldCapture: false,
	didReset: false,
};

interface CameraViewfinderProps {
	cameraStatus: CameraStatus;
	torchSupported: boolean;
	torchOn: boolean;
	autoCapture: boolean;
	pageCount: number;
	isBusy: boolean;
	onStartCamera: (videoEl: HTMLVideoElement | null) => Promise<void>;
	onStopCamera: () => void;
	onToggleTorch: () => Promise<void>;
	onToggleAutoCapture: () => void;
	onCaptureFrame: (
		video: HTMLVideoElement,
		liveQuad: Quad | null,
		score: number,
		valid: boolean,
	) => Promise<void>;
	onImportFile: (file: File) => Promise<void>;
	onOpenTray: () => void;
}

export const CameraViewfinder = memo(function CameraViewfinder({
	cameraStatus,
	torchSupported,
	torchOn,
	autoCapture,
	pageCount,
	isBusy,
	onStartCamera,
	onStopCamera,
	onToggleTorch,
	onToggleAutoCapture,
	onCaptureFrame,
	onImportFile,
	onOpenTray,
}: CameraViewfinderProps) {
	const stageRef = useRef<HTMLDivElement>(null);
	const videoRef = useRef<HTMLVideoElement>(null);
	const detectCanvasRef = useRef<HTMLCanvasElement | null>(null);
	const nativeCameraInputRef = useRef<HTMLInputElement>(null);
	const libraryInputRef = useRef<HTMLInputElement>(null);
	const trackerRef = useRef<QuadTracker | null>(null);
	const inFlightRef = useRef(false);
	const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	const [track, setTrack] = useState<QuadTrackState>(INITIAL_TRACK);
	const [videoRect, setVideoRect] = useState<ContainRect>({ x: 0, y: 0, w: 0, h: 0 });
	const [stageSize, setStageSize] = useState({ w: 0, h: 0 });
	const [flashVisible, setFlashVisible] = useState(false);

	const autoCaptureRef = useRef(autoCapture);
	const isBusyRef = useRef(isBusy);
	const onCaptureRef = useRef(onCaptureFrame);
	useEffect(() => {
		autoCaptureRef.current = autoCapture;
		isBusyRef.current = isBusy;
		onCaptureRef.current = onCaptureFrame;
	}, [autoCapture, isBusy, onCaptureFrame]);

	const triggerFlash = useCallback(() => {
		setFlashVisible(true);
		if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
		flashTimerRef.current = setTimeout(() => setFlashVisible(false), 120);
		if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
			navigator.vibrate(35);
		}
	}, []);

	const updateVideoBounds = useCallback(() => {
		const stage = stageRef.current;
		const video = videoRef.current;
		if (!stage) return;
		const w = stage.clientWidth;
		const h = stage.clientHeight;
		setStageSize({ w, h });
		if (video && video.videoWidth > 0 && video.videoHeight > 0) {
			setVideoRect(computeContainRect(w, h, video.videoWidth, video.videoHeight));
		}
	}, []);

	useEffect(() => {
		const video = videoRef.current;
		void onStartCamera(video);
		return () => {
			if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
			onStopCamera();
		};
	}, [onStartCamera, onStopCamera]);

	useEffect(() => {
		const stage = stageRef.current;
		if (!stage || typeof ResizeObserver === 'undefined') return;
		const observer = new ResizeObserver(updateVideoBounds);
		observer.observe(stage);
		return () => observer.disconnect();
	}, [updateVideoBounds]);

	// 10 Hz throttled live document detection with strict in-flight backpressure
	useEffect(() => {
		if (cameraStatus !== 'ready') return;
		if (!trackerRef.current) trackerRef.current = new QuadTracker();
		trackerRef.current.reset();
		if (!detectCanvasRef.current) {
			detectCanvasRef.current = document.createElement('canvas');
		}

		let active = true;
		const timer = setInterval(() => {
			if (!active || inFlightRef.current || isBusyRef.current) return;
			const video = videoRef.current;
			const canvas = detectCanvasRef.current;
			if (!video || !canvas || video.readyState < 2) return;

			const frame = downscaleVideoFrameToRgba(video, DETECT_MAX_EDGE, canvas);
			if (!frame) return;

			inFlightRef.current = true;
			void detectDocumentInWorker(frame.rgba, frame.width, frame.height, false)
				.then((det) => {
					if (!active || !trackerRef.current) return;
					const next = trackerRef.current.update(
						det,
						performance.now(),
						autoCaptureRef.current,
					);
					setTrack(next);
					if (next.shouldCapture && !isBusyRef.current && videoRef.current) {
						triggerFlash();
						void onCaptureRef.current(
							videoRef.current,
							next.quad,
							next.score,
							next.isValid,
						);
					}
				})
				.catch(() => {
					// Keep previous frame quietly during transient worker errors.
				})
				.finally(() => {
					inFlightRef.current = false;
				});
		}, DETECT_INTERVAL_MS);

		return () => {
			active = false;
			clearInterval(timer);
			if (detectCanvasRef.current) {
				detectCanvasRef.current.width = 0;
				detectCanvasRef.current.height = 0;
			}
		};
	}, [cameraStatus, triggerFlash]);

	const handleManualShutter = useCallback(() => {
		const video = videoRef.current;
		if (!video || cameraStatus !== 'ready' || isBusy) return;
		triggerFlash();
		void onCaptureFrame(video, track.quad, track.score, track.isValid);
	}, [cameraStatus, isBusy, onCaptureFrame, track, triggerFlash]);

	const handleFileChange = useCallback(
		(e: React.ChangeEvent<HTMLInputElement>) => {
			const file = e.target.files?.[0];
			e.target.value = '';
			if (file) void onImportFile(file);
		},
		[onImportFile],
	);

	const showFallback =
		cameraStatus === 'denied' || cameraStatus === 'unsupported' || cameraStatus === 'error';

	const quadPoints =
		track.quad && videoRect.w > 0
			? track.quad
					.map(
						(p) =>
							`${videoRect.x + p.x * videoRect.w},${videoRect.y + p.y * videoRect.h}`,
					)
					.join(' ')
			: null;
	const strokeColor = track.isValid ? '#4ade80' : '#fbbf24';
	const ringOffset = RING_CIRCUMFERENCE * (1 - track.progress);

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			{/* Hidden file inputs for native camera fallback & library upload */}
			<input
				ref={nativeCameraInputRef}
				type="file"
				accept="image/*"
				capture="environment"
				onChange={handleFileChange}
				className="hidden"
			/>
			<input
				ref={libraryInputRef}
				type="file"
				accept="image/*"
				onChange={handleFileChange}
				className="hidden"
			/>

			<div ref={stageRef} className="bg-background relative min-h-0 flex-1 overflow-hidden">
				<video
					ref={videoRef}
					playsInline
					muted
					autoPlay
					onLoadedMetadata={updateVideoBounds}
					className={`h-full w-full object-contain ${showFallback ? 'hidden' : 'block'}`}
				/>

				{/* Live SVG quad overlay aligned to video content rect */}
				{!showFallback && quadPoints && stageSize.w > 0 && (
					<svg
						className="pointer-events-none absolute inset-0 h-full w-full"
						viewBox={`0 0 ${stageSize.w} ${stageSize.h}`}
						aria-hidden="true"
					>
						<polygon
							points={quadPoints}
							fill={
								track.isValid
									? 'rgba(74, 222, 128, 0.14)'
									: 'rgba(251, 191, 36, 0.1)'
							}
							stroke={strokeColor}
							strokeWidth={2.5}
							strokeLinejoin="round"
						/>
						{track.quad?.map((p, idx) => (
							<circle
								key={idx}
								cx={videoRect.x + p.x * videoRect.w}
								cy={videoRect.y + p.y * videoRect.h}
								r={5}
								fill={strokeColor}
							/>
						))}
					</svg>
				)}

				{/* Floating top camera controls */}
				{!showFallback && (
					<div className="absolute top-3 right-3 left-3 flex items-center justify-between gap-2">
						<span className="bg-background/80 text-foreground rounded-full border border-white/10 px-3 py-1.5 text-xs font-medium backdrop-blur-xs">
							{cameraStatus === 'starting' ? 'Starting camera…' : track.hint}
						</span>
						<div className="flex items-center gap-2">
							<button
								type="button"
								aria-pressed={autoCapture}
								onClick={onToggleAutoCapture}
								className={`min-h-11 rounded-full border px-3 text-xs font-medium backdrop-blur-xs transition-colors ${
									autoCapture
										? 'border-accent/50 bg-accent/20 text-accent-text'
										: 'bg-background/80 text-secondary border-white/15'
								}`}
							>
								Auto: {autoCapture ? 'ON' : 'OFF'}
							</button>
							{torchSupported && (
								<button
									type="button"
									aria-pressed={torchOn}
									aria-label={
										torchOn ? 'Turn off flashlight' : 'Turn on flashlight'
									}
									onClick={() => void onToggleTorch()}
									className={`flex min-h-11 min-w-11 items-center justify-center rounded-full border backdrop-blur-xs transition-colors ${
										torchOn
											? 'border-accent bg-accent text-white'
											: 'bg-background/80 text-foreground border-white/15'
									}`}
								>
									<svg
										className="h-5 w-5"
										fill="none"
										viewBox="0 0 24 24"
										stroke="currentColor"
										strokeWidth={1.8}
										aria-hidden="true"
									>
										<path
											strokeLinecap="round"
											strokeLinejoin="round"
											d="M13 10V3L4 14h7v7l9-11h-7z"
										/>
									</svg>
								</button>
							)}
						</div>
					</div>
				)}

				{/* Fallback card for insecure HTTP / denied permission / desktop without camera */}
				{showFallback && (
					<div className="flex h-full items-center justify-center p-6">
						<div className="border-border bg-elevated max-w-sm rounded-2xl border p-6 text-center shadow-xl">
							<div className="bg-accent-soft text-accent-text mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl">
								<svg
									className="h-6 w-6"
									fill="none"
									viewBox="0 0 24 24"
									stroke="currentColor"
									strokeWidth={1.8}
									aria-hidden="true"
								>
									<path
										strokeLinecap="round"
										strokeLinejoin="round"
										d="M6.827 6.175A2.31 2.31 0 015.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 00-1.134-.175 2.31 2.31 0 01-1.64-1.055l-.822-1.316a2.192 2.192 0 00-1.736-1.039 48.774 48.774 0 00-5.232 0 2.192 2.192 0 00-1.736 1.039l-.821 1.316z"
									/>
									<path
										strokeLinecap="round"
										strokeLinejoin="round"
										d="M16.5 12.75a4.5 4.5 0 11-9 0 4.5 4.5 0 019 0z"
									/>
								</svg>
							</div>
							<h3 className="text-foreground text-base font-semibold">
								{cameraStatus === 'denied'
									? 'Camera permission blocked'
									: 'Use camera or pick a photo'}
							</h3>
							<p className="text-secondary mt-1.5 text-xs leading-relaxed">
								{cameraStatus === 'denied'
									? 'Allow camera access in your browser settings, or capture a photo directly below.'
									: 'Live preview needs HTTPS and a rear camera. Take a photo or upload a document image to detect and straighten edges.'}
							</p>
							<div className="mt-5 flex flex-col gap-2.5">
								<button
									type="button"
									disabled={isBusy}
									onClick={() => nativeCameraInputRef.current?.click()}
									className="btn-primary min-h-11 w-full px-4 text-sm font-semibold disabled:opacity-50"
								>
									Take Photo
								</button>
								<button
									type="button"
									disabled={isBusy}
									onClick={() => libraryInputRef.current?.click()}
									className="btn-secondary min-h-11 w-full px-4 text-sm font-medium disabled:opacity-50"
								>
									Choose Image
								</button>
							</div>
						</div>
					</div>
				)}

				{/* Brief white shutter flash */}
				{flashVisible && (
					<div
						className="pointer-events-none absolute inset-0 bg-white/80 transition-opacity"
						aria-hidden="true"
					/>
				)}
			</div>

			{/* Bottom capture controls */}
			<div className="border-border bg-elevated flex shrink-0 items-center justify-between gap-3 border-t px-5 py-3 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
				<button
					type="button"
					disabled={isBusy}
					onClick={() => libraryInputRef.current?.click()}
					className="btn-secondary min-h-11 min-w-20 px-3 text-xs font-medium disabled:opacity-50"
				>
					Upload
				</button>

				<button
					type="button"
					onClick={
						showFallback
							? () => nativeCameraInputRef.current?.click()
							: handleManualShutter
					}
					disabled={isBusy || (!showFallback && cameraStatus !== 'ready')}
					aria-label="Capture document photo"
					className="relative flex h-20 w-20 shrink-0 items-center justify-center rounded-full transition-transform active:scale-95 disabled:opacity-50"
				>
					<svg
						className="absolute inset-0 -rotate-90"
						viewBox="0 0 80 80"
						aria-hidden="true"
					>
						<circle
							cx="40"
							cy="40"
							r={RING_RADIUS}
							fill="none"
							stroke="rgba(255,255,255,0.22)"
							strokeWidth={3.5}
						/>
						{track.progress > 0 && (
							<circle
								cx="40"
								cy="40"
								r={RING_RADIUS}
								fill="none"
								stroke="#4ade80"
								strokeWidth={4}
								strokeLinecap="round"
								strokeDasharray={RING_CIRCUMFERENCE}
								strokeDashoffset={ringOffset}
							/>
						)}
					</svg>
					<span className="bg-foreground block h-14 w-14 rounded-full shadow-lg" />
				</button>

				{pageCount > 0 ? (
					<button
						type="button"
						onClick={onOpenTray}
						disabled={isBusy}
						className="border-accent/40 bg-accent-soft text-accent-text min-h-11 min-w-20 rounded-xl border px-3 text-xs font-semibold disabled:opacity-50"
					>
						{pageCount} {pageCount === 1 ? 'Page' : 'Pages'} →
					</button>
				) : (
					<div className="min-w-20" aria-hidden="true" />
				)}
			</div>
		</div>
	);
});
