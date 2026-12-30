import Link from 'next/link';
import { TOOLS } from '../_data/landing';

export function ToolCards() {
	return (
		<section className="relative py-16">
			<div className="mx-auto max-w-6xl px-6">
				<div className="mb-12 text-center">
					<p className="text-accent mb-3 text-xs font-semibold tracking-widest uppercase">
						Tools
					</p>
					<h2 className="mb-3 text-2xl font-bold sm:text-3xl">
						Professional Image Tools
					</h2>
					<p className="text-secondary">
						Select a tool to get started — no account needed
					</p>
				</div>
				<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
					{TOOLS.map((tool) => {
						const isReady = tool.badge === 'Ready';
						const Component = isReady ? Link : 'div';
						return (
							<Component
								key={tool.name}
								href={tool.href}
								className={`group card card-hover relative flex flex-col p-6 ${isReady ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'}`}
							>
								{isReady && (
									<div
										className={`absolute inset-x-0 top-0 h-px bg-linear-to-r ${tool.gradient} opacity-0 transition-opacity group-hover:opacity-100`}
									/>
								)}
								<span
									className={`absolute top-4 right-4 rounded-full px-2.5 py-1 text-[10px] font-semibold tracking-wider uppercase ${isReady ? 'bg-success-soft text-success' : 'text-muted bg-white/5'}`}
								>
									{tool.badge}
								</span>
								<div
									className={`h-12 w-12 rounded-xl ${tool.iconBg} text-secondary group-hover:text-foreground mb-4 flex items-center justify-center transition-colors`}
								>
									{tool.icon}
								</div>
								<h3 className="mb-2 text-base font-semibold">{tool.name}</h3>
								<p className="text-secondary flex-1 text-sm leading-relaxed">
									{tool.description}
								</p>
								{isReady && (
									<div className="text-accent mt-4 flex translate-y-1 items-center text-sm font-medium opacity-0 transition-all group-hover:translate-y-0 group-hover:opacity-100">
										<span>Get started</span>
										<svg
											className="ml-1 h-4 w-4 transition-transform group-hover:translate-x-1"
											fill="none"
											stroke="currentColor"
											viewBox="0 0 24 24"
										>
											<path
												strokeLinecap="round"
												strokeLinejoin="round"
												strokeWidth={2}
												d="M9 5l7 7-7 7"
											/>
										</svg>
									</div>
								)}
							</Component>
						);
					})}
				</div>
			</div>
		</section>
	);
}
