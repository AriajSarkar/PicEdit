'use client';

import { memo } from 'react';

export interface PdfOrderItem {
	id: string;
	file: File;
	thumbnail: string;
}

interface PdfPageOrderListProps {
	displayItems: readonly PdfOrderItem[];
	selectedCount: number;
	allSelected: boolean;
	pageNumberById: ReadonlyMap<string, number>;
	onToggleItem: (id: string) => void;
	onMoveItem: (id: string, direction: -1 | 1) => void;
	onSelectAll: () => void;
	onDeselectAll: () => void;
}

export const PdfPageOrderList = memo(function PdfPageOrderList({
	displayItems,
	selectedCount,
	allSelected,
	pageNumberById,
	onToggleItem,
	onMoveItem,
	onSelectAll,
	onDeselectAll,
}: PdfPageOrderListProps) {
	return (
		<div className="space-y-2">
			<div className="flex items-center justify-between gap-2">
				<span className="text-secondary text-xs font-medium tracking-wider uppercase">
					Pages ({selectedCount}/{displayItems.length})
				</span>
				{displayItems.length > 1 && (
					<button
						type="button"
						onClick={allSelected ? onDeselectAll : onSelectAll}
						className="text-accent-text hover:bg-accent/10 min-h-8 rounded-lg px-2 text-xs font-medium transition-colors"
					>
						{allSelected ? 'None' : 'All'}
					</button>
				)}
			</div>

			<div className="space-y-1.5">
				{displayItems.map((item, index) => {
					const pageNum = pageNumberById.get(item.id);
					const isChecked = pageNum !== undefined;
					const isFirst = index === 0;
					const isLast = index === displayItems.length - 1;

					return (
						<div
							key={item.id}
							className={`flex items-center gap-2 rounded-xl border p-2 transition-colors ${
								isChecked
									? 'bg-accent-soft border-accent/30'
									: 'bg-surface/40 border-border/60 opacity-75'
							}`}
						>
							<button
								type="button"
								onClick={() => onToggleItem(item.id)}
								aria-pressed={isChecked}
								aria-label={`${isChecked ? 'Exclude' : 'Include'} ${item.file.name} in PDF`}
								className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 text-left"
							>
								<span
									className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
										isChecked
											? 'bg-accent border-accent'
											: 'border-border-light bg-surface'
									}`}
									aria-hidden="true"
								>
									{isChecked && (
										<svg
											className="h-3.5 w-3.5 text-white"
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
									)}
								</span>

								<div className="bg-surface border-border h-10 w-10 shrink-0 overflow-hidden rounded-lg border">
									<img
										src={item.thumbnail}
										alt=""
										className="h-full w-full object-cover"
									/>
								</div>

								<div className="min-w-0 flex-1">
									<p className="text-foreground truncate text-xs sm:text-sm">
										{item.file.name}
									</p>
									<span
										className={`mt-0.5 inline-block rounded px-1.5 py-0.5 text-[10px] font-medium ${
											isChecked
												? 'bg-accent/20 text-accent-text'
												: 'bg-elevated text-muted'
										}`}
									>
										{isChecked ? `Page ${pageNum}` : 'Excluded'}
									</span>
								</div>
							</button>

							{displayItems.length > 1 && (
								<div className="flex shrink-0 items-center gap-1">
									<button
										type="button"
										onClick={() => onMoveItem(item.id, -1)}
										disabled={isFirst}
										aria-label={`Move ${item.file.name} up`}
										title="Move up"
										className="border-border bg-elevated text-foreground hover:bg-surface-hover flex min-h-11 min-w-11 items-center justify-center rounded-lg border transition-colors disabled:cursor-not-allowed disabled:opacity-30"
									>
										<svg
											className="h-4 w-4"
											fill="none"
											viewBox="0 0 24 24"
											stroke="currentColor"
											strokeWidth={2}
											aria-hidden="true"
										>
											<path
												strokeLinecap="round"
												strokeLinejoin="round"
												d="M5 15l7-7 7 7"
											/>
										</svg>
									</button>
									<button
										type="button"
										onClick={() => onMoveItem(item.id, 1)}
										disabled={isLast}
										aria-label={`Move ${item.file.name} down`}
										title="Move down"
										className="border-border bg-elevated text-foreground hover:bg-surface-hover flex min-h-11 min-w-11 items-center justify-center rounded-lg border transition-colors disabled:cursor-not-allowed disabled:opacity-30"
									>
										<svg
											className="h-4 w-4"
											fill="none"
											viewBox="0 0 24 24"
											stroke="currentColor"
											strokeWidth={2}
											aria-hidden="true"
										>
											<path
												strokeLinecap="round"
												strokeLinejoin="round"
												d="M19 9l-7 7-7-7"
											/>
										</svg>
									</button>
								</div>
							)}
						</div>
					);
				})}
			</div>
		</div>
	);
});
