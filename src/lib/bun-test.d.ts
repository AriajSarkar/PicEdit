// Minimal type declarations for `bun:test` when `@types/bun` is not installed.
declare module 'bun:test' {
	type TestFn = () => void | Promise<void>;

	interface Matchers<T> {
		toBe: (expected: T) => void;
		toEqual: (expected: unknown) => void;
		toMatchObject: (expected: Record<string, unknown>) => void;
		toContain: (expected: string) => void;
		toHaveLength: (expected: number) => void;
		toBeNull: () => void;
		toBeUndefined: () => void;
		toBeDefined: () => void;
		toBeTruthy: () => void;
		toBeFalsy: () => void;
		toBeCloseTo: (expected: number, precision?: number) => void;
		toBeGreaterThan: (expected: number) => void;
		toBeGreaterThanOrEqual: (expected: number) => void;
		toBeLessThan: (expected: number) => void;
		toBeLessThanOrEqual: (expected: number) => void;
		toThrow: (expected?: string | RegExp) => void;
		readonly not: Matchers<T>;
		readonly rejects: {
			toThrow: (expected?: string | RegExp) => Promise<void>;
		};
	}

	export function describe(name: string, fn: () => void): void;
	export function it(name: string, fn: TestFn): void;
	export function test(name: string, fn: TestFn): void;
	export function beforeEach(fn: TestFn): void;
	export function afterEach(fn: TestFn): void;
	export function expect<T>(actual: T): Matchers<T>;
}
