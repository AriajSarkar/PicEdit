// ═══════════════════════════════════════════════════════════════════
// PicEdit — Resilient Model Downloader
//
// Retries failed model downloads with exponential backoff and verifies
// Content-Length when supplied so truncated payloads are never cached.
// ═══════════════════════════════════════════════════════════════════

import { recordDiagnostic } from '@/lib/diagnostics';

const MAX_RETRIES = 3;
const BASE_DELAY_MS = 1_000;

function delay(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function robustDownload(
	nativeFn: typeof fetch,
	input: RequestInfo | URL,
	init?: RequestInit,
): Promise<ArrayBuffer> {
	let lastError: Error | null = null;

	for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
		if (attempt > 0) {
			const backoff = BASE_DELAY_MS * Math.pow(2, attempt - 1) + Math.random() * 500;
			recordDiagnostic('info', 'model-download', 'Retrying model download', {
				attempt,
				backoffMs: Math.round(backoff),
			});
			await delay(backoff);
		}

		try {
			if (init?.signal?.aborted) throw new Error('Aborted');

			const response = await nativeFn(input, init);
			if (!response.ok) {
				throw new Error(`HTTP ${response.status} ${response.statusText}`);
			}

			const data = await response.arrayBuffer();
			if (data.byteLength === 0) {
				throw new Error('Received empty response body');
			}

			const contentLength = response.headers.get('Content-Length');
			if (contentLength) {
				const expected = Number.parseInt(contentLength, 10);
				if (Number.isFinite(expected) && data.byteLength !== expected) {
					throw new Error(
						`Incomplete download: expected ${expected} bytes but got ${data.byteLength}`,
					);
				}
			}

			return data;
		} catch (err) {
			lastError = err instanceof Error ? err : new Error(String(err));
			if (init?.signal?.aborted) throw lastError;
			recordDiagnostic('warn', 'model-download', 'Model download attempt failed', {
				attempt: attempt + 1,
			});
		}
	}

	throw lastError ?? new Error('Failed to download model file');
}
