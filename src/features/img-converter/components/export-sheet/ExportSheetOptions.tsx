'use client';

import { memo } from 'react';
import type { ConverterConfig } from '@/features/img-converter/types';
import type { ExportSheetItem, ExportSheetTab } from './ExportSheet';
import { PdfOptionsCard } from './PdfOptionsCard';
import { PdfPageOrderList } from './PdfPageOrderList';

interface ExportSheetOptionsProps {
	availableTabs: readonly ExportSheetTab[];
	selectedTab: ExportSheetTab;
	onTabChange: (tab: ExportSheetTab) => void;
	onClose: () => void;
	canShare: boolean;
	isInsecureHttp: boolean;
	doneCount: number;
	doneSummary?: string | undefined;
	itemCount: number;
	config: ConverterConfig;
	onUpdateConfig: (patch: Partial<ConverterConfig>) => void;
	displayItems: readonly ExportSheetItem[];
	pdfTargetedCount: number;
	scope: 'all' | 'pdf-only';
	onScopeChange: (nextScope: 'all' | 'pdf-only') => void;
	selectedCount: number;
	allSelected: boolean;
	pageNumberById: ReadonlyMap<string, number>;
	onToggleItem: (id: string) => void;
	onMoveItem: (id: string, direction: -1 | 1) => void;
	onSelectAll: () => void;
	onDeselectAll: () => void;
	showSeparatePdfOption: boolean;
	onConvertSeparatePdfs?: (() => void) | undefined;
}

function RadioIndicator({ selected }: { selected: boolean }) {
	return (
		<span
			aria-hidden="true"
			className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
				selected ? 'border-accent' : 'border-border-light'
			}`}
		>
			{selected && <span className="bg-accent h-2 w-2 rounded-full" />}
		</span>
	);
}

export const ExportSheetOptions = memo(function ExportSheetOptions({
	availableTabs,
	selectedTab,
	onTabChange,
	onClose,
	canShare,
	isInsecureHttp,
	doneCount,
	doneSummary,
	itemCount,
	config,
	onUpdateConfig,
	displayItems,
	pdfTargetedCount,
	scope,
	onScopeChange,
	selectedCount,
	allSelected,
	pageNumberById,
	onToggleItem,
	onMoveItem,
	onSelectAll,
	onDeselectAll,
	showSeparatePdfOption,
	onConvertSeparatePdfs,
}: ExportSheetOptionsProps) {
	return (
		<>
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
						<RadioIndicator selected={selectedTab === 'pdf'} />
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
								onUpdateConfig={onUpdateConfig}
								totalCount={displayItems.length}
								pdfTargetedCount={pdfTargetedCount}
								scope={scope}
								onScopeChange={onScopeChange}
							/>
							<PdfPageOrderList
								displayItems={displayItems}
								selectedCount={selectedCount}
								allSelected={allSelected}
								pageNumberById={pageNumberById}
								onToggleItem={onToggleItem}
								onMoveItem={onMoveItem}
								onSelectAll={onSelectAll}
								onDeselectAll={onDeselectAll}
							/>
							{showSeparatePdfOption && onConvertSeparatePdfs && (
								<button
									type="button"
									onClick={() => {
										onClose();
										onConvertSeparatePdfs();
									}}
									className="text-secondary hover:text-accent-text text-xs underline underline-offset-4 transition-colors"
								>
									Or convert as {itemCount} separate 1-page PDFs
								</button>
							)}
						</div>
					)}
				</div>
			)}

			{/* Option 2: Share Separate Files */}
			{availableTabs.includes('share-files') && (
				<div
					className={`rounded-xl border transition-colors ${
						selectedTab === 'share-files'
							? 'border-accent/40 bg-accent-soft/40'
							: 'border-border bg-surface/40 hover:border-border-light'
					}`}
				>
					<button
						type="button"
						aria-pressed={selectedTab === 'share-files'}
						onClick={() => onTabChange('share-files')}
						className="flex min-h-14 w-full items-start gap-3 p-3 text-left"
					>
						<RadioIndicator selected={selectedTab === 'share-files'} />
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
									Some apps like WhatsApp only accept 1 file at a time. Merge into
									1 PDF for guaranteed delivery.
								</p>
							)}
							{!canShare && selectedTab !== 'share-files' && (
								<p className="text-muted mt-1 text-[11px]">
									Opens share sheet on mobile HTTPS.
								</p>
							)}
						</div>
					</button>

					{selectedTab === 'share-files' && !canShare && (
						<div className="px-3 pb-3">
							<p
								role="status"
								className="border-warning/30 bg-warning/10 text-warning rounded-lg border px-3 py-2 text-xs leading-relaxed"
							>
								{isInsecureHttp
									? 'Direct share is blocked on plain http:// links. Tap Save ZIP / Download below, or open the HTTPS site on your phone.'
									: 'Direct file sharing works on mobile HTTPS. Tap Save ZIP / Download below.'}
							</p>
						</div>
					)}
				</div>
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
					<RadioIndicator selected={selectedTab === 'download'} />
					<div className="min-w-0 flex-1">
						<span className="text-foreground block text-sm font-semibold">
							{doneCount === 1 ? 'Download File' : `Download ZIP (${doneCount})`}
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
	);
});
