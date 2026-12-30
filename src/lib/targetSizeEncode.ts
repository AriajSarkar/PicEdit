// ═══════════════════════════════════════════════════════════════════
// PicEdit — Shared Closed-Loop Target-KB Rate Control
// Pure utility (zero React / DOM deps) usable in main thread and workers.
// Supports both maxBytes and minBytes (e.g. China COVA 40-120 KB, PAN 20-50 KB).
// ═══════════════════════════════════════════════════════════════════

export interface TargetSizeOptions {
	/** Upper byte limit (inclusive). Must be > 0 to enforce. */
	maxBytes: number;
	/** Optional lower byte limit (inclusive). 0 = no lower bound. */
	minBytes?: number;
	/** Lowest allowed encoder quality (0.01..1.0). Default 0.05. */
	minQuality?: number;
	/** Highest allowed encoder quality (0.01..1.0). Default 0.98. */
	maxQuality?: number;
	/** Maximum binary-search iterations. Default 10. */
	maxIterations?: number;
	/** Stop early when valid blob reaches this fraction of maxBytes. Default 0.9. */
	fillRatio?: number;
}

export interface TargetSizeResult {
	blob: Blob;
	quality: number;
	sizeBytes: number;
	iterations: number;
	/** True when minBytes <= sizeBytes <= maxBytes. */
	withinBudget: boolean;
	/** True when even minQuality exceeded maxBytes. */
	exceededMax: boolean;
	/** True when even maxQuality stayed below minBytes. */
	belowMin: boolean;
}

/**
 * Find the highest-quality encoded Blob satisfying `[minBytes, maxBytes]`.
 *
 * Tracks `bestValid` (largest blob inside budget) separately from `smallest`
 * so an overshooting search never silently falls back to `quality = 1.0`.
 */
export async function encodeToTargetBytes(
	encodeAtQuality: (quality: number) => Promise<Blob>,
	options: TargetSizeOptions,
): Promise<TargetSizeResult> {
	const maxBytes = Math.max(0, Math.floor(options.maxBytes));
	const minBytes = Math.max(0, Math.floor(options.minBytes ?? 0));
	const minQuality = Math.max(0.01, Math.min(1, options.minQuality ?? 0.05));
	const maxQuality = Math.max(minQuality, Math.min(1, options.maxQuality ?? 0.98));
	const maxIterations = Math.max(1, Math.min(20, Math.floor(options.maxIterations ?? 10)));
	const fillRatio = Math.max(0.5, Math.min(1, options.fillRatio ?? 0.9));

	if (maxBytes <= 0) {
		const blob = await encodeAtQuality(maxQuality);
		return {
			blob,
			quality: maxQuality,
			sizeBytes: blob.size,
			iterations: 1,
			withinBudget: blob.size >= minBytes,
			exceededMax: false,
			belowMin: blob.size < minBytes,
		};
	}

	let lo = minQuality;
	let hi = maxQuality;
	let iterations = 0;

	let bestValid: { blob: Blob; quality: number } | null = null;
	let smallest: { blob: Blob; quality: number } | null = null;
	let largest: { blob: Blob; quality: number } | null = null;

	const record = (blob: Blob, quality: number) => {
		if (!smallest || blob.size < smallest.blob.size) {
			smallest = { blob, quality };
		}
		if (!largest || blob.size > largest.blob.size) {
			largest = { blob, quality };
		}
		if (blob.size <= maxBytes && blob.size >= minBytes) {
			if (!bestValid || blob.size > bestValid.blob.size) {
				bestValid = { blob, quality };
			}
		}
	};

	// Fast-path probe at maxQuality: if already within [minBytes, maxBytes], done in 1 encode.
	const highBlob = await encodeAtQuality(maxQuality);
	iterations += 1;
	record(highBlob, maxQuality);
	if (highBlob.size <= maxBytes && highBlob.size >= minBytes) {
		return {
			blob: highBlob,
			quality: maxQuality,
			sizeBytes: highBlob.size,
			iterations,
			withinBudget: true,
			exceededMax: false,
			belowMin: false,
		};
	}
	if (highBlob.size < minBytes) {
		return {
			blob: highBlob,
			quality: maxQuality,
			sizeBytes: highBlob.size,
			iterations,
			withinBudget: false,
			exceededMax: false,
			belowMin: true,
		};
	}

	// Binary search within [minQuality, maxQuality].
	while (iterations < maxIterations && hi - lo > 0.005) {
		const mid = (lo + hi) * 0.5;
		const blob = await encodeAtQuality(mid);
		iterations += 1;
		record(blob, mid);

		if (blob.size > maxBytes) {
			hi = mid;
		} else if (blob.size < minBytes) {
			lo = mid;
		} else {
			if (blob.size >= maxBytes * fillRatio) {
				return {
					blob,
					quality: mid,
					sizeBytes: blob.size,
					iterations,
					withinBudget: true,
					exceededMax: false,
					belowMin: false,
				};
			}
			lo = mid;
		}
	}

	if (bestValid !== null) {
		const chosen: { blob: Blob; quality: number } = bestValid;
		return {
			blob: chosen.blob,
			quality: chosen.quality,
			sizeBytes: chosen.blob.size,
			iterations,
			withinBudget: true,
			exceededMax: false,
			belowMin: false,
		};
	}

	// No valid candidate found: pick closest safe blob (smallest if we exceeded maxBytes,
	// else largest if all stayed under minBytes).
	if (smallest !== null) {
		const sm: { blob: Blob; quality: number } = smallest;
		if (sm.blob.size > maxBytes) {
			return {
				blob: sm.blob,
				quality: sm.quality,
				sizeBytes: sm.blob.size,
				iterations,
				withinBudget: false,
				exceededMax: true,
				belowMin: false,
			};
		}
	}

	// If smallest <= maxBytes and bestValid is null, largest may be > maxBytes while smallest < minBytes.
	// Prefer smallest under maxBytes over violating maxBytes (portal hard caps usually reject oversize).
	const fallback = (smallest ?? largest ?? { blob: highBlob, quality: maxQuality }) as {
		blob: Blob;
		quality: number;
	};
	return {
		blob: fallback.blob,
		quality: fallback.quality,
		sizeBytes: fallback.blob.size,
		iterations,
		withinBudget: false,
		exceededMax: fallback.blob.size > maxBytes,
		belowMin: fallback.blob.size < minBytes,
	};
}
