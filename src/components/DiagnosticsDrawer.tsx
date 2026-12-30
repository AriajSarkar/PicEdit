'use client';

import { memo, useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { probeCapabilities, type BrowserCapabilities } from '@/lib/capabilities';
import {
	clearDiagnostics,
	formatDiagnosticsReport,
	getDiagnostics,
	subscribeDiagnostics,
	type DiagnosticEntry,
} from '@/lib/diagnostics';
import { formatBytes } from '@/lib/imageUtils';

export interface DiagnosticsDrawerProps {
	open: boolean;
	onClose: () => void;
}

interface StorageSnapshot {
	usage: number | null;
	quota: number | null;
	swState: string;
}

const LEVEL_CLASS: Record<DiagnosticEntry['level'], string> = {
	info: 'text-info',
	warn: 'text-warning',
	error: 'text-error',
};

async function readStorageSnapshot(caps: BrowserCapabilities): Promise<StorageSnapshot> {
	let usage: number | null = null;
	let quota: number | null = null;
	let swState = 'unsupported';

	if (caps.storageEstimate) {
		try {
			const est = await navigator.storage.estimate();
			usage = typeof est.usage === 'number' ? est.usage : null;
			quota = typeof est.quota === 'number' ? est.quota : null;
		} catch {
			// Ignore estimate errors
		}
	}

	if (typeof navigator !== 'undefined' && navigator.serviceWorker) {
		swState = navigator.serviceWorker.controller ? 'active' : 'uncontrolled';
	}

	return { usage, quota, swState };
}

export const DiagnosticsDrawer = memo(function DiagnosticsDrawer({
	open,
	onClose,
}: DiagnosticsDrawerProps) {
	const [entries, setEntries] = useState<DiagnosticEntry[]>(() => getDiagnostics());
	const [caps, setCaps] = useState<BrowserCapabilities | null>(null);
	const [storage, setStorage] = useState<StorageSnapshot>({
		usage: null,
		quota: null,
		swState: 'checking',
	});
	const [actionMessage, setActionMessage] = useState<string | null>(null);

	useEffect(() => {
		if (!open) return;
		const probed = probeCapabilities();
		setCaps(probed);
		setEntries(getDiagnostics());
		void readStorageSnapshot(probed).then(setStorage);

		const unsub = subscribeDiagnostics(() => setEntries(getDiagnostics()));
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') onClose();
		};
		window.addEventListener('keydown', onKeyDown);
		return () => {
			unsub();
			window.removeEventListener('keydown', onKeyDown);
		};
	}, [open, onClose]);

	const handleCopyJson = useCallback(async () => {
		const report = formatDiagnosticsReport({ capabilities: caps, storage });
		try {
			if (navigator.clipboard?.writeText) {
				await navigator.clipboard.writeText(report);
				setActionMessage('Diagnostics JSON copied.');
			} else {
				setActionMessage('Clipboard unavailable in this context.');
			}
		} catch {
			setActionMessage('Could not copy diagnostics JSON.');
		}
	}, [caps, storage]);

	const handleClearLogs = useCallback(() => {
		clearDiagnostics();
		setActionMessage('Logs cleared.');
	}, []);

	const handleResetSettings = useCallback(() => {
		try {
			window.localStorage.clear();
			setActionMessage('Saved settings cleared.');
		} catch {
			setActionMessage('Could not access localStorage.');
		}
	}, []);

	const handleForceSwUpdate = useCallback(async () => {
		try {
			const reg = await navigator.serviceWorker?.getRegistration();
			if (!reg) {
				setActionMessage('No active service worker found.');
				return;
			}
			await reg.update();
			reg.waiting?.postMessage({ type: 'SKIP_WAITING' });
			setActionMessage('Service worker update requested.');
		} catch {
			setActionMessage('Service worker update failed.');
		}
	}, []);

	return (
		<AnimatePresence>
			{open && (
				<div
					className="fixed inset-0 z-50 flex justify-end"
					role="dialog"
					aria-modal="true"
					aria-label="Local diagnostics"
				>
					<motion.button
						type="button"
						aria-label="Close diagnostics"
						initial={{ opacity: 0 }}
						animate={{ opacity: 1 }}
						exit={{ opacity: 0 }}
						transition={{ duration: 0.16 }}
						onClick={onClose}
						className="absolute inset-0 bg-black/60 backdrop-blur-xs"
					/>
					<motion.aside
						initial={{ x: '100%' }}
						animate={{ x: 0 }}
						exit={{ x: '100%' }}
						transition={{ duration: 0.2, ease: 'easeOut' }}
						className="bg-surface border-border relative flex h-full w-full max-w-md flex-col border-l shadow-2xl"
					>
						<div className="border-border flex items-center justify-between border-b px-4 py-3">
							<div>
								<h2 className="text-foreground text-sm font-semibold">
									Local Diagnostics
								</h2>
								<p className="text-muted text-xs">
									100% in-memory · no filenames or images logged
								</p>
							</div>
							<button
								type="button"
								onClick={onClose}
								aria-label="Close diagnostics drawer"
								className="text-muted hover:text-foreground inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg hover:bg-white/5"
							>
								<svg
									className="h-4 w-4"
									fill="none"
									viewBox="0 0 24 24"
									stroke="currentColor"
									strokeWidth={2}
									aria-hidden="true"
								>
									<path
										strokeLinecap="round"
										strokeLinejoin="round"
										d="M6 18L18 6M6 6l12 12"
									/>
								</svg>
							</button>
						</div>

						<div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
							{caps && (
								<section className="bg-elevated border-border space-y-1.5 rounded-xl border p-3">
									<h3 className="text-secondary text-[10px] font-semibold tracking-wider uppercase">
										Environment
									</h3>
									<dl className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-[11px]">
										<dt className="text-muted">Secure Context</dt>
										<dd className="text-foreground">
											{String(caps.isSecureContext)}
										</dd>
										<dt className="text-muted">Cross-Origin Isolated</dt>
										<dd className="text-foreground">
											{String(caps.crossOriginIsolated)}
										</dd>
										<dt className="text-muted">WASM SIMD</dt>
										<dd className="text-foreground">{String(caps.wasmSimd)}</dd>
										<dt className="text-muted">AVIF Encode</dt>
										<dd className="text-foreground">
											{String(caps.avifCanvasEncode)}
										</dd>
										<dt className="text-muted">OPFS / Picker</dt>
										<dd className="text-foreground">
											{String(caps.opfs)} / {String(caps.showSaveFilePicker)}
										</dd>
										<dt className="text-muted">Cores / Pool</dt>
										<dd className="text-foreground">
											{caps.hardwareConcurrency} / {caps.recommendedPoolSize}
										</dd>
										<dt className="text-muted">Service Worker</dt>
										<dd className="text-foreground">{storage.swState}</dd>
										<dt className="text-muted">Storage Usage</dt>
										<dd className="text-foreground">
											{storage.usage !== null
												? formatBytes(storage.usage)
												: 'n/a'}
											{storage.quota !== null
												? ` / ${formatBytes(storage.quota)}`
												: ''}
										</dd>
									</dl>
								</section>
							)}

							<section className="flex flex-wrap gap-2">
								<button
									type="button"
									onClick={() => void handleCopyJson()}
									className="btn-secondary min-h-9 px-3 py-1.5 text-xs"
								>
									Copy JSON
								</button>
								<button
									type="button"
									onClick={handleResetSettings}
									className="btn-secondary min-h-9 px-3 py-1.5 text-xs"
								>
									Reset Settings
								</button>
								<button
									type="button"
									onClick={() => void handleForceSwUpdate()}
									className="btn-secondary min-h-9 px-3 py-1.5 text-xs"
								>
									Check SW Update
								</button>
								<button
									type="button"
									onClick={handleClearLogs}
									className="btn-secondary min-h-9 px-3 py-1.5 text-xs"
								>
									Clear Logs
								</button>
							</section>

							{actionMessage && (
								<p className="text-accent-text text-xs" role="status">
									{actionMessage}
								</p>
							)}

							<section className="space-y-2">
								<h3 className="text-secondary text-[10px] font-semibold tracking-wider uppercase">
									Recent Events ({entries.length})
								</h3>
								{entries.length === 0 ? (
									<p className="text-muted">No diagnostic events recorded yet.</p>
								) : (
									<ul className="space-y-1.5 font-mono text-[11px]">
										{entries
											.slice()
											.reverse()
											.map((entry, idx) => (
												<li
													key={`${entry.ts}-${idx}`}
													className="bg-elevated border-border rounded-lg border px-2.5 py-1.5"
												>
													<div className="flex items-center justify-between gap-2">
														<span className={LEVEL_CLASS[entry.level]}>
															[{entry.level}] {entry.scope}
														</span>
														<span className="text-muted text-[10px] tabular-nums">
															{new Date(
																entry.ts,
															).toLocaleTimeString()}
														</span>
													</div>
													<p className="text-foreground mt-0.5 wrap-break-word">
														{entry.msg}
													</p>
												</li>
											))}
									</ul>
								)}
							</section>
						</div>
					</motion.aside>
				</div>
			)}
		</AnimatePresence>
	);
});
