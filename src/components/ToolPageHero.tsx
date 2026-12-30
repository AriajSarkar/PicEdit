'use client';

import { memo } from 'react';

export interface ToolPageHeroProps {
	title: string;
	subtitle: string;
	metaLine?: string;
	className?: string;
}

export const ToolPageHero = memo(function ToolPageHero({
	title,
	subtitle,
	metaLine,
	className,
}: ToolPageHeroProps) {
	return (
		<div className={`mb-5 px-1 text-center sm:mb-7 ${className ?? ''}`}>
			<h1 className="mb-2 text-2xl leading-tight font-bold tracking-tight min-[380px]:text-3xl sm:text-4xl">
				<span className="text-gradient">{title}</span>
			</h1>
			<p className="text-secondary mx-auto max-w-lg text-xs leading-relaxed sm:text-sm">
				{subtitle}
			</p>
			{metaLine && <p className="text-muted mt-1.5 text-[11px]">{metaLine}</p>}
		</div>
	);
});
