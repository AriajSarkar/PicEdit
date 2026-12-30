'use client';

import { memo } from 'react';
import type { EdgeLabelProps } from '../utils/types';

export const EdgeLabel = memo(function EdgeLabel({
	value,
	axis,
	x,
	y,
	align = 'start',
	boxRef,
	textRef,
}: EdgeLabelProps) {
	const transform =
		axis === 'x'
			? 'translateX(-50%)'
			: align === 'end'
				? 'translate(-100%, -50%)'
				: 'translateY(-50%)';

	return (
		<div
			ref={boxRef}
			className="pointer-events-none absolute z-10"
			style={{
				left: x,
				top: y,
				transform,
			}}
		>
			<div
				className="flex items-center rounded-sm border px-1.5 py-0.5 leading-none"
				style={{
					background: 'rgba(0,0,0,0.82)',
					borderColor: 'rgba(255,255,255,0.08)',
				}}
			>
				<span
					ref={textRef}
					className="font-mono text-[10px] leading-none whitespace-nowrap text-white/85"
				>
					{value}
				</span>
			</div>
		</div>
	);
});
