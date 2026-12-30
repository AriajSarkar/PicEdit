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
	onProgress?: (deltaBytes: number) => void,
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

		let attemptBytes = 0;

		try {
			if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');

			const response = await nativeFn(input, init);
			if (!response.ok) {
				throw new Error(`HTTP ${response.status} ${response.statusText}`);
			}

			let data: ArrayBuffer;
			if (response.body && typeof response.body.getReader === 'function') {
				const reader = response.body.getReader();
				const chunks: Uint8Array[] = [];
				let totalBytes = 0;

				try {
					while (true) {
						if (init?.signal?.aborted) {
							await reader.cancel();
							throw new DOMException('Aborted', 'AbortError');
						}
						const { done, value } = await reader.read();
						if (done) break;
						if (value && value.byteLength > 0) {
							chunks.push(value);
							totalBytes += value.byteLength;
							attemptBytes += value.byteLength;
							onProgress?.(value.byteLength);
						}
					}
				} finally {
					reader.releaseLock();
				}

				const firstChunk = chunks[0];
				if (
					chunks.length === 1 &&
					firstChunk &&
					firstChunk.byteOffset === 0 &&
					firstChunk.byteLength === firstChunk.buffer.byteLength &&
					firstChunk.buffer instanceof ArrayBuffer
				) {
					data = firstChunk.buffer;
				} else {
					const merged = new Uint8Array(totalBytes);
					let offset = 0;
					for (const chunk of chunks) {
						merged.set(chunk, offset);
						offset += chunk.byteLength;
					}
					data = merged.buffer;
				}
			} else {
				data = await response.arrayBuffer();
				if (data.byteLength > 0) {
					attemptBytes = data.byteLength;
					onProgress?.(data.byteLength);
				}
			}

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
			if (attemptBytes > 0) {
				onProgress?.(-attemptBytes);
				attemptBytes = 0;
			}
			lastError = err instanceof Error ? err : new Error(String(err));
			if (init?.signal?.aborted) {
				throw lastError.name === 'AbortError'
					? lastError
					: new DOMException('Aborted', 'AbortError');
			}
			recordDiagnostic('warn', 'model-download', 'Model download attempt failed', {
				attempt: attempt + 1,
			});
		}
	}

	throw lastError ?? new Error('Failed to download model file');
}
