'use client';

import { memo, useCallback, useEffect, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ErrorBoundary } from '@/components';
import { useDocScanner } from '@/features/img-converter/hooks/useDocScanner';
import type { ScannerStep } from '@/features/img-converter/lib/scannerTypes';
import { CameraViewfinder } from './CameraViewfinder';
import { CornerAdjustCanvas } from './CornerAdjustCanvas';
import { ScanEnhanceStep } from './ScanEnhanceStep';

export interface DocScannerModalProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onComplete: (files: File[], openPdfAfter: boolean) => void;
}

const subscribeNoop = () => () => {};

const STEP_LABELS: readonly { id: ScannerStep; label: string }[] = [
	{ id: 'capture', label: 'Capture' },
	{ id: 'adjust', label: 'Adjust' },
	{ id: 'enhance', label: 'Enhance' },
];

export const DocScannerModal = memo(function DocScannerModal({
	open,
	onOpenChange,
	onComplete,
}: DocScannerModalProps) {
	const isClient = useSyncExternalStore(
		subscribeNoop,
		() => true,
		() => false,
	);
	const handleClose = useCallback(() => onOpenChange(false), [onOpenChange]);
	const scanner = useDocScanner({ open, onComplete, onClose: handleClose });

	useEffect(() => {
		if (!open) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape' && !scanner.isBusy) {
				onOpenChange(false);
			}
		};
		const prevOverflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		window.addEventListener('keydown', onKeyDown);
		return () => {
			document.body.style.overflow = prevOverflow;
			window.removeEventListener('keydown', onKeyDown);
		};
	}, [open, onOpenChange, scanner.isBusy]);

	const handleToggleAutoCapture = useCallback(() => {
		scanner.setConfig((prev) => ({ ...prev, autoCapture: !prev.autoCapture }));
	}, [scanner]);

	const handleOpenTray = useCallback(() => {
		const last = scanner.pages[scanner.pages.length - 1];
		if (last) scanner.selectPage(last.id, 'enhance');
	}, [scanner]);

	const handleEditCorners = useCallback(() => {
		if (scanner.activePage) scanner.selectPage(scanner.activePage.id, 'adjust');
	}, [scanner]);

	if (!isClient) return null;

	return createPortal(
		<AnimatePresence>
			{open && (
				<motion.div
					key="doc-scanner-backdrop"
					initial={{ opacity: 0 }}
					animate={{ opacity: 1 }}
					exit={{ opacity: 0 }}
					transition={{ duration: 0.16 }}
					onClick={() => {
						if (!scanner.isBusy) onOpenChange(false);
					}}
					className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 sm:p-4"
				>
					<motion.div
						key="doc-scanner-panel"
						role="dialog"
						aria-modal="true"
						aria-labelledby="doc-scanner-title"
						initial={{ opacity: 0, y: 24, scale: 0.99 }}
						animate={{ opacity: 1, y: 0, scale: 1 }}
						exit={{ opacity: 0, y: 18, scale: 0.99 }}
						transition={{ type: 'spring', stiffness: 420, damping: 36 }}
						onClick={(e) => e.stopPropagation()}
						className="border-border bg-elevated flex h-dvh w-full flex-col overflow-hidden sm:h-[92dvh] sm:max-w-4xl sm:rounded-2xl sm:border sm:shadow-2xl"
					>
						{/* Header */}
						<header className="border-border flex shrink-0 items-center justify-between gap-3 border-b px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2.5">
							<div className="min-w-0">
								<h2
									id="doc-scanner-title"
									className="text-foreground text-sm font-semibold sm:text-base"
								>
									Document Scanner
								</h2>
								<nav
									aria-label="Scanner steps"
									className="mt-0.5 flex items-center gap-1.5 text-[11px]"
								>
									{STEP_LABELS.map((item, idx) => {
										const active = scanner.step === item.id;
										return (
											<span
												key={item.id}
												className="flex items-center gap-1.5"
											>
												{idx > 0 && (
													<span className="text-muted" aria-hidden="true">
														/
													</span>
												)}
												<span
													className={
														active
															? 'text-accent-text font-semibold'
															: 'text-muted'
													}
												>
													{item.label}
												</span>
											</span>
										);
									})}
								</nav>
							</div>

							<button
								type="button"
								onClick={handleClose}
								disabled={scanner.isBusy}
								aria-label="Close document scanner"
								className="text-muted hover:text-foreground hover:bg-surface-hover flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg transition-colors disabled:opacity-40"
							>
								<svg
									className="h-5 w-5"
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
						</header>

						{/* Inline error banner */}
						{scanner.error && (
							<div
								role="alert"
								className="border-error/30 bg-error-soft text-error flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2 text-xs"
							>
								<span>{scanner.error}</span>
								<button
									type="button"
									onClick={() => scanner.setError(null)}
									aria-label="Dismiss scanner error"
									className="min-h-8 min-w-8 shrink-0 rounded-md hover:bg-white/10"
								>
									×
								</button>
							</div>
						)}

						{/* Isolated error boundary for camera / WASM errors */}
						<ErrorBoundary
							scope="scanner"
							title="Scanner encountered an error"
							onReset={() => scanner.scanNextPage()}
						>
							<div className="relative flex min-h-0 flex-1 flex-col">
								{scanner.step === 'capture' && (
									<CameraViewfinder
										cameraStatus={scanner.cameraStatus}
										torchSupported={scanner.torchSupported}
										torchOn={scanner.torchOn}
										autoCapture={scanner.config.autoCapture}
										pageCount={scanner.pages.length}
										isBusy={scanner.isBusy}
										onStartCamera={scanner.startCamera}
										onStopCamera={scanner.stopCamera}
										onToggleTorch={scanner.toggleTorch}
										onToggleAutoCapture={handleToggleAutoCapture}
										onCaptureFrame={scanner.captureFromVideo}
										onImportFile={scanner.importFile}
										onOpenTray={handleOpenTray}
									/>
								)}

								{scanner.step === 'adjust' && scanner.draft && (
									<CornerAdjustCanvas
										draft={scanner.draft}
										isBusy={scanner.isBusy}
										onCornersChange={scanner.updateDraftCorners}
										onRedetect={() => void scanner.redetectDraft()}
										onRotateCW={(c) => void scanner.rotateDraftCW(c)}
										onRetake={scanner.scanNextPage}
										onConfirm={() => void scanner.confirmCorners()}
									/>
								)}

								{scanner.step === 'enhance' && scanner.activePage && (
									<ScanEnhanceStep
										page={scanner.activePage}
										pages={scanner.pages}
										isBusy={scanner.isBusy}
										isEnhancing={scanner.isEnhancing}
										onPresetChange={(preset, strength, debounceMs) =>
											scanner.rerenderActiveEnhance(
												preset,
												strength,
												debounceMs,
											)
										}
										onApplyToAll={() => void scanner.applyFilterToAll()}
										onEditCorners={handleEditCorners}
										onSelectPage={(id) => scanner.selectPage(id, 'enhance')}
										onRemovePage={scanner.removePage}
										onScanNext={scanner.scanNextPage}
										onFinish={(openPdf) => void scanner.finishScan(openPdf)}
									/>
								)}

								{/* Busy progress veil */}
								{scanner.isBusy && (
									<div
										role="status"
										aria-live="polite"
										className="bg-background/75 absolute inset-0 z-20 flex items-center justify-center"
									>
										<div className="border-border bg-elevated flex items-center gap-3 rounded-xl border px-4 py-3 shadow-xl">
											<span className="border-accent h-4 w-4 animate-spin rounded-full border-2 border-t-transparent" />
											<span className="text-foreground text-xs font-medium">
												{scanner.busyMessage || 'Processing…'}
											</span>
										</div>
									</div>
								)}
							</div>
						</ErrorBoundary>
					</motion.div>
				</motion.div>
			)}
		</AnimatePresence>,
		document.body,
	);
});
