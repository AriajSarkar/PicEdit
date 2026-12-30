import Link from 'next/link';
import { TOOLS } from '../_data/landing';

export function ToolCards() {
	return (
		<section className="relative py-16">
			<div className="mx-auto max-w-6xl px-6">
				<div className="mb-12 text-center">
					<p className="text-accent-text mb-3 text-xs font-semibold tracking-widest uppercase">
						Tools
					</p>
					<h2 className="mb-3 text-2xl font-bold sm:text-3xl">
						Professional Image Tools
					</h2>
					<p className="text-secondary">
						Select a tool to get started — no account needed
					</p>
				</div>
				<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-6">
					{TOOLS.map((tool, index) => {
						const isReady = tool.badge === 'Ready';
						const spanClass =
							index < 2
								? 'lg:col-span-3'
								: isReady
									? 'lg:col-span-2'
									: 'sm:col-span-2 lg:col-span-2';
						const cardClass = `group card relative flex flex-col p-6 ${spanClass} ${
							isReady
								? 'card-hover cursor-pointer'
								: 'border-border/70 cursor-default opacity-85'
						}`;
						const content = (
							<>
								{isReady && (
									<div
										className={`absolute inset-x-0 top-0 h-px bg-linear-to-r ${tool.gradient} opacity-0 transition-opacity group-hover:opacity-100`}
									/>
								)}
								<span
									className={`absolute top-4 right-4 rounded-full px-2.5 py-1 text-[10px] font-semibold tracking-wider uppercase ${
										isReady
											? 'bg-success-soft text-success'
											: 'text-secondary bg-white/5'
									}`}
								>
									{tool.badge}
								</span>
								<div
									className={`h-12 w-12 rounded-xl ${tool.iconBg} text-secondary mb-4 flex items-center justify-center transition-colors ${isReady ? 'group-hover:text-foreground' : ''}`}
								>
									{tool.icon}
								</div>
								<h3 className="mb-2 text-base font-semibold">{tool.name}</h3>
								<p className="text-secondary flex-1 text-sm leading-relaxed">
									{tool.description}
								</p>
								{isReady ? (
									<div className="text-accent-text mt-4 flex items-center text-sm font-medium opacity-100 transition-all sm:translate-y-1 sm:opacity-0 sm:group-hover:translate-y-0 sm:group-hover:opacity-100">
										<span>Get started</span>
										<svg
											className="ml-1 h-4 w-4 transition-transform group-hover:translate-x-1"
											fill="none"
											stroke="currentColor"
											viewBox="0 0 24 24"
											aria-hidden="true"
										>
											<path
												strokeLinecap="round"
												strokeLinejoin="round"
												strokeWidth={2}
												d="M9 5l7 7-7 7"
											/>
										</svg>
									</div>
								) : (
									<p className="text-muted mt-4 text-sm">On the roadmap</p>
								)}
							</>
						);

						return isReady ? (
							<Link key={tool.name} href={tool.href} className={cardClass}>
								{content}
							</Link>
						) : (
							<div key={tool.name} aria-disabled="true" className={cardClass}>
								{content}
							</div>
						);
					})}
				</div>
			</div>
		</section>
	);
}
