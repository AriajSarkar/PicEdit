'use client';

import { useCallback, useRef, useState } from 'react';
import { isLiveCameraSupported } from '@/features/img-converter/lib/scannerCanvasUtils';

export type CameraStatus = 'idle' | 'starting' | 'ready' | 'denied' | 'unsupported' | 'error';

export function useScannerCamera(onError: (message: string) => void) {
	const [cameraStatus, setCameraStatus] = useState<CameraStatus>('idle');
	const [torchSupported, setTorchSupported] = useState(false);
	const [torchOn, setTorchOn] = useState(false);
	const streamRef = useRef<MediaStream | null>(null);

	const stopCamera = useCallback(() => {
		const stream = streamRef.current;
		if (stream) {
			for (const track of stream.getTracks()) track.stop();
			streamRef.current = null;
		}
		setTorchSupported(false);
		setTorchOn(false);
		setCameraStatus('idle');
	}, []);

	const startCamera = useCallback(
		async (videoEl: HTMLVideoElement | null) => {
			if (!videoEl) return;
			if (!isLiveCameraSupported()) {
				setCameraStatus('unsupported');
				return;
			}
			stopCamera();
			setCameraStatus('starting');
			try {
				const stream = await navigator.mediaDevices.getUserMedia({
					video: {
						facingMode: { ideal: 'environment' },
						width: { ideal: 1920 },
						height: { ideal: 1080 },
					},
					audio: false,
				});
				streamRef.current = stream;
				videoEl.srcObject = stream;
				await videoEl.play().catch(() => undefined);
				const track = stream.getVideoTracks()[0];
				const caps = track?.getCapabilities?.() as { torch?: boolean } | undefined;
				setTorchSupported(Boolean(caps?.torch));
				setCameraStatus('ready');
			} catch (err) {
				const name = err instanceof DOMException ? err.name : '';
				if (name === 'NotAllowedError' || name === 'SecurityError') {
					setCameraStatus('denied');
				} else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
					setCameraStatus('unsupported');
				} else {
					setCameraStatus('error');
					onError('Could not start camera. You can still take or choose a photo.');
				}
			}
		},
		[onError, stopCamera],
	);

	const toggleTorch = useCallback(async () => {
		const track = streamRef.current?.getVideoTracks()[0];
		if (!track || !torchSupported) return;
		const next = !torchOn;
		try {
			await track.applyConstraints({
				advanced: [{ torch: next } as MediaTrackConstraintSet],
			});
			setTorchOn(next);
		} catch {
			setTorchSupported(false);
		}
	}, [torchOn, torchSupported]);

	return {
		cameraStatus,
		torchSupported,
		torchOn,
		startCamera,
		stopCamera,
		toggleTorch,
	};
}
