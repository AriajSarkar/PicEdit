'use client';

import { memo } from 'react';
import { motion } from 'motion/react';
import { useCanShareFiles } from '@/lib/shareUtils';

interface ShareButtonProps {
	onClick: () => void;
	label?: string;
	disabled?: boolean;
	variant?: 'primary' | 'secondary';
	fullWidth?: boolean;
	icon?: React.ReactNode;
	size?: 'sm' | 'md';
	hideWhenUnsupported?: boolean;
}

const defaultIcon = (
	<svg
		className="w-4 h-4 shrink-0"
		fill="none"
		stroke="currentColor"
		viewBox="0 0 24 24"
		strokeWidth={2}
	>
		<path
			strokeLinecap="round"
			strokeLinejoin="round"
			d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z"
		/>
	</svg>
);

export const ShareButton = memo(function ShareButton({
	onClick,
	label = 'Share',
	disabled = false,
	variant = 'secondary',
	fullWidth = false,
	icon,
	size = 'md',
	hideWhenUnsupported = false,
}: ShareButtonProps) {
	const canShare = useCanShareFiles();

	if (hideWhenUnsupported && !canShare) {
		return null;
	}

	const sizeClasses =
		size === 'sm'
			? 'min-h-11 sm:min-h-9 px-3.5 py-2 sm:py-1.5 text-xs sm:text-sm'
			: 'min-h-11 px-5 py-2.5 text-sm';

	return (
		<motion.button
			type="button"
			onClick={onClick}
			disabled={disabled}
			aria-label={label}
			title={!canShare ? 'Opens system share sheet on Android/iOS over HTTPS' : undefined}
			className={`
				flex items-center justify-center gap-2 rounded-lg font-medium
				transition-all disabled:opacity-50 disabled:cursor-not-allowed
				${sizeClasses}
				${fullWidth ? 'w-full' : ''}
				${!canShare ? 'opacity-85' : ''}
				${variant === 'primary' ? 'btn-primary' : 'btn-secondary'}
			`}
			whileHover={{ scale: disabled ? 1 : 1.02 }}
			whileTap={{ scale: disabled ? 1 : 0.98 }}
		>
			{icon || defaultIcon}
			{label}
		</motion.button>
	);
});
