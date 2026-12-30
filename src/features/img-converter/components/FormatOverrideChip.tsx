'use client';

import { memo, useState, useRef, useEffect, useCallback, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { FORMAT_INFO, type ConvertOutputFormat } from '@/features/img-converter/types';

interface FormatOverrideChipProps {
	itemId: string;
	filename: string;
	displayFormat: ConvertOutputFormat;
	globalFormat: ConvertOutputFormat;
	isOverridden: boolean;
	disabled?: boolean;
	onChangeFormat: (id: string, format: ConvertOutputFormat | null) => void;
}

const ALL_FORMATS = Object.keys(FORMAT_INFO) as ConvertOutputFormat[];
const subscribeNoop = () => () => {};

interface MenuPos {
	top: number;
	left: number;
}

export const FormatOverrideChip = memo(function FormatOverrideChip({
	itemId,
	filename,
	displayFormat,
	globalFormat,
	isOverridden,
	disabled = false,
	onChangeFormat,
}: FormatOverrideChipProps) {
	const [open, setOpen] = useState(false);
	const [isMobile, setIsMobile] = useState(false);
	const [menuPos, setMenuPos] = useState<MenuPos>({ top: 0, left: 0 });
	const triggerRef = useRef<HTMLButtonElement>(null);
	const menuRef = useRef<HTMLDivElement>(null);
	const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
	const isClient = useSyncExternalStore(
		subscribeNoop,
		() => true,
		() => false,
	);

	const closeMenu = useCallback((restoreFocus = true) => {
		setOpen(false);
		if (restoreFocus) {
			window.requestAnimationFrame(() => triggerRef.current?.focus());
		}
	}, []);

	const handleToggle = useCallback(() => {
		if (disabled) return;
		if (open) {
			closeMenu(true);
			return;
		}
		const mobile = window.matchMedia('(max-width: 639px)').matches;
		setIsMobile(mobile);
		if (!mobile && triggerRef.current) {
			const rect = triggerRef.current.getBoundingClientRect();
			const menuW = 240;
			const menuH = 210;
			const left = Math.max(8, Math.min(rect.left, window.innerWidth - menuW - 8));
			const spaceBelow = window.innerHeight - rect.bottom;
			const top =
				spaceBelow >= menuH + 8 ? rect.bottom + 6 : Math.max(8, rect.top - menuH - 6);
			setMenuPos({ top, left });
		}
		setOpen(true);
	}, [disabled, open, closeMenu]);

	const handleSelect = useCallback(
		(format: ConvertOutputFormat | null) => {
			onChangeFormat(itemId, format);
			closeMenu(true);
		},
		[itemId, onChangeFormat, closeMenu],
	);

	const handleReset = useCallback(() => {
		if (disabled) return;
		onChangeFormat(itemId, null);
	}, [disabled, itemId, onChangeFormat]);

	// Escape, scroll close, outside click & initial keyboard focus
	useEffect(() => {
		if (!open) return;

		const prevOverflow = isMobile ? document.body.style.overflow : '';
		if (isMobile) document.body.style.overflow = 'hidden';

		const activeIdx = Math.max(0, ALL_FORMATS.indexOf(displayFormat));
		const focusTimer = window.setTimeout(() => itemRefs.current[activeIdx]?.focus(), 0);

		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				e.preventDefault();
				closeMenu(true);
				return;
			}
			if (!isMobile && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
				e.preventDefault();
				const currentIdx = itemRefs.current.findIndex(
					(el) => el === document.activeElement,
				);
				const step = e.key === 'ArrowDown' ? 1 : -1;
				const nextIdx =
					currentIdx === -1
						? activeIdx
						: (currentIdx + step + ALL_FORMATS.length) % ALL_FORMATS.length;
				itemRefs.current[nextIdx]?.focus();
			}
		};

		const onPointerDown = (e: MouseEvent) => {
			if (isMobile) return;
			const target = e.target as Node;
			if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
			closeMenu(false);
		};

		const onResizeOrScroll = () => {
			if (!isMobile) closeMenu(false);
		};

		window.addEventListener('keydown', onKeyDown);
		document.addEventListener('mousedown', onPointerDown);
		window.addEventListener('resize', onResizeOrScroll);
		window.addEventListener('scroll', onResizeOrScroll, true);

		return () => {
			window.clearTimeout(focusTimer);
			if (isMobile) document.body.style.overflow = prevOverflow;
			window.removeEventListener('keydown', onKeyDown);
			document.removeEventListener('mousedown', onPointerDown);
			window.removeEventListener('resize', onResizeOrScroll);
			window.removeEventListener('scroll', onResizeOrScroll, true);
		};
	}, [open, isMobile, displayFormat, closeMenu]);

	const label = FORMAT_INFO[displayFormat].label;
	const globalLabel = FORMAT_INFO[globalFormat].label;

	const overlay = isClient
		? createPortal(
				<AnimatePresence>
					{open &&
						(isMobile ? (
							<motion.div
								key="format-sheet-backdrop"
								initial={{ opacity: 0 }}
								animate={{ opacity: 1 }}
								exit={{ opacity: 0 }}
								transition={{ duration: 0.14 }}
								className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-xs"
								onClick={() => closeMenu(true)}
							>
								<motion.div
									key="format-sheet-panel"
									ref={menuRef}
									role="dialog"
									aria-modal="true"
									aria-label={`Choose output format for ${filename}`}
									initial={{ opacity: 0, y: 28 }}
									animate={{ opacity: 1, y: 0 }}
									exit={{ opacity: 0, y: 24 }}
									transition={{ type: 'spring', stiffness: 420, damping: 34 }}
									onClick={(e) => e.stopPropagation()}
									className="border-border bg-elevated w-full rounded-t-2xl border px-4 pt-2.5 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl"
								>
									<div
										className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/15"
										aria-hidden="true"
									/>
									<div className="mb-3 flex items-center justify-between gap-2">
										<div className="min-w-0">
											<p className="text-foreground text-sm font-semibold">
												Output format
											</p>
											<p className="text-muted truncate text-xs">
												{filename}
											</p>
										</div>
										<button
											type="button"
											onClick={() => closeMenu(true)}
											aria-label="Close format picker"
											className="text-muted hover:text-foreground flex min-h-10 min-w-10 items-center justify-center rounded-lg hover:bg-white/10"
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
													d="M6 18L18 6M6 6l12 12"
												/>
											</svg>
										</button>
									</div>

									<div className="grid grid-cols-4 gap-2">
										{ALL_FORMATS.map((fmt, idx) => {
											const active = fmt === displayFormat;
											return (
												<button
													key={fmt}
													ref={(el) => {
														itemRefs.current[idx] = el;
													}}
													type="button"
													aria-pressed={active}
													onClick={() => handleSelect(fmt)}
													className={`min-h-11 rounded-lg border px-1.5 py-2 text-xs font-medium transition-colors ${
														active
															? 'bg-accent-soft border-accent/40 text-accent-text'
															: 'bg-surface border-border text-secondary hover:text-foreground'
													}`}
												>
													{FORMAT_INFO[fmt].label}
												</button>
											);
										})}
									</div>

									{isOverridden && (
										<button
											type="button"
											onClick={() => handleSelect(null)}
											className="btn-secondary mt-3 min-h-11 w-full px-3 text-xs"
										>
											Use global default ({globalLabel})
										</button>
									)}
								</motion.div>
							</motion.div>
						) : (
							<div
								key="format-popover-panel"
								ref={menuRef}
								role="menu"
								aria-label={`Choose output format for ${filename}`}
								style={{ top: menuPos.top, left: menuPos.left }}
								className="border-border bg-elevated fixed z-50 w-60 rounded-xl border p-2 shadow-2xl shadow-black/50"
							>
								<div className="grid grid-cols-2 gap-1">
									{ALL_FORMATS.map((fmt, idx) => {
										const active = fmt === displayFormat;
										return (
											<button
												key={fmt}
												ref={(el) => {
													itemRefs.current[idx] = el;
												}}
												type="button"
												role="menuitemradio"
												aria-checked={active}
												onClick={() => handleSelect(fmt)}
												className={`flex min-h-9 items-center justify-between rounded-lg px-2.5 text-left text-xs font-medium transition-colors ${
													active
														? 'bg-accent-soft text-accent-text'
														: 'text-secondary hover:text-foreground hover:bg-white/5'
												}`}
											>
												<span>{FORMAT_INFO[fmt].label}</span>
												{fmt === globalFormat && (
													<span className="text-muted text-[10px]">
														def
													</span>
												)}
											</button>
										);
									})}
								</div>
								{isOverridden && (
									<button
										type="button"
										role="menuitem"
										onClick={() => handleSelect(null)}
										className="text-muted hover:text-foreground border-border mt-1.5 flex min-h-9 w-full items-center justify-center rounded-lg border-t pt-1.5 text-xs transition-colors hover:bg-white/5"
									>
										Reset to {globalLabel}
									</button>
								)}
							</div>
						))}
				</AnimatePresence>,
				document.body,
			)
		: null;

	return (
		<span className="inline-flex shrink-0 items-center gap-1">
			<button
				ref={triggerRef}
				type="button"
				disabled={disabled}
				aria-haspopup="menu"
				aria-expanded={open}
				aria-label={`Output format for ${filename}: ${label}${isOverridden ? ' (custom)' : ''}. Change format`}
				onClick={handleToggle}
				className={`inline-flex min-h-8 items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium transition-colors disabled:opacity-50 ${
					isOverridden
						? 'bg-accent-soft text-accent-text border-accent/40 hover:bg-accent/20'
						: 'text-secondary border-border hover:border-border-light hover:text-foreground bg-white/5'
				}`}
			>
				<span>→ {label}</span>
				{isOverridden && (
					<span aria-hidden="true" className="text-[10px]">
						★
					</span>
				)}
				<svg
					className="h-3 w-3 shrink-0 opacity-75"
					fill="none"
					viewBox="0 0 24 24"
					stroke="currentColor"
					strokeWidth={2}
					aria-hidden="true"
				>
					<path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
				</svg>
			</button>

			{isOverridden && (
				<button
					type="button"
					disabled={disabled}
					onClick={handleReset}
					aria-label={`Reset ${filename} to global format (${globalLabel})`}
					title={`Reset to global (${globalLabel})`}
					className="text-muted hover:text-foreground inline-flex min-h-8 min-w-8 items-center justify-center rounded-md transition-colors hover:bg-white/10 disabled:opacity-50"
				>
					<svg
						className="h-3.5 w-3.5"
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
						strokeWidth={2}
						aria-hidden="true"
					>
						<path
							strokeLinecap="round"
							strokeLinejoin="round"
							d="M9 15L3 9m0 0l6-6M3 9h12a6 6 0 010 12h-3"
						/>
					</svg>
				</button>
			)}

			{overlay}
		</span>
	);
});
