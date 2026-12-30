'use client';

import { motion } from 'motion/react';
import { MODE_HIERARCHY, MODE_INFO, type RemovalMode } from '@/features/bg-remover/types';

interface BgRetryButtonProps {
	currentModel: RemovalMode;
	onRetry: (model: RemovalMode) => void;
	disabled?: boolean;
}

export function BgRetryButton({ currentModel, onRetry, disabled }: BgRetryButtonProps) {
	const currentIndex = MODE_HIERARCHY.indexOf(currentModel);
	const canRetry = currentIndex < MODE_HIERARCHY.length - 1;
	const nextModel = canRetry ? MODE_HIERARCHY[currentIndex + 1] : null;

	if (!canRetry || !nextModel) {
		return (
			<div className="flex items-center gap-2 rounded-lg border border-green-500/30 bg-green-500/10 px-4 py-2 text-sm text-green-400">
				<svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path
						strokeLinecap="round"
						strokeLinejoin="round"
						strokeWidth={2}
						d="M5 13l4 4L19 7"
					/>
				</svg>
				Using highest precision model
			</div>
		);
	}

	const nextMeta = MODE_INFO[nextModel];

	return (
		<motion.button
			type="button"
			onClick={() => onRetry(nextModel)}
			disabled={disabled}
			className="flex items-center gap-2 rounded-lg border border-amber-500/50 bg-amber-500/10 px-4 py-3 text-sm text-amber-300 transition-colors hover:bg-amber-500/20 disabled:opacity-50"
			whileHover={{ scale: disabled ? 1 : 1.02 }}
			whileTap={{ scale: disabled ? 1 : 0.98 }}
		>
			<svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path
					strokeLinecap="round"
					strokeLinejoin="round"
					strokeWidth={2}
					d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
				/>
			</svg>
			<span>
				<strong>Retry with {nextMeta.name}</strong>
				<span className="ml-1 text-amber-300/80">
					({nextMeta.size} · {nextMeta.precision})
				</span>
			</span>
		</motion.button>
	);
}
