'use client';

import { memo, useRef, useEffect } from 'react';
import { THUMB_SIZE } from '../utils/types';
import type { ImageStripProps } from '../utils/types';

export const ImageStrip = memo(function ImageStrip({
	items,
	selectedIndex,
	onSelect,
	disabled,
}: ImageStripProps) {
	const scrollRef = useRef<HTMLDivElement>(null);
	const hasItems = items.length > 0;
	const maxIndex = items.length - 1;

	useEffect(() => {
		const el = scrollRef.current;
		if (!el) return;
		if (selectedIndex < 0 || selectedIndex >= el.children.length) return;
		const child = el.children[selectedIndex] as HTMLElement | undefined;
		child?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
	}, [selectedIndex]);

	return (
		<div className="border-border bg-elevated/40 shrink-0 border-t">
			<div className="flex items-center gap-2 px-3 py-2">
				<button
					type="button"
					onClick={() => onSelect(Math.max(0, selectedIndex - 1))}
					disabled={!hasItems || selectedIndex === 0 || disabled}
					className="text-muted hover:text-foreground flex h-10 w-10 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-white/5 disabled:opacity-30 sm:h-7 sm:w-7"
					aria-label="Previous image"
				>
					<svg
						className="h-3.5 w-3.5"
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
						strokeWidth={2.5}
					>
						<path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
					</svg>
				</button>

				<div
					ref={scrollRef}
					className="flex flex-1 items-center gap-1.5 overflow-x-auto"
					style={{ scrollbarWidth: 'none' }}
				>
					{items.map((it, i) => {
						const sel = i === selectedIndex;
						const statusBorder =
							it.status === 'done'
								? 'border-success/60'
								: it.status === 'error'
									? 'border-error/60'
									: it.status === 'processing'
										? 'border-accent/60'
										: 'border-transparent';

						return (
							<button
								type="button"
								key={it.id}
								onClick={() => onSelect(i)}
								disabled={disabled}
								className={`relative shrink-0 overflow-hidden rounded-lg border-b-2 transition-all duration-150 ${statusBorder} ${
									sel
										? 'ring-accent ring-offset-elevated ring-1 ring-offset-1'
										: 'opacity-55 hover:opacity-90'
								} disabled:pointer-events-none`}
								style={{ width: THUMB_SIZE, height: THUMB_SIZE }}
								title={it.file.name}
							>
								<img
									src={it.thumbnail || it.preview}
									alt=""
									className="h-full w-full object-cover"
									loading="lazy"
									draggable={false}
								/>
								{it.status === 'processing' && (
									<div className="absolute inset-0 flex items-center justify-center bg-black/40">
										<div className="border-accent h-3 w-3 animate-spin rounded-full border-2 border-t-transparent" />
									</div>
								)}
								{it.status === 'done' && (
									<div className="bg-success absolute top-0.5 right-0.5 flex h-3 w-3 items-center justify-center rounded-full">
										<svg
											className="text-background h-2 w-2"
											fill="none"
											viewBox="0 0 24 24"
											stroke="currentColor"
											strokeWidth={3}
										>
											<path
												strokeLinecap="round"
												strokeLinejoin="round"
												d="M5 13l4 4L19 7"
											/>
										</svg>
									</div>
								)}
								{it.status === 'error' && (
									<div className="bg-error absolute top-0.5 right-0.5 flex h-3 w-3 items-center justify-center rounded-full">
										<span className="text-background text-[7px] font-bold">
											!
										</span>
									</div>
								)}
							</button>
						);
					})}
				</div>

				<button
					type="button"
					onClick={() => {
						if (!hasItems) return;
						onSelect(Math.min(maxIndex, selectedIndex + 1));
					}}
					disabled={!hasItems || selectedIndex === maxIndex || disabled}
					className="text-muted hover:text-foreground flex h-10 w-10 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-white/5 disabled:opacity-30 sm:h-7 sm:w-7"
					aria-label="Next image"
				>
					<svg
						className="h-3.5 w-3.5"
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
						strokeWidth={2.5}
					>
						<path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
					</svg>
				</button>
			</div>
		</div>
	);
});
