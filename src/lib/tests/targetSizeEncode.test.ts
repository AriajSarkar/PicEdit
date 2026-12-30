import { describe, expect, test } from 'bun:test';
import { encodeToTargetBytes } from '../targetSizeEncode';

function fakeBlob(bytes: number): Blob {
	return new Blob([new Uint8Array(Math.max(1, Math.round(bytes)))]);
}

describe('encodeToTargetBytes', () => {
	test('fast-paths maxQuality when already within budget', async () => {
		const res = await encodeToTargetBytes(async (q) => fakeBlob(q * 1000), {
			maxBytes: 1200,
			minBytes: 200,
		});
		expect(res.withinBudget).toBe(true);
		expect(res.exceededMax).toBe(false);
		expect(res.belowMin).toBe(false);
		expect(res.iterations).toBe(1);
		expect(res.quality).toBe(0.98);
	});

	test('binary-searches to sharpest candidate inside [minBytes, maxBytes]', async () => {
		const res = await encodeToTargetBytes(async (q) => fakeBlob(q * 1000), {
			maxBytes: 500,
			minBytes: 200,
		});
		expect(res.withinBudget).toBe(true);
		expect(res.sizeBytes).toBeLessThanOrEqual(500);
		expect(res.sizeBytes).toBeGreaterThanOrEqual(450);
		expect(res.iterations).toBeLessThanOrEqual(10);
	});

	test('returns smallest blob with exceededMax instead of q=1.0 when infeasible', async () => {
		const res = await encodeToTargetBytes(async (q) => fakeBlob(5000 + q * 5000), {
			maxBytes: 1000,
		});
		expect(res.withinBudget).toBe(false);
		expect(res.exceededMax).toBe(true);
		expect(res.quality).toBeLessThan(0.1);
		expect(res.sizeBytes).toBeLessThan(5500);
	});

	test('reports belowMin when even maxQuality stays below lower bound', async () => {
		const res = await encodeToTargetBytes(async (q) => fakeBlob(q * 100), {
			maxBytes: 500,
			minBytes: 200,
		});
		expect(res.withinBudget).toBe(false);
		expect(res.belowMin).toBe(true);
		expect(res.exceededMax).toBe(false);
		expect(res.quality).toBe(0.98);
	});
});
