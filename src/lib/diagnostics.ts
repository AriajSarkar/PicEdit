// ═══════════════════════════════════════════════════════════════════
// PicEdit — Privacy-Preserving Local Diagnostics Ring Buffer
//
// Stores at most 200 structured entries strictly in memory. Never logs
// filenames, image bytes, data URLs, or external network beacons.
// ═══════════════════════════════════════════════════════════════════

export type DiagnosticLevel = 'info' | 'warn' | 'error';

export type DiagnosticMetaValue = string | number | boolean | null;

export interface DiagnosticEntry {
	ts: number;
	level: DiagnosticLevel;
	scope: string;
	msg: string;
	meta?: Record<string, DiagnosticMetaValue> | undefined;
}

export const DIAGNOSTICS_MAX_ENTRIES = 200;

const FORBIDDEN_META_KEY_RE = /file|name|path|dataurl|blob|content|src|uri|url/i;
const MAX_MSG_LENGTH = 240;
const MAX_META_STRING_LENGTH = 120;

const buffer: (DiagnosticEntry | undefined)[] = new Array<DiagnosticEntry | undefined>(
	DIAGNOSTICS_MAX_ENTRIES,
);
let writeIndex = 0;
let count = 0;

const listeners = new Set<() => void>();

function sanitizeMeta(
	meta?: Record<string, DiagnosticMetaValue>,
): Record<string, DiagnosticMetaValue> | undefined {
	if (!meta) return undefined;
	const clean: Record<string, DiagnosticMetaValue> = {};
	let hasKeys = false;
	for (const [key, value] of Object.entries(meta)) {
		if (FORBIDDEN_META_KEY_RE.test(key)) continue;
		if (typeof value === 'string') {
			clean[key] = value.slice(0, MAX_META_STRING_LENGTH);
		} else if (typeof value === 'number') {
			clean[key] = Number.isFinite(value) ? value : null;
		} else {
			clean[key] = value;
		}
		hasKeys = true;
	}
	return hasKeys ? clean : undefined;
}

function notifyListeners(): void {
	for (const listener of listeners) {
		listener();
	}
}

/**
 * Append a structured diagnostic entry into the fixed-size ring buffer.
 * Complexity: O(1) time and bounded O(DIAGNOSTICS_MAX_ENTRIES) memory.
 */
export function recordDiagnostic(
	level: DiagnosticLevel,
	scope: string,
	msg: string,
	meta?: Record<string, DiagnosticMetaValue>,
): void {
	const safeMeta = sanitizeMeta(meta);
	const entry: DiagnosticEntry = {
		ts: Date.now(),
		level,
		scope: scope.slice(0, 48),
		msg: msg.slice(0, MAX_MSG_LENGTH),
		...(safeMeta ? { meta: safeMeta } : {}),
	};

	buffer[writeIndex] = entry;
	writeIndex = (writeIndex + 1) % DIAGNOSTICS_MAX_ENTRIES;
	if (count < DIAGNOSTICS_MAX_ENTRIES) count++;
	notifyListeners();
}

/** Read buffered diagnostic entries in chronological order (oldest first). */
export function getDiagnostics(): DiagnosticEntry[] {
	const result: DiagnosticEntry[] = [];
	const start = count < DIAGNOSTICS_MAX_ENTRIES ? 0 : writeIndex;
	for (let i = 0; i < count; i++) {
		const idx = (start + i) % DIAGNOSTICS_MAX_ENTRIES;
		const entry = buffer[idx];
		if (entry) result.push(entry);
	}
	return result;
}

/** Clear all buffered diagnostic entries. */
export function clearDiagnostics(): void {
	buffer.fill(undefined);
	writeIndex = 0;
	count = 0;
	notifyListeners();
}

/** Subscribe to ring buffer updates; returns an unsubscribe function. */
export function subscribeDiagnostics(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/** Format a local JSON report combining optional snapshot metadata and logs. */
export function formatDiagnosticsReport(extra?: Record<string, unknown>): string {
	return JSON.stringify(
		{
			generatedAt: new Date().toISOString(),
			...(extra ? { info: extra } : {}),
			entries: getDiagnostics(),
		},
		null,
		2,
	);
}
