'use client';

import { memo, type ReactNode } from 'react';
import { motion } from 'motion/react';

interface ResizerSettingsSidebarProps {
	title: string;
	summary: string;
	isHydrated: boolean;
	isOpen: boolean;
	onToggle: () => void;
	children: ReactNode;
}

export const ResizerSettingsSidebar = memo(function ResizerSettingsSidebar({
	title,
	summary,
	isHydrated,
	isOpen,
	onToggle,
	children,
}: ResizerSettingsSidebarProps) {
	return (
		<motion.div
			initial={{ opacity: 0, y: 8 }}
			animate={{ opacity: 1, y: 0 }}
			className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-stretch"
		>
			<div className="glass-panel p-4 sm:p-5 lg:sticky lg:top-20">
				<button
					type="button"
					aria-label="Toggle resize settings"
					onClick={onToggle}
					aria-expanded={isOpen}
					aria-controls="resize-settings-panel"
					className="flex min-h-11 w-full items-center justify-between gap-2 text-left lg:hidden"
				>
					<div className="min-w-0">
						<span className="text-foreground block text-sm font-medium">{title}</span>
						<span className="text-muted block truncate font-mono text-[11px]">
							{summary}
						</span>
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

				<div className="mb-4 hidden items-center justify-between gap-2 lg:flex">
					<h2 className="text-foreground text-sm font-medium">{title}</h2>
					{isHydrated && <span className="text-muted text-[11px]">Saved locally</span>}
				</div>

				<div
					id="resize-settings-panel"
					className={`${
						isOpen ? 'border-border mt-4 block border-t pt-4' : 'hidden'
					} lg:mt-0 lg:block lg:border-t-0 lg:pt-0`}
				>
					{children}
				</div>
			</div>
		</motion.div>
	);
});
