'use client';

import { memo } from 'react';

export interface StepGuideItem {
	step: string;
	label: string;
	icon: string;
}

export interface StepGuideProps {
	steps: readonly StepGuideItem[];
	className?: string;
}

export const StepGuide = memo(function StepGuide({ steps, className }: StepGuideProps) {
	if (steps.length === 0) return null;

	return (
		<div
			className={`flex flex-wrap items-center justify-center gap-2 sm:gap-4 ${className ?? ''}`}
		>
			{steps.map((s, i) => (
				<div key={s.step} className="flex items-center gap-2 sm:gap-4">
					{i > 0 && (
						<div className="via-border hidden h-px w-6 bg-linear-to-r from-transparent to-transparent sm:block" />
					)}
					<div className="flex items-center gap-2">
						<div className="bg-accent-soft flex h-8 w-8 shrink-0 items-center justify-center rounded-full">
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
						<span className="text-secondary text-xs font-medium sm:text-sm">
							<span className="text-muted mr-1 font-mono text-[11px]">{s.step}.</span>
							{s.label}
						</span>
					</div>
				</div>
			))}
		</div>
	);
});
