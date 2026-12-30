'use client';

import { memo, useState, useCallback, useMemo, useEffect, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { FeedbackBanner, type FeedbackMessage } from '@/components';
import type { ConverterConfig, PerFileOverride } from '@/features/img-converter/types';
import type { BuiltPdf, PdfCreateAction } from '@/features/img-converter/hooks/useConversion';
import { ExportBuildingView, ExportPdfReadyView } from './ExportPdfReadyView';
import { ExportSheetFooter } from './ExportSheetFooter';
import { PdfOptionsCard } from './PdfOptionsCard';
import { PdfPageOrderList, type PdfOrderItem } from './PdfPageOrderList';

export type ExportSheetTab = 'pdf' | 'share-files' | 'download';

export interface ExportSheetItem extends PdfOrderItem {
	status: string;
	override?: PerFileOverride | undefined;
}

interface ExportSheetProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	activeTab: ExportSheetTab;
	onTabChange: (tab: ExportSheetTab) => void;
	mode: 'convert' | 'trace';
	items: readonly ExportSheetItem[];
	doneCount: number;
	doneSummary?: string | undefined;
	canShare: boolean;
	config: ConverterConfig;
	onConfigChange: (next: ConverterConfig | ((prev: ConverterConfig) => ConverterConfig)) => void;
	isBuildingPdf: boolean;
	pdfProgress: { stage: string; percent: number } | null;
	lastBuiltPdf: BuiltPdf | null;
	onBuildPdf: (selectedIds: string[], action: PdfCreateAction) => Promise<BuiltPdf | null>;
	onShareBuiltPdf: () => Promise<void>;
	onDownloadBuiltPdf: () => void;
	onShareSeparate: () => Promise<void>;
	onDownloadSeparate: () => Promise<void>;
	onConvertSeparatePdfs?: (() => void) | undefined;
	showSeparatePdfOption?: boolean | undefined;
	feedback?: FeedbackMessage | null | undefined;
	onDismissFeedback?: (() => void) | undefined;
}

const subscribeNoop = () => () => {};

