// ═══════════════════════════════════════════════════════════════════
// PicEdit — Pure Persisted Storage Utilities
// ═══════════════════════════════════════════════════════════════════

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
 * Safely remove a value from localStorage.
 * Swallows unavailable storage errors.
 */
export function removePersistedValue(key: string): void {
	if (typeof window === 'undefined') return;
	try {
		window.localStorage.removeItem(key);
	} catch {
		// Ignore unavailable storage errors.
	}
}
