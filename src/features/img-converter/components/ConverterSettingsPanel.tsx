'use client';

import { memo, type ReactNode } from 'react';

interface ConverterSettingsPanelProps {
	title: string;
	mobileTitle: string;
	summary: string;
	isHydrated: boolean;
	isOpen: boolean;
	onToggle: () => void;
	children: ReactNode;
}

function SavedLocallyNote() {
	return (
		<span className="text-muted inline-flex shrink-0 items-center gap-1 text-[11px]">
			<svg
				className="h-3 w-3 shrink-0"
				fill="none"
				viewBox="0 0 24 24"
				stroke="currentColor"
				strokeWidth={2}
				aria-hidden="true"
			>
				<path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
			</svg>
			Saved locally
		</span>
	);
}

export const ConverterSettingsPanel = memo(function ConverterSettingsPanel({
	title,
	mobileTitle,
	summary,
	isHydrated,
	isOpen,
	onToggle,
	children,
}: ConverterSettingsPanelProps) {
	return (
		<div className="order-first lg:order-last">
			<div className="glass-panel overflow-hidden lg:sticky lg:top-20">
				<button
					type="button"
					aria-label={`Toggle ${title.toLowerCase()}`}
					aria-expanded={isOpen}
					onClick={onToggle}
					className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-3 text-left lg:hidden"
				>
					<div className="min-w-0 flex-1">
						<div className="flex flex-wrap items-center gap-2">
							<span className="text-foreground text-sm font-medium">
								{mobileTitle}
							</span>
							{isHydrated && <SavedLocallyNote />}
						</div>
						<p className="text-muted mt-0.5 truncate font-mono text-xs">{summary}</p>
					</div>
					<svg
						className={`text-muted h-4 w-4 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`}
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
						strokeWidth={2}
						aria-hidden="true"
					>
						<path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
					</svg>
				</button>

				<div className="hidden items-center justify-between gap-2 px-5 pt-5 pb-4 lg:flex">
					<h2 className="text-foreground text-sm font-medium">{title}</h2>
					{isHydrated && <SavedLocallyNote />}
				</div>

				<div
					className={`${isOpen ? 'border-border/60 block border-t' : 'hidden'} px-4 py-4 lg:block lg:border-t-0 lg:px-5 lg:pt-0 lg:pb-5`}
				>
					{children}
				</div>
			</div>
		</div>
	);
});
