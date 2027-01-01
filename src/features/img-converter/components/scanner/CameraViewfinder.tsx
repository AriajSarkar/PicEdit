'use client';

import { memo, useCallback, useRef } from 'react';

interface CameraViewfinderProps {
	pageCount: number;
	isBusy: boolean;
	onImportFile: (file: File) => Promise<void>;
	onOpenTray: () => void;
}

export const CameraViewfinder = memo(function CameraViewfinder({
	pageCount,
	isBusy,
	onImportFile,
	onOpenTray,
}: CameraViewfinderProps) {
	const nativeCameraInputRef = useRef<HTMLInputElement>(null);
	const libraryInputRef = useRef<HTMLInputElement>(null);

	const handleFileChange = useCallback(
		(e: React.ChangeEvent<HTMLInputElement>) => {
			const file = e.target.files?.[0];
			e.target.value = '';
			if (file) void onImportFile(file);
		},
		[onImportFile],
	);

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			{/* Native OS camera app (`capture`) & gallery picker — zero browser camera permissions */}
			<input
				ref={nativeCameraInputRef}
				type="file"
				accept="image/*"
				capture="environment"
				onChange={handleFileChange}
				className="hidden"
			/>
			<input
				ref={libraryInputRef}
				type="file"
				accept="image/*"
				onChange={handleFileChange}
				className="hidden"
			/>

			<div className="bg-background flex min-h-0 flex-1 items-center justify-center p-6">
				<div className="border-border bg-elevated w-full max-w-sm rounded-2xl border p-6 text-center shadow-xl">
					<div className="bg-accent-soft text-accent-text mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl">
						<svg
							className="h-7 w-7"
							fill="none"
							viewBox="0 0 24 24"
							stroke="currentColor"
							strokeWidth={1.8}
							aria-hidden="true"
						>
							<path
								strokeLinecap="round"
								strokeLinejoin="round"
								d="M6.827 6.175A2.31 2.31 0 015.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 00-1.134-.175 2.31 2.31 0 01-1.64-1.055l-.822-1.316a2.192 2.192 0 00-1.736-1.039 48.774 48.774 0 00-5.232 0 2.192 2.192 0 00-1.736 1.039l-.821 1.316z"
							/>
							<path
								strokeLinecap="round"
								strokeLinejoin="round"
								d="M16.5 12.75a4.5 4.5 0 11-9 0 4.5 4.5 0 019 0z"
							/>
						</svg>
					</div>
					<h3 className="text-foreground text-base font-semibold">Scan a document</h3>
					<p className="text-secondary mt-1.5 text-xs leading-relaxed">
						Opens your device&apos;s camera app so PicEdit never requests browser camera
						permission. Edges are detected automatically for you to adjust.
					</p>
					<div className="mt-5 flex flex-col gap-2.5">
						<button
							type="button"
							disabled={isBusy}
							onClick={() => nativeCameraInputRef.current?.click()}
							className="btn-primary min-h-11 w-full px-4 text-sm font-semibold disabled:opacity-50"
						>
							Take Photo
						</button>
						<button
							type="button"
							disabled={isBusy}
							onClick={() => libraryInputRef.current?.click()}
							className="btn-secondary min-h-11 w-full px-4 text-sm font-medium disabled:opacity-50"
						>
							Choose Image
						</button>
					</div>
					<p className="text-muted mt-4 text-[11px] leading-relaxed">
						100% local in your browser — photos never leave your device.
					</p>
				</div>
			</div>

			{pageCount > 0 && (
				<div className="border-border bg-elevated flex shrink-0 items-center justify-between gap-3 border-t px-5 py-3 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
					<span className="text-secondary text-xs">
						{pageCount} {pageCount === 1 ? 'page' : 'pages'} ready
					</span>
					<button
						type="button"
						onClick={onOpenTray}
						disabled={isBusy}
						className="border-accent/40 bg-accent-soft text-accent-text min-h-11 rounded-xl border px-4 text-xs font-semibold disabled:opacity-50"
					>
						Review {pageCount} {pageCount === 1 ? 'Page' : 'Pages'} →
					</button>
				</div>
			)}
		</div>
	);
});
