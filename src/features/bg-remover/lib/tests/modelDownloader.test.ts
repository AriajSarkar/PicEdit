import { describe, expect, test } from 'bun:test';
import { robustDownload } from '../modelDownloader';

function makeStreamResponse(chunks: Uint8Array[], headers?: HeadersInit): Response {
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			for (const chunk of chunks) controller.enqueue(chunk);
			controller.close();
		},
	});
	return new Response(stream, {
		status: 200,
		statusText: 'OK',
		...(headers ? { headers } : {}),
	});
}

describe('robustDownload streaming progress', () => {
	test('reports incremental byte deltas from response stream and preserves payload', async () => {
		const deltas: number[] = [];
		const mockFetch = (async () =>
			makeStreamResponse(
				[new Uint8Array([1, 2, 3]), new Uint8Array([4, 5]), new Uint8Array([6])],
				{ 'Content-Length': '6' },
			)) as unknown as typeof fetch;

		const buffer = await robustDownload(
			mockFetch,
			'https://staticimgly.com/model.bin',
			undefined,
			(delta) => deltas.push(delta),
		);

		expect(deltas).toEqual([3, 2, 1]);
		expect(Array.from(new Uint8Array(buffer))).toEqual([1, 2, 3, 4, 5, 6]);
	});

	test('falls back to arrayBuffer when response.body is unavailable', async () => {
		const deltas: number[] = [];
		const payload = new Uint8Array([9, 8, 7, 6]);
		const mockFetch = (async () => ({
			ok: true,
			status: 200,
			statusText: 'OK',
			body: null,
			headers: new Headers({ 'Content-Length': '4' }),
			arrayBuffer: async () => payload.buffer.slice(0),
		})) as unknown as typeof fetch;

		const buffer = await robustDownload(
			mockFetch,
			'https://staticimgly.com/model.bin',
			undefined,
			(delta) => deltas.push(delta),
		);

		expect(deltas).toEqual([4]);
		expect(Array.from(new Uint8Array(buffer))).toEqual([9, 8, 7, 6]);
	});

	test('rolls back emitted delta bytes on truncated retry before succeeding', async () => {
		const deltas: number[] = [];
		let attempt = 0;
		const mockFetch = (async () => {
			attempt++;
			if (attempt === 1) {
				return makeStreamResponse([new Uint8Array([1, 2])], { 'Content-Length': '4' });
			}
			return makeStreamResponse([new Uint8Array([1, 2, 3, 4])], { 'Content-Length': '4' });
		}) as unknown as typeof fetch;

		const buffer = await robustDownload(
			mockFetch,
			'https://staticimgly.com/model.bin',
			undefined,
			(delta) => deltas.push(delta),
		);

		const total = deltas.reduce((sum, d) => sum + d, 0);
		expect(attempt).toBe(2);
		expect(deltas).toEqual([2, -2, 4]);
		expect(total).toBe(4);
		expect(buffer.byteLength).toBe(4);
	});

	test('throws AbortError DOMException when aborted before or during download', async () => {
		const controller = new AbortController();
		controller.abort();
		let calls = 0;
		const mockFetch = (async () => {
			calls++;
			return makeStreamResponse([new Uint8Array([1, 2])]);
		}) as unknown as typeof fetch;

		let preAbortErr: unknown;
		try {
			await robustDownload(mockFetch, 'https://example.com/model.bin', {
				signal: controller.signal,
			});
		} catch (err) {
			preAbortErr = err;
		}
		expect(preAbortErr instanceof DOMException).toBe(true);
		expect((preAbortErr as DOMException).name).toBe('AbortError');
		expect(calls).toBe(0);

		const midController = new AbortController();
		const midFetch = (async () =>
			new Response(
				new ReadableStream<Uint8Array>({
					start(streamController) {
						streamController.enqueue(new Uint8Array([1, 2]));
						midController.abort();
						streamController.enqueue(new Uint8Array([3, 4]));
						streamController.close();
					},
				}),
				{ status: 200, statusText: 'OK' },
			)) as unknown as typeof fetch;

		let midAbortErr: unknown;
		try {
			await robustDownload(midFetch, 'https://example.com/model.bin', {
				signal: midController.signal,
			});
		} catch (err) {
			midAbortErr = err;
		}
		expect(midAbortErr instanceof DOMException).toBe(true);
		expect((midAbortErr as DOMException).name).toBe('AbortError');
	});

	test('streams into a single preallocated buffer when expectedBytes matches and spills safely on overflow', async () => {
		const exactFetch = (async () =>
			makeStreamResponse([new Uint8Array([10, 20]), new Uint8Array([30, 40, 50])], {
				'Content-Length': '5',
			})) as unknown as typeof fetch;
		const exactBuf = await robustDownload(
			exactFetch,
			'https://example.com/exact.bin',
			undefined,
			undefined,
			5,
		);
		expect(Array.from(new Uint8Array(exactBuf))).toEqual([10, 20, 30, 40, 50]);

		const overflowFetch = (async () =>
			makeStreamResponse(
				[new Uint8Array([1, 2]), new Uint8Array([3, 4, 5]), new Uint8Array([6])],
				{ 'Content-Length': '6' },
			)) as unknown as typeof fetch;
		const overflowBuf = await robustDownload(
			overflowFetch,
			'https://example.com/overflow.bin',
			undefined,
			undefined,
			3,
		);
		expect(Array.from(new Uint8Array(overflowBuf))).toEqual([1, 2, 3, 4, 5, 6]);
	});
});
