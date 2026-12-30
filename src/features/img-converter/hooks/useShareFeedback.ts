'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import type { ShareResult } from '@/lib/shareUtils';

export interface ShareFeedback {
	type: 'success' | 'error' | 'info';
	text: string;
}

/** Transient auto-dismissing feedback toast helper for converter/tracer hooks. */
export function useShareFeedback() {
	const [shareFeedback, setShareFeedback] = useState<ShareFeedback | null>(null);
	const timerRef = useRef<number | null>(null);

	useEffect(() => {
		return () => {
			if (timerRef.current !== null) window.clearTimeout(timerRef.current);
		};
	}, []);

	const clearShareFeedback = useCallback(() => {
		if (timerRef.current !== null) {
			window.clearTimeout(timerRef.current);
			timerRef.current = null;
		}
		setShareFeedback(null);
	}, []);

	const showFeedback = useCallback((type: ShareFeedback['type'], text: string) => {
		if (timerRef.current !== null) window.clearTimeout(timerRef.current);
		setShareFeedback({ type, text });
		const durationMs = type === 'error' ? 6000 : 4500;
		timerRef.current = window.setTimeout(() => {
			setShareFeedback(null);
			timerRef.current = null;
		}, durationMs);
	}, []);

	const handleShareResult = useCallback(
		(result: ShareResult, blockedMessage?: string) => {
			if (result.status === 'shared') {
				showFeedback('success', 'Shared successfully.');
			} else if (result.status === 'blocked') {
				showFeedback('info', blockedMessage || 'Tap Share again to open your share menu.');
			} else if (result.status === 'unsupported') {
				const msg =
					result.message &&
					(result.message.includes('multiple files') || result.message.includes('HTTPS'))
						? result.message
						: 'Direct sharing works on mobile (Android/iOS) over HTTPS — use Download here on PC.';
				showFeedback('info', msg);
			} else if (result.status === 'error') {
				showFeedback(
					'error',
					result.message || 'Could not share file. Please try downloading instead.',
				);
			}
		},
		[showFeedback],
	);

	return { shareFeedback, clearShareFeedback, showFeedback, handleShareResult };
}
