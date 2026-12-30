import { beforeEach, describe, expect, it } from 'bun:test';
import {
	DIAGNOSTICS_MAX_ENTRIES,
	clearDiagnostics,
	formatDiagnosticsReport,
	getDiagnostics,
	recordDiagnostic,
	subscribeDiagnostics,
} from '../diagnostics';

describe('diagnostics', () => {
	beforeEach(() => {
		clearDiagnostics();
	});

	it('enforces bounded ring buffer of 200 entries in chronological order', () => {
		for (let i = 0; i < DIAGNOSTICS_MAX_ENTRIES + 25; i++) {
			recordDiagnostic('info', 'pool', `msg-${i}`);
		}
		const entries = getDiagnostics();
		expect(entries.length).toBe(DIAGNOSTICS_MAX_ENTRIES);
		expect(entries[0]?.msg).toBe('msg-25');
		expect(entries[entries.length - 1]?.msg).toBe(`msg-${DIAGNOSTICS_MAX_ENTRIES + 24}`);
	});

	it('strips privacy-sensitive meta keys and normalizes non-finite numbers', () => {
		recordDiagnostic('warn', 'upload', 'Validated batch', {
			count: 3,
			ratio: Number.NaN,
			fileName: 'secret.jpg',
			filePath: 'private/path',
			dataUrl: 'data:image/png;base64,abc',
			blobSize: 123,
			contentType: 'image/png',
		});

		const entry = getDiagnostics()[0];
		expect(entry?.meta).toEqual({ count: 3, ratio: null });
	});

	it('notifies subscribers and formats valid JSON reports', () => {
		let hits = 0;
		const unsub = subscribeDiagnostics(() => {
			hits++;
		});

		recordDiagnostic('error', 'worker', 'Crash recovered', { active: 2 });
		unsub();
		recordDiagnostic('info', 'worker', 'Ignored after unsub');

		expect(hits).toBe(1);

		const parsed = JSON.parse(formatDiagnosticsReport({ build: 'test' })) as {
			generatedAt: string;
			info: { build: string };
			entries: { msg: string }[];
		};
		expect(typeof parsed.generatedAt).toBe('string');
		expect(parsed.info.build).toBe('test');
		expect(parsed.entries.length).toBe(2);
	});
});
