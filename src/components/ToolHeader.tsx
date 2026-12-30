'use client';

import { memo } from 'react';
import Link from 'next/link';

const GITHUB_SVG = (
	<svg className="h-5 w-5" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
		<path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z" />
	</svg>
);

const LOGO_SVG = (
	<svg
		className="h-4 w-4 text-white"
		fill="none"
		viewBox="0 0 24 24"
		stroke="currentColor"
		strokeWidth={2.5}
		aria-hidden="true"
	>
		<path
			strokeLinecap="round"
			strokeLinejoin="round"
			d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.41a2.25 2.25 0 013.182 0l2.909 2.91"
		/>
	</svg>
);

interface NavItem {
	href: string;
	label: string;
	shortLabel?: string;
}

const ALL_TOOLS: NavItem[] = [
	{ href: '/bg-remover', label: 'BG Remover', shortLabel: 'BG' },
	{ href: '/img-compressor', label: 'Compressor', shortLabel: 'Comp' },
	{ href: '/img-resizer', label: 'Resizer', shortLabel: 'Resize' },
	{ href: '/img-converter', label: 'Converter', shortLabel: 'Conv' },
];

interface ToolHeaderProps {
	/** Label shown next to PicEdit logo — e.g. "Compressor", "Resizer" */
	toolLabel: string;
	/** The current tool's href (omitted from nav links) */
	currentHref: string;
	/** Extra content rendered before the GitHub link (e.g. device/model selectors) */
	children?: React.ReactNode;
}

export const ToolHeader = memo(function ToolHeader({
	toolLabel,
	currentHref,
	children,
}: ToolHeaderProps) {
	const navLinks = ALL_TOOLS.filter((t) => t.href !== currentHref);

	return (
		<header className="glass sticky top-0 z-50 border-b border-white/4 pt-[env(safe-area-inset-top)]">
			<div className="mx-auto flex min-h-14 max-w-7xl flex-wrap items-center justify-between gap-x-1 px-2.5 sm:gap-x-3 sm:px-4 lg:flex-nowrap">
				{/* Logo */}
				<Link
					href="/"
					className="group order-1 flex min-h-11 shrink-0 items-center gap-1.5 sm:gap-2.5"
				>
					<div className="from-accent to-accent-hover shadow-accent/20 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-linear-to-br shadow-lg sm:h-8 sm:w-8">
						{LOGO_SVG}
					</div>
					<div className="flex min-w-0 items-baseline gap-1.5">
						<span className="text-foreground group-hover:text-accent-text text-sm font-semibold whitespace-nowrap transition-colors min-[380px]:text-base sm:text-lg">
							PicEdit
						</span>
						<span className="text-muted hidden text-xs font-medium whitespace-nowrap sm:inline">
							{toolLabel}
						</span>
					</div>
				</Link>

				{/* Optional tool-specific controls (inline on lg+, own clean row below on mobile/tablet) */}
				{children && (
					<div className="order-3 flex w-full items-center justify-between gap-2 overflow-x-auto pb-2 lg:order-2 lg:mr-1 lg:ml-auto lg:w-auto lg:justify-end lg:pb-0">
						{children}
					</div>
				)}

				{/* Right side nav + GitHub */}
				<div className="order-2 flex min-w-0 shrink-0 items-center gap-0.5 sm:gap-1 lg:order-3">
					{/* Desktop nav */}
					<nav className="hidden shrink-0 items-center gap-1 sm:flex">
						{navLinks.map((link) => (
							<Link
								key={link.href}
								href={link.href}
								className="text-muted hover:text-foreground rounded-lg px-3 py-1.5 text-sm whitespace-nowrap transition-all hover:bg-white/5"
							>
								{link.label}
							</Link>
						))}
					</nav>

					{/* Mobile nav (abbreviated) */}
					<nav
						aria-label="Tools navigation"
						className="flex min-w-0 shrink-0 items-center gap-0.5 sm:hidden"
					>
						{navLinks.map((link) => (
							<Link
								key={link.href}
								href={link.href}
								className="text-muted hover:text-foreground flex min-h-11 shrink-0 items-center rounded-lg px-1.5 text-[11px] font-medium whitespace-nowrap transition-all hover:bg-white/5 min-[380px]:px-2 min-[380px]:text-xs"
							>
								{link.shortLabel ?? link.label}
							</Link>
						))}
					</nav>

					<a
						href="https://github.com/AriajSarkar/PicEdit"
						target="_blank"
						rel="noopener noreferrer"
						className="text-muted hover:text-foreground flex h-11 w-11 shrink-0 items-center justify-center rounded-lg transition-all hover:bg-white/5 sm:h-auto sm:w-auto sm:p-2"
						aria-label="GitHub repository"
					>
						{GITHUB_SVG}
					</a>
				</div>
			</div>
		</header>
	);
});
