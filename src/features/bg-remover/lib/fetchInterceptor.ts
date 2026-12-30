// ═══════════════════════════════════════════════════════════════════
// PicEdit — URL-Scoped Ref-Counted Fetch Interceptor
//
// `@imgly/background-removal` calls native `fetch(url, config.fetchArgs)`
// directly without a customFetch hook. This wrapper intercepts strictly
// imgly CDN hosts while forwarding all other URLs synchronously to
// native fetch unchanged.
// ═══════════════════════════════════════════════════════════════════

import { recordDiagnostic } from '@/lib/diagnostics';
import { readPersistedValue, writePersistedValue } from '@/lib/storageUtils';
import { modelCache } from './modelCacheDb';
import { robustDownload } from './modelDownloader';

export type FetchBytesDeltaCallback = (deltaBytes: number, fromCache?: boolean) => void;

const ALLOWED_INTERCEPT_HOSTS = new Set(['staticimgly.com', 'cdn.img.ly']);
const VERSION_STORAGE_KEY = 'picedit-model-cache-version';

const nativeFetch: typeof fetch = globalThis.fetch?.bind(globalThis);
let interceptorRefCount = 0;
let activeBytesListener: FetchBytesDeltaCallback | null = null;
let versionChecked = false;

function extractRequestUrl(input: RequestInfo | URL): string {
	return typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
}

function shouldIntercept(rawUrl: string): boolean {
	try {
		const parsed = new URL(
			rawUrl,
			typeof window !== 'undefined' ? window.location.href : 'https://localhost',
		);
		if (ALLOWED_INTERCEPT_HOSTS.has(parsed.hostname)) return true;
		for (const host of ALLOWED_INTERCEPT_HOSTS) {
			if (parsed.hostname.endsWith(`.${host}`)) return true;
		}
		return parsed.pathname.includes('@imgly/background-removal');
	} catch {
		return false;
	}
}

function extractVersion(url: string): string | null {
	const match = url.match(/\/@imgly\/background-removal-data\/([^/]+)\//);
	return match?.[1] ?? null;
}

async function evictStaleCache(currentVersion: string): Promise<void> {
	if (versionChecked) return;
	versionChecked = true;

	const storedVersion = readPersistedValue<string | null>(VERSION_STORAGE_KEY, null);
	if (storedVersion && storedVersion !== currentVersion) {
		recordDiagnostic('info', 'model-cache', 'Model version changed; purging stale cache');
		await modelCache.clear();
	}
	writePersistedValue(VERSION_STORAGE_KEY, currentVersion);
}

async function handleInterceptedRequest(
	input: RequestInfo | URL,
	init: RequestInit | undefined,
	url: string,
): Promise<Response> {
	const version = extractVersion(url);
	if (version) {
		await evictStaleCache(version);
	}

	try {
		const cachedData = await modelCache.get(url);
		if (cachedData && cachedData.byteLength > 0) {
			activeBytesListener?.(cachedData.byteLength, true);
			return new Response(cachedData, {
				status: 200,
				statusText: 'OK',
				headers: {
					'Content-Type': 'application/octet-stream',
					'Content-Length': String(cachedData.byteLength),
				},
			});
		}
	} catch {
		recordDiagnostic('warn', 'model-cache', 'Cache read failed; falling back to network');
	}

	const onDownloadProgress = (deltaBytes: number) => {
		activeBytesListener?.(deltaBytes, false);
	};
	const data = await robustDownload(nativeFetch, input, init, onDownloadProgress);
	const cached = await modelCache.set(url, data);
	if (!cached) {
		recordDiagnostic('warn', 'model-cache', 'Model served uncached (write failed)');
	}

	return new Response(data, {
		status: 200,
		statusText: 'OK',
		headers: {
			'Content-Type': 'application/octet-stream',
			'Content-Length': String(data.byteLength),
		},
	});
}

function interceptedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
	const url = extractRequestUrl(input);
	// Pass unrelated requests straight through synchronously.
	if (!shouldIntercept(url)) {
		return nativeFetch(input, init);
	}
	return handleInterceptedRequest(input, init, url);
}

/** Install the URL-scoped global fetch interceptor (reference-counted). */
export function installFetchInterceptor(onBytesDelta?: FetchBytesDeltaCallback): void {
	if (!nativeFetch) return;
	if (onBytesDelta) {
		activeBytesListener = onBytesDelta;
	}
	interceptorRefCount++;
	if (interceptorRefCount === 1) {
		globalThis.fetch = interceptedFetch as typeof fetch;
	}
}

/** Uninstall the interceptor once all nested installs release (call in `finally`). */
export function uninstallFetchInterceptor(): void {
	if (!nativeFetch) return;
	interceptorRefCount = Math.max(0, interceptorRefCount - 1);
	if (interceptorRefCount === 0) {
		activeBytesListener = null;
		globalThis.fetch = nativeFetch;
	}
}
