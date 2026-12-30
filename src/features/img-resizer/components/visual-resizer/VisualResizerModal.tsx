'use client';

import { memo, useCallback, useEffect, useId } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { VisualResizer } from './index';
import type { VisualResizerProps } from './utils/types';

interface VisualResizerModalProps extends VisualResizerProps {
	open: boolean;
	onClose: () => void;
}

/**
 * Full-screen overlay modal that wraps the VisualResizer for an
 * expanded editing experience. Animated with Motion.
 */
export const VisualResizerModal = memo(function VisualResizerModal({
	open,
	onClose,
	...resizerProps
}: VisualResizerModalProps) {
	const titleId = useId();

	// Close on Escape
	const handleKey = useCallback(
		(e: KeyboardEvent) => {
			if (e.key === 'Escape') onClose();
		},
		[onClose],
	);

	useEffect(() => {
		if (!open) return;
		window.addEventListener('keydown', handleKey);
		// Lock body scroll
		const prev = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		return () => {
			window.removeEventListener('keydown', handleKey);
			document.body.style.overflow = prev;
		};
	}, [open, handleKey]);

	return (
		<AnimatePresence>
			{open && (
				<motion.div
					initial={{ opacity: 0 }}
					animate={{ opacity: 1 }}
					exit={{ opacity: 0 }}
					transition={{ duration: 0.2 }}
					className="fixed inset-0 z-60 flex flex-col items-center justify-center p-2 pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:p-4 sm:pt-[max(1rem,env(safe-area-inset-top))] sm:pb-[max(1rem,env(safe-area-inset-bottom))]"
					role="dialog"
					aria-modal="true"
					aria-labelledby={titleId}
				>
					{/* Backdrop */}
					<motion.div
						className="absolute inset-0 bg-black/80"
						onClick={onClose}
						initial={{ opacity: 0 }}
						animate={{ opacity: 1 }}
						exit={{ opacity: 0 }}
						aria-hidden="true"
					/>

					{/* Viewport-locked editor modal card */}
					<motion.div
						initial={{ opacity: 0, scale: 0.96, y: 12 }}
						animate={{ opacity: 1, scale: 1, y: 0 }}
						exit={{ opacity: 0, scale: 0.97, y: 8 }}
						transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
						className="border-border bg-background relative z-10 flex h-full max-h-[calc(100dvh-1rem)] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border shadow-2xl sm:max-h-[calc(100dvh-2rem)]"
					>
						<h2 id={titleId} className="sr-only">
							Visual Resizer
						</h2>
						<VisualResizer {...resizerProps} onClose={onClose} fillHeight />
					</motion.div>
				</motion.div>
			)}
		</AnimatePresence>
	);
});
