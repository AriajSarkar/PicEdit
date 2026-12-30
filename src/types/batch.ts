// ═══════════════════════════════════════════════════════════════════
// Shared Batch Processing Types
// ═══════════════════════════════════════════════════════════════════

export type BatchItemStatus = 'pending' | 'processing' | 'done' | 'error';

export interface BatchItem {
	id: string;
	status: BatchItemStatus;
	progress: number;
	stage: string;
	error?: string | undefined;
}

/**
 * Process function signature.
 * Receives the item, an AbortSignal for cancellation, and a progress callback.
 * Should return a partial update to merge into the item on success.
 */
export type ProcessFn<T extends BatchItem> = (
	item: T,
	signal: AbortSignal,
	onProgress: (stage: string, percent: number) => void,
) => Promise<Partial<T>>;
