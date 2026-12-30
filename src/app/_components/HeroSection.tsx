import Link from 'next/link';

export function HeroSection() {
	return (
		<section className="relative pt-20 pb-16 sm:pt-28 sm:pb-24">
			<div className="mx-auto max-w-6xl px-6 text-center">
				<p className="text-accent-text mb-4 text-xs font-medium tracking-[0.14em] uppercase">
					Free &middot; Private &middot; Runs in your browser
				</p>

				<h1 className="mb-5 text-4xl leading-[1.08] font-bold tracking-tight sm:text-5xl md:text-6xl lg:text-7xl">
					Image tools that
					<br />
					<span className="text-gradient">others charge for.</span>
				</h1>

				<p className="text-secondary mx-auto mb-10 max-w-2xl text-lg leading-relaxed sm:text-xl">
					Convert formats, merge images into PDFs, remove backgrounds, compress, and
					resize. Private, fast, and completely free.
				</p>

				<div className="flex flex-col items-center justify-center gap-3 sm:flex-row sm:gap-4">
					<Link
						href="/img-converter"
						className="btn-primary inline-flex min-h-12 w-full items-center justify-center gap-2 px-7 py-3.5 text-base sm:w-auto"
					>
						Convert &amp; Merge PDF
						<svg
							className="h-4 w-4"
							fill="none"
							stroke="currentColor"
							viewBox="0 0 24 24"
							aria-hidden="true"
						>
							<path
								strokeLinecap="round"
								strokeLinejoin="round"
								strokeWidth={2}
								d="M13 7l5 5m0 0l-5 5m5-5H6"
							/>
						</svg>
					</Link>
					<Link
						href="/bg-remover"
						className="btn-secondary inline-flex min-h-12 w-full items-center justify-center gap-2 px-7 py-3.5 text-base sm:w-auto"
					>
						Remove Background
					</Link>
				</div>

				<p className="text-muted mt-4 text-xs sm:text-sm">
					Or jump to{' '}
					<Link
						href="/img-compressor"
						className="text-secondary hover:text-accent-text underline-offset-4 transition-colors hover:underline"
					>
						Image Compressor
					</Link>{' '}
					&middot;{' '}
					<Link
						href="/img-resizer"
						className="text-secondary hover:text-accent-text underline-offset-4 transition-colors hover:underline"
					>
						Image Resizer
					</Link>
				</p>

				{/* 3-Tap flow */}
				<div className="border-border bg-surface mt-12 inline-flex flex-wrap items-center justify-center gap-3 rounded-2xl border px-5 py-4 sm:gap-6 sm:px-8">
					{[
						{
							step: '1',
							label: 'Upload',
							icon: 'M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12',
						},
						{ step: '2', label: 'Process', icon: 'M13 10V3L4 14h7v7l9-11h-7z' },
						{
							step: '3',
							label: 'Share / Save',
							icon: 'M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4',
						},
					].map((s, i) => (
						<div key={s.step} className="flex items-center gap-3 sm:gap-4">
							{i > 0 && (
								<div className="hidden items-center sm:flex">
									<div className="via-border h-px w-8 bg-linear-to-r from-transparent to-transparent" />
								</div>
							)}
							<div className="flex items-center gap-2">
								<div className="bg-accent-soft flex h-8 w-8 items-center justify-center rounded-full">
									<svg
										className="text-accent-text h-4 w-4"
										fill="none"
										stroke="currentColor"
										viewBox="0 0 24 24"
										aria-hidden="true"
									>
										<path
											strokeLinecap="round"
											strokeLinejoin="round"
											strokeWidth={2}
											d={s.icon}
										/>
									</svg>
								</div>
								<div className="text-left">
									<p className="text-muted text-[10px] font-medium tracking-wider uppercase">
										Step {s.step}
									</p>
									<p className="text-sm font-medium">{s.label}</p>
								</div>
							</div>
						</div>
					))}
				</div>
			</div>
		</section>
	);
}
