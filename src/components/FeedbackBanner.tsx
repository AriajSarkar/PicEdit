'use client';

import { memo } from 'react';
import { AnimatePresence, motion } from 'motion/react';

export interface FeedbackMessage {
	type: 'success' | 'error' | 'info';
	text: string;
}

export interface FeedbackBannerProps {
	feedback: FeedbackMessage | null;
	onDismiss: () => void;
	className?: string;
}

const TONE_CLASSES: Record<FeedbackMessage['type'], string> = {
	success: 'border-success/30 bg-success-soft text-success',
	error: 'border-error/30 bg-error-soft text-error',
	info: 'border-info/30 bg-info-soft text-info',
};

const ICON_PATHS: Record<FeedbackMessage['type'], string> = {
	success: 'M5 13l4 4L19 7',
	error: 'M12 9v4m0 4h.01M10.29 3.86l-7.5 13A1 1 0 003.66 18h16.68a1 1 0 00.87-1.5l-7.5-13a1 1 0 00-1.74 0z',
	info: 'M13 16h-1v-4h-1m1-4h.01M12 2a10 10 0 100 20 10 10 0 000-20z',
};

export const FeedbackBanner = memo(function FeedbackBanner({
	feedback,
	onDismiss,
	className,
}: FeedbackBannerProps) {
	return (
		<AnimatePresence>
			{feedback && (
				<motion.div
					key={feedback.type + feedback.text}
					role={feedback.type === 'error' ? 'alert' : 'status'}
					aria-live={feedback.type === 'error' ? 'assertive' : 'polite'}
					initial={{ opacity: 0, y: -8 }}
					animate={{ opacity: 1, y: 0 }}
					exit={{ opacity: 0, y: -8 }}
					transition={{ duration: 0.18 }}
					className={`flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm ${TONE_CLASSES[feedback.type]} ${className ?? ''}`}
				>
					<svg
						className="h-4 w-4 shrink-0"
						fill="none"
						stroke="currentColor"
						viewBox="0 0 24 24"
						strokeWidth={2}
						aria-hidden="true"
					>
						<path
							strokeLinecap="round"
							strokeLinejoin="round"
							d={ICON_PATHS[feedback.type]}
						/>
					</svg>
					<p className="min-w-0 flex-1 leading-snug">{feedback.text}</p>
					<button
						type="button"
						onClick={onDismiss}
						aria-label="Dismiss notification"
						className="inline-flex min-h-9 min-w-9 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-white/10"
					>
						<svg
							className="h-4 w-4"
							fill="none"
							stroke="currentColor"
							viewBox="0 0 24 24"
							strokeWidth={2}
							aria-hidden="true"
						>
							<path
								strokeLinecap="round"
								strokeLinejoin="round"
								d="M6 18L18 6M6 6l12 12"
							/>
						</svg>
					</button>
				</motion.div>
			)}
		</AnimatePresence>
	);
});
