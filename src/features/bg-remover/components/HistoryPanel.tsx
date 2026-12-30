'use client';

import { motion } from 'motion/react';
import { type HistoryItem } from '@/features/bg-remover/types';

interface HistoryPanelProps {
	history: HistoryItem[];
	onSelect: (item: HistoryItem) => void;
	onRemove: (id: string) => void;
	onClear: () => void;
}

export function HistoryPanel({ history, onSelect, onRemove, onClear }: HistoryPanelProps) {
	if (history.length === 0) return null;

	return (
		<div className="mt-6">
			<div className="mb-3 flex items-center justify-between">
				<h3 className="text-muted text-xs font-medium">Recent</h3>
				<button
					type="button"
					onClick={onClear}
					className="text-muted hover:text-foreground flex min-h-11 items-center px-2 py-1.5 text-xs transition-colors sm:min-h-0"
				>
					Clear all
				</button>
			</div>

			<div className="grid grid-cols-4 gap-2 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 xl:grid-cols-12">
				{history.map((item) => (
					<motion.div
						key={item.id}
						className="group relative"
						initial={{ opacity: 0, scale: 0.9 }}
						animate={{ opacity: 1, scale: 1 }}
						transition={{ duration: 0.2 }}
					>
						<button
							onClick={() => onSelect(item)}
							className="block aspect-square w-full overflow-hidden rounded-lg bg-white/5 ring-1 ring-white/5 transition-all hover:ring-indigo-500/50"
						>
							<div className="checkerboard h-full w-full">
								<img
									src={item.processedImage}
									alt="History item"
									className="h-full w-full object-cover"
								/>
							</div>
						</button>

						{/* Remove button */}
						<button
							onClick={(e) => {
								e.stopPropagation();
								onRemove(item.id);
							}}
							className="absolute -top-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full bg-red-500 text-xs text-white opacity-100 transition-opacity group-hover:opacity-100 sm:h-5 sm:w-5 sm:opacity-0"
						>
							×
						</button>
					</motion.div>
				))}
			</div>
		</div>
	);
}
