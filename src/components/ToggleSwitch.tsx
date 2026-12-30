'use client';

import { memo } from 'react';

interface ToggleSwitchProps {
	checked: boolean;
	onChange: (checked: boolean) => void;
	label: string;
	description?: string;
	disabled?: boolean | undefined;
	className?: string;
}

/**
 * Accessible toggle switch with smooth transition.
 * Replaces repeated 44-line toggle markup across Controls components.
 *
 * Design: pill track with sliding knob, accent-colored when active.
 * WCAG: role="switch" + aria-checked + keyboard Enter/Space.
 */
export const ToggleSwitch = memo(function ToggleSwitch({
	checked,
	onChange,
	label,
	description,
	disabled,
	className,
}: ToggleSwitchProps) {
	return (
		<div className={`flex items-center justify-between ${className ?? ''}`}>
			<div className="select-none">
				<p className="text-foreground text-sm font-medium">{label}</p>
				{description && <p className="text-muted text-xs">{description}</p>}
			</div>
			<button
				type="button"
				role="switch"
				aria-checked={checked}
				aria-label={label}
				onClick={() => onChange(!checked)}
				disabled={disabled}
				className={`focus-visible:ring-accent-text/60 focus-visible:ring-offset-background relative h-6 w-11 rounded-full transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 ${checked ? 'bg-accent shadow-[0_0_8px_rgba(168,87,62,0.3)]' : 'bg-white/10 hover:bg-white/15'} `}
			>
				<span
					className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-200 ease-out ${checked ? 'translate-x-5' : 'translate-x-0'} `}
				/>
			</button>
		</div>
	);
});
