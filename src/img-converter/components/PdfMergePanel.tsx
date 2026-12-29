'use client';
/* eslint-disable @next/next/no-img-element */

import { memo, useState, useCallback, useMemo, useEffect, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import type { ConverterConfig, PdfPageSize, PdfOrientation } from '@/img-converter/types';
import type { ConversionItem, PdfCreateAction } from '@/img-converter/hooks/useConversion';

interface PdfMergePanelProps {
	items: ConversionItem[];
	config: ConverterConfig;
	onConfigChange: (next: ConverterConfig | ((prev: ConverterConfig) => ConverterConfig)) => void;
	canShare: boolean;
	isBuildingPdf: boolean;
	pdfProgress: { stage: string; percent: number } | null;
	onCreatePdf: (selectedIds: string[], action: Exclude<PdfCreateAction, 'ready'>) => void;
	/** Optional controlled open state (e.g. triggered from mobile sticky bar too) */
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
	/** Hide the inline trigger button when rendered solely as a portal modal */
	hideTrigger?: boolean;
}

const subscribeNoop = () => () => {};

const QUICK_PAGE_SIZES: { value: PdfPageSize; label: string }[] = [
	{ value: 'fit', label: 'Fit' },
	{ value: 'a4', label: 'A4' },
	{ value: 'letter', label: 'Letter' },
];

const QUICK_ORIENTATIONS: { value: PdfOrientation; label: string }[] = [
	{ value: 'auto', label: 'Auto' },
	{ value: 'portrait', label: 'Portrait' },
	{ value: 'landscape', label: 'Landscape' },
];

export const PdfMergePanel = memo(function PdfMergePanel({
	items,
	config,
	onConfigChange,
	canShare,
	isBuildingPdf,
	pdfProgress,
	onCreatePdf,
	open,
	onOpenChange,
	hideTrigger = false,
}: PdfMergePanelProps) {
	const [internalOpen, setInternalOpen] = useState(false);
	const isClient = useSyncExternalStore(
		subscribeNoop,
		() => true,
		() => false,
	);
	const isControlled = open !== undefined;
	const isOpen = isControlled ? open : internalOpen;

	const setOpen = useCallback(
		(next: boolean) => {
			if (isControlled) {
				onOpenChange?.(next);
			} else {
				setInternalOpen(next);
			}
		},
		[isControlled, onOpenChange],
	);

	// Track user page order and explicit exclusions (new items auto-selected at the end)
	const [orderedIds, setOrderedIds] = useState<string[]>([]);
	const [excludedIds, setExcludedIds] = useState<Set<string>>(() => new Set());

	const displayItems = useMemo(() => {
		const byId = new Map(items.map((item) => [item.id, item]));
		const ordered: ConversionItem[] = [];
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

	const selectedOrderedIds = useMemo(
		() => displayItems.filter((item) => !excludedIds.has(item.id)).map((item) => item.id),
		[displayItems, excludedIds],
	);

	const pageNumberById = useMemo(() => {
		const map = new Map<string, number>();
		selectedOrderedIds.forEach((id, idx) => map.set(id, idx + 1));
		return map;
	}, [selectedOrderedIds]);

	// Escape key + body scroll lock while sheet is open
	useEffect(() => {
		if (!isOpen || isBuildingPdf) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') setOpen(false);
		};
		const prevOverflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		window.addEventListener('keydown', onKeyDown);
		return () => {
			document.body.style.overflow = prevOverflow;
			window.removeEventListener('keydown', onKeyDown);
		};
	}, [isOpen, isBuildingPdf, setOpen]);

	const toggleItem = useCallback((id: string) => {
		setExcludedIds((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	}, []);

	const selectAll = useCallback(() => {
		setExcludedIds(new Set());
	}, []);

	const deselectAll = useCallback(() => {
		setExcludedIds(new Set(displayItems.map((i) => i.id)));
	}, [displayItems]);

	const moveItem = useCallback(
		(id: string, direction: -1 | 1) => {
			const currentOrder = displayItems.map((i) => i.id);
			const idx = currentOrder.indexOf(id);
			const targetIdx = idx + direction;
			if (idx === -1 || targetIdx < 0 || targetIdx >= currentOrder.length) return;
			const nextOrder = [...currentOrder];
			[nextOrder[idx], nextOrder[targetIdx]] = [nextOrder[targetIdx], nextOrder[idx]];
			setOrderedIds(nextOrder);
		},
		[displayItems],
	);

	const handleCreate = useCallback(
		(action: Exclude<PdfCreateAction, 'ready'>) => {
			if (selectedOrderedIds.length < 1) return;
			setOpen(false);
			onCreatePdf(selectedOrderedIds, action);
		},
		[selectedOrderedIds, onCreatePdf, setOpen],
	);

	const updateConfig = useCallback(
		(patch: Partial<ConverterConfig>) => {
			onConfigChange((prev) => ({ ...prev, ...patch }));
		},
		[onConfigChange],
	);

	if (items.length < 1) return null;

	const selectedCount = selectedOrderedIds.length;
	const allSelected = selectedCount === displayItems.length;
	const isSmallPreset = config.pdfDpi <= 150;
	const progressPct = pdfProgress?.percent ?? 0;

	const triggerButtonLabel =
		items.length === 1 ? 'Create PDF' : `Create PDF (${items.length})`;

	const modalContent = isClient
		? createPortal(
					<AnimatePresence>
						{isOpen && !isBuildingPdf && (
							<motion.div
								key="pdf-sheet-backdrop"
								initial={{ opacity: 0 }}
								animate={{ opacity: 1 }}
								exit={{ opacity: 0 }}
								transition={{ duration: 0.16 }}
								className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4"
								onClick={() => setOpen(false)}
							>
								<motion.div
									key="pdf-sheet-panel"
									role="dialog"
									aria-modal="true"
									aria-labelledby="pdf-sheet-title"
									initial={{ opacity: 0, y: 36, scale: 0.98 }}
									animate={{ opacity: 1, y: 0, scale: 1 }}
									exit={{ opacity: 0, y: 28, scale: 0.98 }}
									transition={{ type: 'spring', stiffness: 420, damping: 34 }}
									onClick={(e) => e.stopPropagation()}
									className="w-full sm:max-w-lg max-h-[90dvh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-border bg-elevated shadow-2xl overflow-hidden"
								>
									{/* Mobile drag handle */}
									<div
										className="sm:hidden w-10 h-1 rounded-full bg-white/15 mx-auto mt-2.5 mb-1 shrink-0"
										aria-hidden="true"
									/>

									{/* Header */}
									<div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-border shrink-0">
										<div className="min-w-0">
											<h2
												id="pdf-sheet-title"
												className="text-base font-semibold text-foreground"
											>
												Create PDF
											</h2>
											<p className="text-xs text-muted">
												{displayItems.length === 1
													? 'Choose page size & quality, then share or download'
													: 'Reorder pages with the arrows, then share or download'}
											</p>
										</div>
										<div className="flex items-center gap-1 shrink-0">
											{displayItems.length > 1 && (
												<button
													type="button"
													onClick={allSelected ? deselectAll : selectAll}
													className="min-h-10 px-2.5 rounded-lg text-xs font-medium text-accent hover:bg-accent/10 transition-colors"
												>
													{allSelected ? 'None' : 'All'}
												</button>
											)}
											<button
												type="button"
												onClick={() => setOpen(false)}
												className="min-w-11 min-h-11 flex items-center justify-center rounded-lg text-muted hover:text-foreground hover:bg-surface-hover transition-colors"
												aria-label="Close PDF creator"
											>
												<svg
													className="w-5 h-5"
													fill="none"
													viewBox="0 0 24 24"
													stroke="currentColor"
													strokeWidth={2}
													aria-hidden="true"
													focusable={false}
												>
													<path
														strokeLinecap="round"
														strokeLinejoin="round"
														d="M6 18L18 6M6 6l12 12"
													/>
												</svg>
											</button>
										</div>
									</div>

									{/* Scrollable body */}
									<div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-4">
										{/* Quick inline PDF settings */}
										<div className="rounded-xl border border-border bg-surface/70 p-3 space-y-3">
											{/* Page Size */}
											<div>
												<div className="flex items-center justify-between mb-1.5">
													<span className="text-xs font-medium text-foreground">
														Page Size
													</span>
													{(config.pdfPageSize === 'a3' ||
														config.pdfPageSize === 'legal') && (
														<span className="text-[11px] text-accent font-mono uppercase">
															Current: {config.pdfPageSize}
														</span>
													)}
												</div>
												<div className="grid grid-cols-3 gap-2">
													{QUICK_PAGE_SIZES.map(({ value, label }) => {
														const isActive =
															config.pdfPageSize === value;
														return (
															<button
																key={value}
																type="button"
																aria-pressed={isActive}
																onClick={() =>
																	updateConfig({
																		pdfPageSize: value,
																	})
																}
																className={`min-h-11 px-2 py-2 rounded-lg text-xs font-medium transition-all ${
																	isActive
																		? 'bg-accent/15 text-accent border border-accent/40'
																		: 'bg-elevated text-muted border border-border hover:text-foreground'
																}`}
															>
																{label}
															</button>
														);
													})}
												</div>
											</div>

											{/* Quality preset */}
											<div>
												<div className="flex items-center justify-between mb-1.5">
													<span className="text-xs font-medium text-foreground">
														Quality
													</span>
													<span className="text-[11px] text-muted font-mono tabular-nums">
														{config.pdfDpi} DPI ·{' '}
														{Math.round(config.quality * 100)}%
													</span>
												</div>
												<div className="grid grid-cols-2 gap-2">
													<button
														type="button"
														aria-pressed={isSmallPreset}
														onClick={() =>
															updateConfig({
																pdfDpi: 150,
																quality: 0.72,
															})
														}
														className={`min-h-11 px-2.5 py-2 rounded-lg text-left transition-all ${
															isSmallPreset
																? 'bg-accent/15 text-accent border border-accent/40'
																: 'bg-elevated text-muted border border-border hover:text-foreground'
														}`}
													>
														<span className="block text-xs font-semibold leading-tight">
															Small (150 DPI)
														</span>
														<span className="block text-[10px] opacity-75 mt-0.5 leading-none">
															Best for WhatsApp
														</span>
													</button>
													<button
														type="button"
														aria-pressed={!isSmallPreset}
														onClick={() =>
															updateConfig({
																pdfDpi: 300,
																quality: 0.92,
															})
														}
														className={`min-h-11 px-2.5 py-2 rounded-lg text-left transition-all ${
															!isSmallPreset
																? 'bg-accent/15 text-accent border border-accent/40'
																: 'bg-elevated text-muted border border-border hover:text-foreground'
														}`}
													>
														<span className="block text-xs font-semibold leading-tight">
															Print (300 DPI)
														</span>
														<span className="block text-[10px] opacity-75 mt-0.5 leading-none">
															Crisp &amp; sharp
														</span>
													</button>
												</div>
											</div>

											{/* Orientation */}
											{config.pdfPageSize !== 'fit' && (
												<div>
													<span className="block text-xs font-medium text-foreground mb-1.5">
														Orientation
													</span>
													<div className="grid grid-cols-3 gap-2">
														{QUICK_ORIENTATIONS.map(
															({ value, label }) => {
																const isActive =
																	config.pdfOrientation === value;
																return (
																	<button
																		key={value}
																		type="button"
																		aria-pressed={isActive}
																		onClick={() =>
																			updateConfig({
																				pdfOrientation:
																					value,
																			})
																		}
																		className={`min-h-11 px-2 py-2 rounded-lg text-xs font-medium transition-all ${
																			isActive
																				? 'bg-accent/15 text-accent border border-accent/40'
																				: 'bg-elevated text-muted border border-border hover:text-foreground'
																		}`}
																	>
																		{label}
																	</button>
																);
															},
														)}
													</div>
												</div>
											)}
										</div>

										{/* Page list with selection + reorder controls */}
										<div className="space-y-2">
											<div className="flex items-center justify-between">
												<span className="text-xs font-medium text-secondary uppercase tracking-wider">
													Pages ({selectedCount}/{displayItems.length})
												</span>
												{displayItems.length > 1 && (
													<span className="text-[11px] text-muted">
														Use arrows to reorder
													</span>
												)}
											</div>

											<div className="space-y-1.5">
												{displayItems.map((item, index) => {
													const pageNum = pageNumberById.get(item.id);
													const isChecked = pageNum !== undefined;
													const isFirst = index === 0;
													const isLast =
														index === displayItems.length - 1;

													return (
														<div
															key={item.id}
															className={`flex items-center gap-2 rounded-xl border p-2 transition-colors ${
																isChecked
																	? 'bg-accent-soft border-accent/30'
																	: 'bg-surface/40 border-border/60 opacity-70'
															}`}
														>
															{/* Toggle area */}
															<button
																type="button"
																onClick={() => toggleItem(item.id)}
																aria-pressed={isChecked}
																aria-label={`${
																	isChecked
																		? 'Exclude'
																		: 'Include'
																} ${item.file.name} in PDF`}
																className="flex-1 min-w-0 flex items-center gap-2.5 text-left min-h-11"
															>
																{/* Checkbox */}
																<span
																	className={`w-5 h-5 rounded-md border shrink-0 flex items-center justify-center transition-colors ${
																		isChecked
																			? 'bg-accent border-accent'
																			: 'border-border-light bg-surface'
																	}`}
																	aria-hidden="true"
																>
																	{isChecked && (
																		<svg
																			className="w-3.5 h-3.5 text-white"
																			fill="none"
																			viewBox="0 0 24 24"
																			stroke="currentColor"
																			strokeWidth={3}
																		>
																			<path
																				strokeLinecap="round"
																				strokeLinejoin="round"
																				d="M5 13l4 4L19 7"
																			/>
																		</svg>
																	)}
																</span>

																{/* Thumbnail */}
																<div className="w-10 h-10 rounded-lg overflow-hidden bg-surface border border-border shrink-0">
																	<img
																		src={item.thumbnail}
																		alt=""
																		className="w-full h-full object-cover"
																	/>
																</div>

																{/* Name & Page badge */}
																<div className="flex-1 min-w-0">
																	<p className="text-xs sm:text-sm text-foreground truncate">
																		{item.file.name}
																	</p>
																	<span
																		className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium ${
																			isChecked
																				? 'bg-accent/20 text-accent'
																				: 'bg-elevated text-muted'
																		}`}
																	>
																		{isChecked
																			? `Page ${pageNum}`
																			: 'Excluded'}
																	</span>
																</div>
															</button>

															{/* Move Up / Move Down buttons (44px touch targets) */}
															{displayItems.length > 1 && (
																<div className="flex items-center gap-1 shrink-0">
																	<button
																		type="button"
																		onClick={() =>
																			moveItem(item.id, -1)
																		}
																		disabled={isFirst}
																		aria-label={`Move ${item.file.name} up`}
																		title="Move up"
																		className="min-w-11 min-h-11 flex items-center justify-center rounded-lg border border-border bg-elevated text-foreground hover:bg-surface-hover disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
																	>
																		<svg
																			className="w-4 h-4"
																			fill="none"
																			viewBox="0 0 24 24"
																			stroke="currentColor"
																			strokeWidth={2}
																			aria-hidden="true"
																			focusable={false}
																		>
																			<path
																				strokeLinecap="round"
																				strokeLinejoin="round"
																				d="M5 15l7-7 7 7"
																			/>
																		</svg>
																	</button>
																	<button
																		type="button"
																		onClick={() =>
																			moveItem(item.id, 1)
																		}
																		disabled={isLast}
																		aria-label={`Move ${item.file.name} down`}
																		title="Move down"
																		className="min-w-11 min-h-11 flex items-center justify-center rounded-lg border border-border bg-elevated text-foreground hover:bg-surface-hover disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
																	>
																		<svg
																			className="w-4 h-4"
																			fill="none"
																			viewBox="0 0 24 24"
																			stroke="currentColor"
																			strokeWidth={2}
																			aria-hidden="true"
																			focusable={false}
																		>
																			<path
																				strokeLinecap="round"
																				strokeLinejoin="round"
																				d="M19 9l-7 7-7-7"
																			/>
																		</svg>
																	</button>
																</div>
															)}
														</div>
													);
												})}
											</div>
										</div>
									</div>

									{/* Footer actions */}
									<div className="shrink-0 border-t border-border bg-surface/90 px-4 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] space-y-2.5">
										<div className="flex items-center justify-between text-xs text-muted">
											<span>
												{selectedCount}{' '}
												{selectedCount === 1 ? 'page' : 'pages'} selected
											</span>
											<span>Processed locally</span>
										</div>
										<div className="flex flex-col min-[360px]:flex-row gap-2">
											<button
												type="button"
												onClick={() => handleCreate('share')}
												disabled={selectedCount < 1}
												title={
													canShare
														? 'Share PDF via system share sheet'
														: 'Opens system share sheet on mobile (Android/iOS) over HTTPS'
												}
												className={`${
													canShare ? 'btn-primary' : 'btn-secondary'
												} min-h-11 flex-1 px-4 py-2.5 text-sm flex items-center justify-center gap-2 disabled:opacity-40`}
											>
												<svg
													className="w-4 h-4 shrink-0"
													fill="none"
													viewBox="0 0 24 24"
													stroke="currentColor"
													strokeWidth={2}
													aria-hidden="true"
													focusable={false}
												>
													<path
														strokeLinecap="round"
														strokeLinejoin="round"
														d="M7.217 10.907a2.25 2.25 0 100 2.186m0-2.186c.18.324.283.696.283 1.093s-.103.77-.283 1.093m0-2.186l9.566-5.314m-9.566 7.5l9.566 5.314m0 0a2.25 2.25 0 103.935 2.186 2.25 2.25 0 00-3.935-2.186zm0-12.814a2.25 2.25 0 103.933-2.185 2.25 2.25 0 00-3.933 2.185z"
													/>
												</svg>
												Share PDF
											</button>
											<button
												type="button"
												onClick={() => handleCreate('download')}
												disabled={selectedCount < 1}
												className={`${
													canShare ? 'btn-secondary' : 'btn-primary'
												} min-h-11 flex-1 px-4 py-2.5 text-sm flex items-center justify-center gap-2 disabled:opacity-40`}
											>
												<svg
													className="w-4 h-4 shrink-0"
													fill="none"
													viewBox="0 0 24 24"
													stroke="currentColor"
													strokeWidth={2}
													aria-hidden="true"
													focusable={false}
												>
													<path
														strokeLinecap="round"
														strokeLinejoin="round"
														d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3"
													/>
												</svg>
												Download PDF
											</button>
										</div>
									</div>
								</motion.div>
							</motion.div>
						)}
					</AnimatePresence>,
					document.body,
				)
		: null;

	if (hideTrigger) {
		return modalContent;
	}

	return (
		<>
			<button
				type="button"
				onClick={() => setOpen(true)}
				disabled={isBuildingPdf}
				className="btn-secondary min-h-11 sm:min-h-0 text-sm px-4 py-2 disabled:opacity-60 inline-flex items-center justify-center gap-1.5"
				title="Create a PDF from one or more images"
			>
				{isBuildingPdf ? (
					<>
						<svg
							className="w-3.5 h-3.5 animate-spin shrink-0"
							fill="none"
							viewBox="0 0 24 24"
							aria-hidden="true"
							focusable={false}
						>
							<circle
								className="opacity-25"
								cx="12"
								cy="12"
								r="10"
								stroke="currentColor"
								strokeWidth="4"
							/>
							<path
								className="opacity-75"
								fill="currentColor"
								d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
							/>
						</svg>
						<span className="tabular-nums">PDF {progressPct}%</span>
					</>
				) : (
					<>
						<svg
							className="w-3.5 h-3.5 shrink-0"
							fill="none"
							viewBox="0 0 24 24"
							stroke="currentColor"
							strokeWidth={2}
							aria-hidden="true"
							focusable={false}
						>
							<path
								strokeLinecap="round"
								strokeLinejoin="round"
								d="M19 20H5a2 2 0 01-2-2V6a2 2 0 012-2h10a2 2 0 012 2v1m2 13a2 2 0 01-2-2V9a2 2 0 012-2h2a2 2 0 012 2v9a2 2 0 01-2 2h-2z"
							/>
						</svg>
						<span>{triggerButtonLabel}</span>
					</>
				)}
			</button>
			{modalContent}
		</>
	);
});
