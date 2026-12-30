'use client';

import { memo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import type { InteractionMode } from '../utils/types';

// ═══════════════════════════════════════════════════════════════════════════
// Props
// ═══════════════════════════════════════════════════════════════════════════

interface FloatingHUDProps {
	isDragging: boolean;
	interactionMode: InteractionMode;
	liveW: number;
	liveH: number;
	pctW: string;
	pctH: string;
	isUpscale: boolean;
	dimsRef?: React.RefObject<HTMLSpanElement | null> | undefined;
	pctRef?: React.RefObject<HTMLSpanElement | null> | undefined;
}

export const FloatingHUD = memo(function FloatingHUD({
	isDragging,
	interactionMode,
	liveW,
	liveH,
	pctW,
	pctH,
	isUpscale,
	dimsRef,
	pctRef,
}: FloatingHUDProps) {
	return (
		<AnimatePresence>
			{isDragging && (
				<motion.div
					initial={{ opacity: 0, y: 6 }}
					animate={{ opacity: 1, y: 0 }}
					exit={{ opacity: 0, y: 4 }}
					transition={{ duration: 0.15 }}
					className="pointer-events-none absolute bottom-3 left-1/2 z-30 -translate-x-1/2"
				>
					<div className="flex items-center gap-2.5 rounded-xl border border-white/8 bg-black/85 px-3.5 py-1.5">
						{interactionMode === 'resize' && (
							<>
								<span
									ref={dimsRef}
									className="text-accent-text font-mono text-[11px] font-semibold tracking-wide"
								>
									{liveW} &times; {liveH}
								</span>
								<div className="h-3 w-px bg-white/10" />
								<span
									ref={pctRef}
									className={`font-mono text-[10px] ${isUpscale ? 'text-warning' : 'text-success'}`}
								>
									{pctW}&times;{pctH}%
								</span>
							</>
						)}
						{interactionMode === 'move-frame' && (
							<span className="font-mono text-[11px] text-white/70">
								Moving frame
							</span>
						)}
						{interactionMode === 'pan-image' && (
							<span className="font-mono text-[11px] text-white/70">
								Panning image
							</span>
						)}
					</div>
				</motion.div>
			)}
		</AnimatePresence>
	);
});
