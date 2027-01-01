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
	expectedBytes?: number,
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
				let preallocated: Uint8Array<ArrayBuffer> | null =
					typeof expectedBytes === 'number' &&
					Number.isFinite(expectedBytes) &&
					expectedBytes > 0
						? new Uint8Array(Math.trunc(expectedBytes))
						: null;
				let chunks: Uint8Array[] | null = preallocated ? null : [];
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
							if (preallocated && chunks === null) {
								if (totalBytes + value.byteLength <= preallocated.byteLength) {
									preallocated.set(value, totalBytes);
								} else {
									// Server sent more bytes than expected; spill to chunk list without losing data.
									chunks =
										totalBytes > 0
											? [preallocated.slice(0, totalBytes), value]
											: [value];
									preallocated = null;
								}
							} else {
								chunks?.push(value);
							}
							totalBytes += value.byteLength;
							attemptBytes += value.byteLength;
							onProgress?.(value.byteLength);
						}
					}
				} finally {
					reader.releaseLock();
				}

				if (preallocated && chunks === null) {
					data =
						totalBytes === preallocated.byteLength
							? preallocated.buffer
							: preallocated.slice(0, totalBytes).buffer;
				} else {
					const chunkList = chunks ?? [];
					const firstChunk = chunkList[0];
					if (
						chunkList.length === 1 &&
						firstChunk &&
						firstChunk.byteOffset === 0 &&
						firstChunk.byteLength === firstChunk.buffer.byteLength &&
						firstChunk.buffer instanceof ArrayBuffer
					) {
						data = firstChunk.buffer;
					} else {
						const merged = new Uint8Array(totalBytes);
						let offset = 0;
						for (const chunk of chunkList) {
							merged.set(chunk, offset);
							offset += chunk.byteLength;
						}
						data = merged.buffer;
					}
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
