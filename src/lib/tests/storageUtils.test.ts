import { afterEach, describe, expect, it } from 'bun:test';
import { readPersistedValue, removePersistedValue, writePersistedValue } from '../storageUtils';

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

function installMockWindow(storage: {
	getItem: (key: string) => string | null;
	setItem: (key: string, value: string) => void;
	removeItem: (key: string) => void;
}) {
	Object.defineProperty(globalThis, 'window', {
		configurable: true,
		value: { localStorage: storage },
	});
}

afterEach(() => {
	if (originalWindow) {
		Object.defineProperty(globalThis, 'window', originalWindow);
	} else {
		Reflect.deleteProperty(globalThis, 'window');
	}
});

describe('storageUtils', () => {
	it('returns fallback when window is undefined (SSR)', () => {
		Reflect.deleteProperty(globalThis, 'window');
		expect(readPersistedValue('k', { a: 1 })).toEqual({ a: 1 });
		expect(() => writePersistedValue('k', { a: 2 })).not.toThrow();
		expect(() => removePersistedValue('k')).not.toThrow();
	});

	it('round-trips JSON values and removes keys', () => {
		const store = new Map<string, string>();
		installMockWindow({
			getItem: (k) => store.get(k) ?? null,
			setItem: (k, v) => {
				store.set(k, v);
			},
			removeItem: (k) => {
				store.delete(k);
			},
		});

		writePersistedValue('cfg', { quality: 0.85, format: 'webp' });
		expect(readPersistedValue('cfg', { quality: 0.5, format: 'jpeg' })).toEqual({
			quality: 0.85,
			format: 'webp',
		});

		removePersistedValue('cfg');
		expect(readPersistedValue('cfg', { quality: 0.5, format: 'jpeg' })).toEqual({
			quality: 0.5,
			format: 'jpeg',
		});
	});

	it('recovers cleanly from malformed JSON and quota errors', () => {
		installMockWindow({
			getItem: () => '{broken json',
			setItem: () => {
				throw new Error('QuotaExceededError');
			},
			removeItem: () => {
				throw new Error('SecurityError');
			},
		});

		expect(readPersistedValue('cfg', 'fallback')).toBe('fallback');
		expect(() => writePersistedValue('cfg', 'x')).not.toThrow();
		expect(() => removePersistedValue('cfg')).not.toThrow();
	});
});
