'use client';

import { memo, useMemo } from 'react';
import {
	SCAN_PRESETS,
	formatAspectLabel,
	getQualityHints,
	type ScanPage,
	type ScanPresetId,
} from '@/features/img-converter/lib/scannerTypes';
import { ScanPageTray } from './ScanPageTray';

interface ScanEnhanceStepProps {
	page: ScanPage;
	pages: readonly ScanPage[];
	isBusy: boolean;
	isEnhancing?: boolean;
	onPresetChange: (preset: ScanPresetId, strength: number, debounceMs?: number) => void;
	onApplyToAll: () => void;
	onEditCorners: () => void;
	onSelectPage: (id: string) => void;
	onRemovePage: (id: string) => void;
	onScanNext: () => void;
	onFinish: (openPdfAfter: boolean) => void;
}

export const ScanEnhanceStep = memo(function ScanEnhanceStep({
	page,
	pages,
	isBusy,
	isEnhancing = false,
	onPresetChange,
	onApplyToAll,
	onEditCorners,
	onSelectPage,
	onRemovePage,
	onScanNext,
	onFinish,
}: ScanEnhanceStepProps) {
	const activePreset = useMemo(
		() => SCAN_PRESETS.find((p) => p.id === page.preset) ?? SCAN_PRESETS[0]!,
		[page.preset],
	);
	const hints = useMemo(() => getQualityHints(page.quality), [page.quality]);
	const aspectLabel = useMemo(
		() => formatAspectLabel(page.estimatedWidth, page.estimatedHeight),
		[page.estimatedWidth, page.estimatedHeight],
	);
	const pageCount = pages.length;

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			{/* Rectified preview stage */}
			<div className="bg-background relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-3 sm:p-5">
				{/* eslint-disable-next-line @next/next/no-img-element */}
				<img
					src={page.previewUrl}
					alt="Enhanced document preview"
					className="max-h-full max-w-full rounded-lg border border-white/10 object-contain shadow-2xl"
				/>

				<div className="pointer-events-none absolute top-3 left-3 flex flex-wrap items-center gap-1.5">
					<span className="bg-background/90 text-foreground rounded-full border border-white/10 px-2.5 py-1 font-mono text-[11px]">
						{aspectLabel} · {page.estimatedWidth}×{page.estimatedHeight}
					</span>
					{isEnhancing && (
						<span
							role="status"
							aria-live="polite"
							className="bg-background/90 text-accent-text inline-flex items-center gap-1.5 rounded-full border border-white/10 px-2.5 py-1 text-[11px] font-medium"
						>
							<span className="border-accent-text h-3 w-3 animate-spin rounded-full border-2 border-t-transparent" />
							Updating…
						</span>
					)}
				</div>

				<button
					type="button"
					onClick={onEditCorners}
					disabled={isBusy}
					className="bg-background/90 text-foreground hover:bg-surface-hover absolute top-3 right-3 inline-flex min-h-11 items-center gap-1.5 rounded-full border border-white/15 px-3.5 text-xs font-medium transition-transform active:scale-95 disabled:opacity-50"
				>
					<svg
						className="h-3.5 w-3.5"
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
						strokeWidth={2}
						aria-hidden="true"
					>
						<path
							strokeLinecap="round"
							strokeLinejoin="round"
							d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L6.832 19.82a4.5 4.5 0 01-1.897 1.13l-2.685.8.8-2.685a4.5 4.5 0 011.13-1.897L16.863 4.487z"
						/>
					</svg>
					Corners
				</button>
			</div>

			{/* Filter & tray panel */}
			<div className="border-border bg-elevated shrink-0 space-y-3 border-t px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
				{hints.length > 0 && (
					<div className="flex flex-wrap gap-1.5" role="status" aria-live="polite">
						{hints.map((hint) => (
							<span
								key={hint.label}
								className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
									hint.tone === 'warn'
										? 'border-warning/35 bg-warning/12 text-warning'
										: 'border-info/30 bg-info-soft text-info'
								}`}
							>
								{hint.label}
							</span>
						))}
					</div>
				)}

				{/* Preset chips */}
				<div className="flex items-center gap-2 overflow-x-auto pb-0.5">
					{SCAN_PRESETS.map((preset) => {
						const selected = preset.id === page.preset;
						return (
							<button
								key={preset.id}
								type="button"
								disabled={isBusy}
								aria-pressed={selected}
								onClick={() => onPresetChange(preset.id, page.strength, 0)}
								className={`min-h-11 shrink-0 rounded-xl border px-3.5 text-xs font-medium transition-transform active:scale-95 disabled:opacity-50 ${
									selected
										? 'border-accent bg-accent text-white shadow-sm'
										: 'border-border bg-surface text-secondary hover:text-foreground hover:border-border-light'
								}`}
							>
								{preset.label}
							</button>
						);
					})}
				</div>

				{/* Strength slider + Apply to all */}
				<div className="flex flex-wrap items-center justify-between gap-3">
					{activePreset.hasStrength ? (
						<label className="flex min-w-44 flex-1 items-center gap-3">
							<span className="text-secondary shrink-0 text-xs font-medium">
								Strength
							</span>
							<input
								type="range"
								min={0}
								max={100}
								step={5}
								value={Math.round(page.strength * 100)}
								onChange={(e) =>
									onPresetChange(page.preset, Number(e.target.value) / 100, 120)
								}
								disabled={isBusy}
								className="accent-accent h-2 w-full cursor-pointer"
							/>
							<span className="text-foreground w-9 shrink-0 text-right font-mono text-xs">
								{Math.round(page.strength * 100)}%
							</span>
						</label>
					) : (
						<p className="text-muted text-xs">{activePreset.description}</p>
					)}

					{pageCount > 1 && (
						<button
							type="button"
							onClick={onApplyToAll}
							disabled={isBusy}
							className="text-accent-text hover:text-foreground min-h-10 shrink-0 text-xs font-medium underline underline-offset-4 transition-colors disabled:opacity-50"
						>
							Apply to all {pageCount} pages
						</button>
					)}
				</div>

				{/* Multi-page tray */}
				<ScanPageTray
					pages={pages}
					activePageId={page.id}
					onSelect={onSelectPage}
					onRemove={onRemovePage}
					onAddPage={onScanNext}
				/>

				{/* Footer actions */}
				<div className="flex flex-wrap items-center gap-2 pt-1">
					<button
						type="button"
						onClick={onScanNext}
						disabled={isBusy}
						className="btn-secondary min-h-11 px-3.5 text-xs font-medium disabled:opacity-50 sm:text-sm"
					>
						Scan Next
					</button>
					<button
						type="button"
						onClick={() => onFinish(false)}
						disabled={isBusy || pageCount === 0}
						className="btn-secondary min-h-11 px-3.5 text-xs font-medium disabled:opacity-50 sm:text-sm"
					>
						Add {pageCount} {pageCount === 1 ? 'Page' : 'Pages'}
					</button>
					<button
						type="button"
						onClick={() => onFinish(true)}
						disabled={isBusy || pageCount === 0}
						className="btn-primary min-h-11 flex-1 px-4 text-xs font-semibold disabled:opacity-50 sm:text-sm"
					>
						Add &amp; Create PDF ({pageCount})
					</button>
				</div>
			</div>
		</div>
	);
});