export const ExportSheet = memo(function ExportSheet({
	open,
	onOpenChange,
	activeTab,
	onTabChange,
	mode,
	items,
	doneCount,
	doneSummary,
	canShare,
	config,
	onConfigChange,
	isBuildingPdf,
	pdfProgress,
	lastBuiltPdf,
	onBuildPdf,
	onShareBuiltPdf,
	onDownloadBuiltPdf,
	onShareSeparate,
	onDownloadSeparate,
	onConvertSeparatePdfs,
	showSeparatePdfOption = false,
	feedback = null,
	onDismissFeedback,
}: ExportSheetProps) {
	const isClient = useSyncExternalStore(
		subscribeNoop,
		() => true,
		() => false,
	);
	const [orderedIds, setOrderedIds] = useState<string[]>([]);
	const [excludedIds, setExcludedIds] = useState<Set<string>>(() => new Set());
	const [scope, setScope] = useState<'all' | 'pdf-only'>('all');
	const [showReadyPdf, setShowReadyPdf] = useState(false);

	const availableTabs = useMemo<ExportSheetTab[]>(() => {
		const tabs: ExportSheetTab[] = [];
		if (mode === 'convert' && items.length >= 1) tabs.push('pdf');
		if (doneCount > 0) {
			tabs.push('share-files');
			tabs.push('download');
		}
		return tabs;
	}, [mode, items.length, doneCount]);

	const selectedTab: ExportSheetTab = availableTabs.includes(activeTab)
		? activeTab
		: (availableTabs[0] ?? 'download');

	const displayItems = useMemo(() => {
		const byId = new Map(items.map((item) => [item.id, item]));
		const ordered: ExportSheetItem[] = [];
		const seen = new Set<string>();
		for (const id of orderedIds) {
			const item = byId.get(id);
			if (item && !seen.has(id)) {
				ordered.push(item);
				seen.add(id);
			}
		}
		for (const item of items) {
			if (!seen.has(item.id)) {
				ordered.push(item);
				seen.add(item.id);
			}
		}
		return ordered;
	}, [items, orderedIds]);

	const pdfTargetedIds = useMemo(
		() => displayItems.filter((i) => i.override?.outputFormat === 'pdf').map((i) => i.id),
		[displayItems],
	);

	const selectedOrderedIds = useMemo(
		() => displayItems.filter((item) => !excludedIds.has(item.id)).map((item) => item.id),
		[displayItems, excludedIds],
	);

	const pageNumberById = useMemo(() => {
		const map = new Map<string, number>();
		selectedOrderedIds.forEach((id, idx) => map.set(id, idx + 1));
		return map;
	}, [selectedOrderedIds]);

	useEffect(() => {
		if (!open) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape' && !isBuildingPdf) {
				setShowReadyPdf(false);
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
	}, [open, isBuildingPdf, onOpenChange]);

	const handleClose = useCallback(() => {
		if (isBuildingPdf) return;
		setShowReadyPdf(false);
		onOpenChange(false);
	}, [isBuildingPdf, onOpenChange]);

	const handleScopeChange = useCallback(
		(nextScope: 'all' | 'pdf-only') => {
			setScope(nextScope);
			if (nextScope === 'all') {
				setExcludedIds(new Set());
			} else {
				const allowed = new Set(pdfTargetedIds);
				setExcludedIds(
					new Set(displayItems.filter((i) => !allowed.has(i.id)).map((i) => i.id)),
				);
			}
		},
		[displayItems, pdfTargetedIds],
	);

	const toggleItem = useCallback((id: string) => {
		setExcludedIds((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	}, []);

	const selectAll = useCallback(() => setExcludedIds(new Set()), []);
	const deselectAll = useCallback(
		() => setExcludedIds(new Set(displayItems.map((i) => i.id))),
		[displayItems],
	);

	const moveItem = useCallback(
		(id: string, direction: -1 | 1) => {
			const currentOrder = displayItems.map((i) => i.id);
			const idx = currentOrder.indexOf(id);
			const targetIdx = idx + direction;
			if (idx === -1 || targetIdx < 0 || targetIdx >= currentOrder.length) return;
			const nextOrder = [...currentOrder];
			const a = nextOrder[idx];
			const b = nextOrder[targetIdx];
			if (a !== undefined && b !== undefined) {
				nextOrder[idx] = b;
				nextOrder[targetIdx] = a;
			}
			setOrderedIds(nextOrder);
		},
		[displayItems],
	);

	const updateConfig = useCallback(
		(patch: Partial<ConverterConfig>) => {
			onConfigChange((prev) => ({ ...prev, ...patch }));
		},
		[onConfigChange],
	);

	const handleBuildPdf = useCallback(
		async (action: 'ready' | 'download') => {
			if (selectedOrderedIds.length < 1) return;
			const built = await onBuildPdf(selectedOrderedIds, action);
			if (built) setShowReadyPdf(true);
		},
		[selectedOrderedIds, onBuildPdf],
	);

	const handleShareSeparate = useCallback(async () => {
		onOpenChange(false);
		await onShareSeparate();
	}, [onOpenChange, onShareSeparate]);

	const handleDownloadSeparate = useCallback(async () => {
		onOpenChange(false);
		await onDownloadSeparate();
	}, [onOpenChange, onDownloadSeparate]);

	if (!isClient || availableTabs.length === 0) return null;

	const selectedCount = selectedOrderedIds.length;
	const allSelected = selectedCount === displayItems.length;
	const showingReadyState = !isBuildingPdf && showReadyPdf && lastBuiltPdf !== null;
	const progressPct = pdfProgress?.percent ?? 0;

	return createPortal(
		<AnimatePresence>
			{open && (
				<motion.div
					key="export-sheet-backdrop"
					initial={{ opacity: 0 }}
					animate={{ opacity: 1 }}
					exit={{ opacity: 0 }}
					transition={{ duration: 0.16 }}
					className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 sm:items-center sm:p-4"
					onClick={handleClose}
				>
					<motion.div
						key="export-sheet-panel"
						role="dialog"
						aria-modal="true"
						aria-labelledby="export-sheet-title"
						initial={{ opacity: 0, y: 36, scale: 0.98 }}
						animate={{ opacity: 1, y: 0, scale: 1 }}
						exit={{ opacity: 0, y: 28, scale: 0.98 }}
						transition={{ type: 'spring', stiffness: 420, damping: 34 }}
						onClick={(e) => e.stopPropagation()}
						className="border-border bg-elevated flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-2xl border shadow-2xl sm:max-w-lg sm:rounded-2xl"
					>
						<div
							className="mx-auto mt-2.5 mb-1 h-1 w-10 shrink-0 rounded-full bg-white/15 sm:hidden"
							aria-hidden="true"
						/>

						{/* Header */}
						<div className="border-border flex shrink-0 items-center justify-between gap-3 border-b px-4 py-3">
							<div className="min-w-0">
								<h2
									id="export-sheet-title"
									className="text-foreground text-base font-semibold"
								>
									{showingReadyState ? 'PDF Ready' : 'Export & Share'}
								</h2>
								<p className="text-muted text-xs">
									{showingReadyState
										? canShare
											? 'Tap Share PDF below to open your share menu'
											: 'Tap Download PDF below to save it on this device'
										: `${items.length} ${items.length === 1 ? 'item' : 'items'} · Everything stays on device`}
								</p>
							</div>
							<button
								type="button"
								onClick={handleClose}
								disabled={isBuildingPdf}
								aria-label="Close export sheet"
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
						</div>

						{/* Body */}
						<div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
							{isBuildingPdf ? (
								<ExportBuildingView
									stage={pdfProgress?.stage ?? ''}
									percent={progressPct}
								/>
							) : showingReadyState && lastBuiltPdf ? (
								<ExportPdfReadyView
									builtPdf={lastBuiltPdf}
									canShare={canShare}
									feedback={feedback}
									onDismissFeedback={onDismissFeedback}
									onShare={onShareBuiltPdf}
									onDownload={onDownloadBuiltPdf}
									onBack={() => setShowReadyPdf(false)}
								/>
							) : (
								<>
									{feedback && onDismissFeedback && (
										<FeedbackBanner
											feedback={feedback}
											onDismiss={onDismissFeedback}
										/>
									)}
									{/* Option 1: Merge into 1 PDF */}
									{availableTabs.includes('pdf') && (
										<div
											className={`rounded-xl border transition-colors ${
												selectedTab === 'pdf'
													? 'border-accent/40 bg-accent-soft/40'
													: 'border-border bg-surface/40'
											}`}
										>
											<button
												type="button"
												aria-pressed={selectedTab === 'pdf'}
												onClick={() => onTabChange('pdf')}
												className="flex min-h-14 w-full items-start gap-3 p-3 text-left"
											>
												<span
													aria-hidden="true"
													className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
														selectedTab === 'pdf'
															? 'border-accent'
															: 'border-border-light'
													}`}
												>
													{selectedTab === 'pdf' && (
														<span className="bg-accent h-2 w-2 rounded-full" />
													)}
												</span>
												<div className="min-w-0 flex-1">
													<div className="flex flex-wrap items-center gap-2">
														<span className="text-foreground text-sm font-semibold">
															Merge into 1 PDF
														</span>
														<span className="bg-accent-soft text-accent-text rounded-full px-2 py-0.5 text-[10px] font-medium">
															Recommended
														</span>
													</div>
													<p className="text-secondary mt-0.5 text-xs">
														Best for WhatsApp, email &amp; printing
													</p>
												</div>
											</button>

											{selectedTab === 'pdf' && (
												<div className="space-y-3 px-3 pb-3">
													<PdfOptionsCard
														config={config}
														onUpdateConfig={updateConfig}
														totalCount={displayItems.length}
														pdfTargetedCount={pdfTargetedIds.length}
														scope={scope}
														onScopeChange={handleScopeChange}
													/>
													<PdfPageOrderList
														displayItems={displayItems}
														selectedCount={selectedCount}
														allSelected={allSelected}
														pageNumberById={pageNumberById}
														onToggleItem={toggleItem}
														onMoveItem={moveItem}
														onSelectAll={selectAll}
														onDeselectAll={deselectAll}
													/>
													{showSeparatePdfOption &&
														onConvertSeparatePdfs && (
															<button
																type="button"
																onClick={() => {
																	onOpenChange(false);
																	onConvertSeparatePdfs();
																}}
																className="text-secondary hover:text-accent-text text-xs underline underline-offset-4 transition-colors"
															>
																Or convert as {items.length}{' '}
																separate 1-page PDFs
															</button>
														)}
												</div>
											)}
										</div>
									)}

									{/* Option 2: Share Separate Files */}
									{availableTabs.includes('share-files') && (
										<button
											type="button"
											aria-pressed={selectedTab === 'share-files'}
											onClick={() => onTabChange('share-files')}
											className={`flex min-h-14 w-full items-start gap-3 rounded-xl border p-3 text-left transition-colors ${
												selectedTab === 'share-files'
													? 'border-accent/40 bg-accent-soft/40'
													: 'border-border bg-surface/40 hover:border-border-light'
											}`}
										>
											<span
												aria-hidden="true"
												className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
													selectedTab === 'share-files'
														? 'border-accent'
														: 'border-border-light'
												}`}
											>
												{selectedTab === 'share-files' && (
													<span className="bg-accent h-2 w-2 rounded-full" />
												)}
											</span>
											<div className="min-w-0 flex-1">
												<span className="text-foreground block text-sm font-semibold">
													Share Separate Files ({doneCount})
												</span>
												<p className="text-secondary mt-0.5 text-xs">
													{doneSummary
														? `Send converted files (${doneSummary})`
														: `Send ${doneCount} ${doneCount === 1 ? 'file' : 'files'} directly`}
												</p>
												{doneCount > 1 && (
													<p className="text-muted mt-1 text-[11px] leading-snug">
														Some apps like WhatsApp only accept 1 file
														at a time. Merge into 1 PDF for guaranteed
														delivery.
													</p>
												)}
												{!canShare && (
													<p className="text-muted mt-1 text-[11px]">
														Opens share sheet on mobile HTTPS.
													</p>
												)}
											</div>
										</button>
									)}

									{/* Option 3: Download / Save ZIP */}
									{availableTabs.includes('download') && (
										<button
											type="button"
											aria-pressed={selectedTab === 'download'}
											onClick={() => onTabChange('download')}
											className={`flex min-h-14 w-full items-start gap-3 rounded-xl border p-3 text-left transition-colors ${
												selectedTab === 'download'
													? 'border-accent/40 bg-accent-soft/40'
													: 'border-border bg-surface/40 hover:border-border-light'
											}`}
										>
											<span
												aria-hidden="true"
												className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
													selectedTab === 'download'
														? 'border-accent'
														: 'border-border-light'
												}`}
											>
												{selectedTab === 'download' && (
													<span className="bg-accent h-2 w-2 rounded-full" />
												)}
											</span>
											<div className="min-w-0 flex-1">
												<span className="text-foreground block text-sm font-semibold">
													{doneCount === 1
														? 'Download File'
														: `Download ZIP (${doneCount})`}
												</span>
												<p className="text-secondary mt-0.5 text-xs">
													{doneCount === 1
														? 'Save converted file directly to device'
														: 'Save all files in one deduplicated ZIP archive'}
												</p>
											</div>
										</button>
									)}
								</>
							)}
						</div>

						{!isBuildingPdf && !showingReadyState && (
							<ExportSheetFooter
								selectedTab={selectedTab}
								selectedCount={selectedCount}
								doneCount={doneCount}
								canShare={canShare}
								onBuildPdf={(action) => void handleBuildPdf(action)}
								onShareSeparate={() => void handleShareSeparate()}
								onDownloadSeparate={() => void handleDownloadSeparate()}
							/>
						)}
					</motion.div>
				</motion.div>
			)}
		</AnimatePresence>,
		document.body,
	);
});
