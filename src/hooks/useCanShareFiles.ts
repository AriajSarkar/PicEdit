'use client';

import { useSyncExternalStore } from 'react';
import { isFileShareSupported } from '@/lib/shareUtils';

const subscribeNoop = () => () => {};

/**
 * Hydration-safe hook reporting whether the current browser supports Web Share with files.
 * Returns `false` during SSR and initial hydration render, then updates on the client.
 */
export function useCanShareFiles(): boolean {
	return useSyncExternalStore(
		subscribeNoop,
		() => isFileShareSupported(),
		() => false,
	);
}
