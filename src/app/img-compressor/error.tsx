'use client';

import { useEffect } from 'react';
import { recordDiagnostic } from '@/lib/diagnostics';

export default function ImgCompressorError({
	error,
	reset,
}: {
	error: Error & { digest?: string };
	reset: () => void;
}) {
	useEffect(() => {
		recordDiagnostic('error', 'img-compressor', error.message || 'Route error');
	}, [error]);

	return (
		<main className="mx-auto flex min-h-[60vh] max-w-lg items-center justify-center p-6">
			<div
				role="alert"
				className="bg-surface border-border w-full rounded-2xl border p-6 text-center"
			>
				<h1 className="text-foreground text-base font-semibold">
					Image Compressor encountered an error
				</h1>
				<p className="text-secondary mt-2 text-sm wrap-break-word">
					{error.message || 'Please retry to reload the tool.'}
				</p>
				<button
					type="button"
					onClick={reset}
					className="btn-primary mt-5 min-h-11 px-5 py-2 text-sm"
				>
					Retry tool
				</button>
			</div>
		</main>
	);
}
