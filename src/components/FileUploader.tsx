'use client';

import { useCallback, useRef, useState, memo } from 'react';

function matchesAcceptedFile(accept: string, file: File): boolean {
	const rules = accept
		.split(',')
		.map((rule) => rule.trim().toLowerCase())
		.filter(Boolean);

	if (rules.length === 0) return true;

	const mime = file.type.toLowerCase();
	const name = file.name.toLowerCase();

	return rules.some((rule) => {
		if (rule === '*/*') return true;
		if (rule.endsWith('/*')) return mime.startsWith(rule.slice(0, -1));
		if (rule.startsWith('.')) return name.endsWith(rule);
		return mime === rule;
	});
}

interface FileUploaderProps {
	/** Called when files are selected */
	onFilesSelect: (files: File[]) => void;
	/** Whether to accept multiple files */
	multiple?: boolean;
	/** Accept filter (default: "image/*") */
	accept?: string;
	/** Disable the uploader */
	disabled?: boolean | undefined;
	/** Title text */
	title?: string;
	/** Subtitle text */
	subtitle?: string;
	/** Supported format badges */
	formats?: string[];
	/** Show paste hint */
	showPasteHint?: boolean;
	/** Custom accent color class (for the icon bg & border) */
	accentClass?: string;
	/** Min height */
	minHeight?: string;
	/** Children to render below (e.g., processing overlay) */
	children?: React.ReactNode;
}

export const FileUploader = memo(function FileUploader({
	onFilesSelect,
	multiple = false,
	accept = 'image/*',
	disabled = false,
	title = 'Drop your image here',
	subtitle = 'or click to browse',
	formats = ['PNG', 'JPG', 'WebP'],
	showPasteHint = true,
	accentClass,
	minHeight = '240px',
	children,
}: FileUploaderProps) {
	const [isDragging, setIsDragging] = useState(false);
	const inputRef = useRef<HTMLInputElement>(null);

	const handleFiles = useCallback(
		(fileList: FileList | null) => {
			if (!fileList) return;
			const files = Array.from(fileList).filter((f) => matchesAcceptedFile(accept, f));
			const first = files[0];
			if (first) onFilesSelect(multiple ? files : [first]);
		},
		[onFilesSelect, multiple, accept],
	);

	const handleDrop = useCallback(
		(e: React.DragEvent) => {
			e.preventDefault();
			setIsDragging(false);
			if (disabled) return;
			handleFiles(e.dataTransfer.files);
		},
		[disabled, handleFiles],
	);

	const handleDragOver = useCallback(
		(e: React.DragEvent) => {
			e.preventDefault();
			if (!disabled) setIsDragging(true);
		},
		[disabled],
	);

	const handlePaste = useCallback(
		(e: React.ClipboardEvent) => {
			if (disabled) return;
			const items = e.clipboardData.items;
			const files: File[] = [];
			for (const item of items) {
				if (item.type.startsWith('image/')) {
					const file = item.getAsFile();
					if (file && matchesAcceptedFile(accept, file)) files.push(file);
				}
			}
			const first = files[0];
			if (first) onFilesSelect(multiple ? files : [first]);
		},
		[disabled, onFilesSelect, multiple, accept],
	);

	return (
		<div
			role="button"
			aria-label={title}
			aria-disabled={disabled || undefined}
			onClick={() => !disabled && inputRef.current?.click()}
			onKeyDown={(e) => {
				if (disabled) return;
				if (e.key === 'Enter' || e.key === ' ') {
					e.preventDefault();
					inputRef.current?.click();
				}
			}}
			onDrop={handleDrop}
			onDragOver={handleDragOver}
			onDragLeave={() => setIsDragging(false)}
			onPaste={handlePaste}
			tabIndex={disabled ? -1 : 0}
			style={{ minHeight }}
			className={`group focus:ring-accent/50 relative flex w-full cursor-pointer flex-col items-center justify-center overflow-hidden rounded-2xl border-2 border-dashed px-2 py-8 transition-all duration-200 focus:ring-2 focus:outline-none sm:px-4 sm:py-10 ${
				isDragging
					? `border-accent bg-accent/10 shadow-[0_0_30px_rgba(168,87,62,0.12)]`
					: 'border-border hover:border-accent/40 bg-elevated/50'
			} ${disabled ? 'pointer-events-none opacity-50' : ''} ${accentClass ?? ''} `}
		>
			<input
				ref={inputRef}
				type="file"
				accept={accept}
				multiple={multiple}
				onChange={(e) => {
					handleFiles(e.target.files);
					e.target.value = '';
				}}
				className="hidden"
				disabled={disabled}
			/>

			{children || (
				<div className="flex w-full max-w-full flex-col items-center gap-3 px-3 text-center sm:gap-4 sm:px-6">
					{/* Icon */}
					<div className="bg-accent/10 shadow-accent/5 rounded-2xl p-3.5 shadow-lg transition-transform group-hover:scale-105 sm:p-4">
						<svg
							className="text-accent-text h-9 w-9 sm:h-10 sm:w-10"
							fill="none"
							viewBox="0 0 24 24"
							stroke="currentColor"
							strokeWidth={1.5}
						>
							<path
								strokeLinecap="round"
								strokeLinejoin="round"
								d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5"
							/>
						</svg>
					</div>

					<div className="max-w-full">
						<p className="text-foreground text-base font-medium sm:text-lg">{title}</p>
						<p className="text-muted mx-auto mt-1 max-w-sm text-xs sm:text-sm">
							{subtitle}
						</p>
					</div>

					{formats.length > 0 && (
						<div className="text-muted flex max-w-full flex-wrap items-center justify-center gap-1.5 text-xs sm:gap-2">
							{formats.map((fmt) => (
								<span
									key={fmt}
									className="hover:border-accent/20 rounded-md border border-white/6 bg-white/5 px-2 py-0.5 transition-colors sm:px-2.5 sm:py-1"
								>
									{fmt}
								</span>
							))}
						</div>
					)}

					{showPasteHint && (
						<div className="text-muted hidden items-center gap-3 text-xs sm:flex">
							<span className="flex items-center gap-1">
								<kbd className="rounded border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px]">
									Ctrl+V
								</kbd>
								Paste
							</span>
							{multiple && (
								<>
									<span className="h-3 w-px bg-white/10" />
									<span>Multiple files OK</span>
								</>
							)}
						</div>
					)}

					{/* Mobile: simpler hint */}
					{showPasteHint && multiple && (
						<p className="text-muted text-xs sm:hidden">Multiple files supported</p>
					)}
				</div>
			)}
		</div>
	);
});
