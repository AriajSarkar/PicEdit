'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Safely read and JSON-parse a value from localStorage.
 * Returns `fallback` during SSR, when missing, or when storage access fails.
 */
export function readPersistedValue<T>(key: string, fallback: T): T {
	if (typeof window === 'undefined') return fallback;
	try {
		const raw = window.localStorage.getItem(key);
		if (raw === null) return fallback;
		const parsed: unknown = JSON.parse(raw);
		return parsed === undefined ? fallback : (parsed as T);
	} catch {
		return fallback;
	}
}

/**
 * Safely JSON-serialize and write a value to localStorage.
 * Swallows quota and privacy-mode errors.
 */
export function writePersistedValue<T>(key: string, value: T): void {
	if (typeof window === 'undefined') return;
	try {
		window.localStorage.setItem(key, JSON.stringify(value));
	} catch {
		// Ignore quota exceeded / privacy mode / unavailable storage errors.
	}
}

/**
 * SSR- and hydration-safe persisted configuration hook for Next.js static export.
 * Renders `defaultValue` with `isHydrated: false` on SSR/first client paint,
 * then hydrates from localStorage in an effect and persists subsequent updates.
 */
export function usePersistedConfig<T extends object>(
	storageKey: string,
	defaultValue: T,
	sanitize?: (raw: Partial<T>, defaults: T) => T,
): {
	config: T;
	setConfig: (next: T | ((prev: T) => T)) => void;
	resetConfig: () => void;
	isHydrated: boolean;
} {
	const [state, setState] = useState<{ key: string | null; value: T }>({
		key: null,
		value: defaultValue,
	});
	const defaultsRef = useRef<T>(defaultValue);
	const sanitizeRef = useRef<((raw: Partial<T>, defaults: T) => T) | undefined>(sanitize);
	const skipPersistRef = useRef(false);

	useEffect(() => {
		defaultsRef.current = defaultValue;
		sanitizeRef.current = sanitize;
	});

	useEffect(() => {
		const defaults = defaultsRef.current;
		const sanitizeFn = sanitizeRef.current;
		let next = defaults;

		try {
			const raw = window.localStorage.getItem(storageKey);
			if (raw !== null) {
				const parsed: unknown = JSON.parse(raw);
				if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
					const merged = { ...defaults, ...(parsed as Partial<T>) };
					next = sanitizeFn ? sanitizeFn(merged, defaults) : merged;
				}
			}
		} catch {
			// Fall back to defaults when storage is unavailable or corrupted.
		}

		skipPersistRef.current = true;
		// Intentional post-mount hydration for static-export SSR safety.
		// eslint-disable-next-line react-hooks/set-state-in-effect
		setState({ key: storageKey, value: next });
	}, [storageKey]);

	const isHydrated = state.key === storageKey;
	const config = isHydrated ? state.value : defaultValue;

	useEffect(() => {
		if (!isHydrated) return;
		if (skipPersistRef.current) {
			skipPersistRef.current = false;
			return;
		}
		writePersistedValue(storageKey, config);
	}, [storageKey, config, isHydrated]);

	const setConfig = useCallback(
		(next: T | ((prev: T) => T)) => {
			skipPersistRef.current = false;
			setState((prev) => {
				const current = prev.key === storageKey ? prev.value : defaultsRef.current;
				const resolved =
					typeof next === 'function' ? (next as (prev: T) => T)(current) : next;
				return { key: storageKey, value: resolved };
			});
		},
		[storageKey],
	);

	const resetConfig = useCallback(() => {
		skipPersistRef.current = true;
		setState({ key: storageKey, value: defaultsRef.current });
		if (typeof window === 'undefined') return;
		try {
			window.localStorage.removeItem(storageKey);
		} catch {
			// Ignore unavailable storage errors.
		}
	}, [storageKey]);

	return { config, setConfig, resetConfig, isHydrated };
}
