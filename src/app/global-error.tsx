'use client';

import { useEffect } from 'react';
import { recordDiagnostic } from '@/lib/diagnostics';

export default function GlobalError({
	error,
	reset,
}: {
	error: Error & { digest?: string };
	reset: () => void;
}) {
	useEffect(() => {
		recordDiagnostic('error', 'global-error', error.message || 'Unhandled application error');
	}, [error]);

	return (
		<html lang="en">
			<body
				style={{
					backgroundColor: '#09090b',
					color: '#f0eff4',
					fontFamily: 'system-ui, -apple-system, sans-serif',
					margin: 0,
					display: 'flex',
					minHeight: '100vh',
					alignItems: 'center',
					justifyContent: 'center',
					padding: '1.5rem',
				}}
			>
				<div
					role="alert"
					style={{
						backgroundColor: '#131316',
						border: '1px solid #2a2a32',
						borderRadius: '16px',
						maxWidth: '460px',
						width: '100%',
						padding: '1.75rem',
						textAlign: 'center',
					}}
				>
					<h1 style={{ fontSize: '1.125rem', margin: '0 0 0.5rem' }}>
						PicEdit hit an unexpected error
					</h1>
					<p style={{ color: '#a1a0ae', fontSize: '0.875rem', margin: '0 0 1.25rem' }}>
						{error.message || 'Reload the app or try again.'}
					</p>
					<button
						type="button"
						onClick={reset}
						style={{
							backgroundColor: '#a8573e',
							color: '#ffffff',
							border: 'none',
							borderRadius: '10px',
							padding: '0.65rem 1.25rem',
							fontWeight: 600,
							cursor: 'pointer',
						}}
					>
						Try again
					</button>
				</div>
			</body>
		</html>
	);
}
