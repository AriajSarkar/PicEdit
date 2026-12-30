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
					transition={{ duration: 0.25 }}
					className="fixed inset-0 z-60 flex justify-center overflow-y-auto px-3 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-5"
					style={{ backdropFilter: 'blur(12px)' }}
					role="dialog"
					aria-modal="true"
					aria-labelledby={titleId}
				>
					{/* Backdrop */}
					<motion.div
						className="fixed inset-0 bg-black/70"
						onClick={onClose}
						initial={{ opacity: 0 }}
						animate={{ opacity: 1 }}
						exit={{ opacity: 0 }}
						aria-hidden="true"
					/>

					{/* Modal container */}
					<motion.div
						initial={{ opacity: 0, scale: 0.92, y: 24 }}
						animate={{ opacity: 1, scale: 1, y: 0 }}
						exit={{ opacity: 0, scale: 0.95, y: 16 }}
						transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
						className="relative z-10 my-auto flex max-h-[92dvh] w-full max-w-5xl flex-col"
					>
						<h2 id={titleId} className="sr-only">
							Visual Resizer
						</h2>
						{/* Close button */}
						<div className="mb-2 flex shrink-0 justify-end">
							<button
								type="button"
								aria-label="Close visual resizer"
								onClick={onClose}
								className="group bg-elevated/80 border-border text-muted hover:text-foreground hover:border-accent/30 flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 backdrop-blur-md transition-all sm:min-h-0 sm:min-w-0 sm:py-1.5"
								title="Close (Esc)"
							>
								<svg
									className="h-4 w-4 sm:h-3.5 sm:w-3.5"
									fill="none"
									viewBox="0 0 24 24"
									stroke="currentColor"
									strokeWidth={2}
								>
									<path
										strokeLinecap="round"
										strokeLinejoin="round"
										d="M6 18L18 6M6 6l12 12"
									/>
								</svg>
								<span className="hidden font-mono text-[10px] sm:inline">ESC</span>
							</button>
						</div>

						{/* Resizer fills available space */}
						<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-2xl">
							<VisualResizer {...resizerProps} />
						</div>
					</motion.div>
				</motion.div>
			)}
		</AnimatePresence>
	);
});
