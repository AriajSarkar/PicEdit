import Link from 'next/link';

import { ComparisonTable } from './_components/ComparisonTable';
import { FeaturesGrid } from './_components/FeaturesGrid';
import { HeroSection } from './_components/HeroSection';
import { ToolCards } from './_components/ToolCards';

export default function Home() {
	return (
		<div className="bg-background text-foreground relative min-h-screen overflow-hidden">
			{/* Background glow — radial-gradient avoids costly 120px blur */}
			<div
				className="pointer-events-none fixed inset-0"
				style={{
					background:
						'radial-gradient(ellipse 80% 50% at 50% 0%, rgba(168,87,62,0.06) 0%, transparent 70%)',
				}}
			/>

			{/* Nav */}
			<header className="glass sticky top-0 z-50 border-b border-white/4 pt-[env(safe-area-inset-top)]">
				<div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-1 px-2.5 sm:h-16 sm:gap-4 sm:px-6">
					<div className="flex shrink-0 items-center gap-1.5 sm:gap-3">
						<div className="from-accent to-accent-hover flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-linear-to-br sm:h-8 sm:w-8">
							<svg
								className="h-4 w-4 text-white"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								strokeWidth={2.5}
								aria-hidden="true"
							>
								<path
									strokeLinecap="round"
									strokeLinejoin="round"
									d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14"
								/>
							</svg>
						</div>
						<span className="text-sm font-bold tracking-tight whitespace-nowrap min-[380px]:text-base sm:text-lg">
							PicEdit
						</span>
					</div>
					<nav className="hidden shrink-0 items-center gap-6 text-sm sm:flex">
						<Link
							href="/bg-remover"
							className="text-secondary hover:text-foreground whitespace-nowrap transition-colors"
						>
							BG Remover
						</Link>
						<Link
							href="/img-compressor"
							className="text-secondary hover:text-foreground whitespace-nowrap transition-colors"
						>
							Compressor
						</Link>
						<Link
							href="/img-resizer"
							className="text-secondary hover:text-foreground whitespace-nowrap transition-colors"
						>
							Resizer
						</Link>
						<Link
							href="/img-converter"
							className="text-secondary hover:text-foreground whitespace-nowrap transition-colors"
						>
							Converter
						</Link>
						<a
							href="https://github.com/AriajSarkar/PicEdit"
							target="_blank"
							rel="noopener noreferrer"
							className="text-secondary hover:text-foreground flex items-center gap-1.5 whitespace-nowrap transition-colors"
						>
							<svg
								className="h-4 w-4"
								fill="currentColor"
								viewBox="0 0 24 24"
								aria-hidden="true"
							>
								<path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z" />
							</svg>
							GitHub
						</a>
					</nav>
					{/* Mobile nav */}
					<nav
						aria-label="Mobile navigation"
						className="flex min-w-0 shrink-0 items-center gap-0.5 sm:hidden"
					>
						<Link
							href="/bg-remover"
							className="text-secondary hover:text-foreground flex min-h-11 shrink-0 items-center rounded-lg px-1.5 text-[11px] font-medium whitespace-nowrap transition-all hover:bg-white/5 min-[380px]:text-xs min-[390px]:px-2"
						>
							BG
						</Link>
						<Link
							href="/img-compressor"
							className="text-secondary hover:text-foreground flex min-h-11 shrink-0 items-center rounded-lg px-1.5 text-[11px] font-medium whitespace-nowrap transition-all hover:bg-white/5 min-[380px]:text-xs min-[390px]:px-2"
						>
							Comp
						</Link>
						<Link
							href="/img-resizer"
							className="text-secondary hover:text-foreground flex min-h-11 shrink-0 items-center rounded-lg px-1.5 text-[11px] font-medium whitespace-nowrap transition-all hover:bg-white/5 min-[380px]:text-xs min-[390px]:px-2"
						>
							Resize
						</Link>
						<Link
							href="/img-converter"
							className="text-secondary hover:text-foreground flex min-h-11 shrink-0 items-center rounded-lg px-1.5 text-[11px] font-medium whitespace-nowrap transition-all hover:bg-white/5 min-[380px]:text-xs min-[390px]:px-2"
						>
							Conv
						</Link>
						<a
							href="https://github.com/AriajSarkar/PicEdit"
							target="_blank"
							rel="noopener noreferrer"
							aria-label="GitHub repository"
							className="text-secondary hover:text-foreground flex h-11 w-11 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-white/5"
						>
							<svg
								className="h-5 w-5"
								fill="currentColor"
								viewBox="0 0 24 24"
								aria-hidden="true"
							>
								<path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z" />
							</svg>
						</a>
					</nav>
				</div>
			</header>

			<HeroSection />
			<ToolCards />
			<FeaturesGrid />
			<ComparisonTable />

			{/* Free Alternatives */}
			<section className="border-border relative border-t py-12">
				<div className="via-accent/20 absolute inset-x-0 top-0 h-px bg-linear-to-r from-transparent to-transparent" />
				<div className="mx-auto max-w-4xl px-6 text-center">
					<p className="text-secondary text-sm leading-relaxed">
						Want another free option?{' '}
						<a
							href="https://bgbye.io/"
							target="_blank"
							rel="noopener noreferrer"
							className="text-accent-text font-medium hover:underline"
						>
							bgbye.io
						</a>{' '}
						is also a great free background remover — because everyone deserves free
						tools.
					</p>
				</div>
			</section>

			{/* Footer */}
			<footer className="border-border relative border-t py-8">
				<div className="via-accent/20 absolute inset-x-0 top-0 h-px bg-linear-to-r from-transparent to-transparent" />
				<div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-6 sm:flex-row">
					<div className="flex items-center gap-3">
						<div className="from-accent to-accent-hover flex h-6 w-6 items-center justify-center rounded-md bg-linear-to-br">
							<svg
								className="h-3 w-3 text-white"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								strokeWidth={2.5}
							>
								<path
									strokeLinecap="round"
									strokeLinejoin="round"
									d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14"
								/>
							</svg>
						</div>
						<span className="text-secondary text-sm">
							Built by{' '}
							<a
								href="https://github.com/AriajSarkar"
								target="_blank"
								rel="noopener noreferrer"
								className="text-foreground hover:text-accent-text transition-colors"
							>
								AriajSarkar
							</a>
						</span>
					</div>
					<div className="text-muted flex items-center gap-5 text-sm">
						<a
							href="https://github.com/AriajSarkar/PicEdit"
							target="_blank"
							rel="noopener noreferrer"
							className="hover:text-foreground flex items-center gap-1.5 transition-colors"
						>
							<svg className="h-4 w-4" fill="currentColor" viewBox="0 0 24 24">
								<path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z" />
							</svg>
							Star on GitHub
						</a>
						<span className="bg-border h-4 w-px" />
						<span>Open Source</span>
					</div>
				</div>
			</footer>
		</div>
	);
}
