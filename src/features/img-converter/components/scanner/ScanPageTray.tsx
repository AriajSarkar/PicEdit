'use client';

import { memo } from 'react';
import type { ScanPage } from '@/features/img-converter/lib/scannerTypes';

interface ScanPageTrayProps {
	pages: readonly ScanPage[];
	activePageId: string | null;
	onSelect: (id: string) => void;
	onRemove: (id: string) => void;
	onAddPage: () => void;
}

export const ScanPageTray = memo(function ScanPageTray({
	pages,
	activePageId,
	onSelect,
	onRemove,
	onAddPage,
}: ScanPageTrayProps) {
	return (
		<div
			className="flex items-center gap-2 overflow-x-auto pb-1"
			aria-label="Scanned pages tray"
		>
			{pages.map((page, idx) => {
				const isActive = page.id === activePageId;
				return (
					<div
						key={page.id}
						className={`bg-surface relative shrink-0 overflow-hidden rounded-xl border transition-colors ${
							isActive
								? 'border-accent ring-accent/30 ring-2'
								: 'border-border hover:border-border-light'
						}`}
					>
						<button
							type="button"
							onClick={() => onSelect(page.id)}
							aria-label={`Select scanned page ${idx + 1}`}
							aria-pressed={isActive}
							className="block h-16 w-14 overflow-hidden focus:outline-none sm:h-20 sm:w-16"
						>
							{/* eslint-disable-next-line @next/next/no-img-element */}
							<img
								src={page.thumbUrl}
								alt={`Page ${idx + 1}`}
								className="h-full w-full object-cover"
							/>
						</button>
						<span className="bg-background/85 text-foreground pointer-events-none absolute bottom-1 left-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-medium">
							{idx + 1}
						</span>
						<button
							type="button"
							onClick={() => onRemove(page.id)}
							aria-label={`Delete page ${idx + 1}`}
							className="bg-background/90 text-foreground hover:bg-error absolute top-0.5 right-0.5 flex h-7 w-7 items-center justify-center rounded-full text-xs leading-none transition-colors after:absolute after:-inset-2 after:content-['']"
						>
							×
						</button>
					</div>
				);
			})}

			<button
				type="button"
				onClick={onAddPage}
				aria-label="Scan another page"
				className="border-border hover:border-accent/60 hover:bg-accent-soft/40 text-secondary hover:text-accent-text flex h-16 w-14 shrink-0 flex-col items-center justify-center gap-1 rounded-xl border border-dashed text-[11px] font-medium transition-colors sm:h-20 sm:w-16"
			>
				<svg
					className="h-5 w-5"
					fill="none"
					viewBox="0 0 24 24"
					stroke="currentColor"
					strokeWidth={2}
					aria-hidden="true"
				>
					<path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
				</svg>
				<span>Add</span>
			</button>
		</div>
	);
});
