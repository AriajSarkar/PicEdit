'use client';

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { formatDiagnosticsReport, recordDiagnostic } from '@/lib/diagnostics';

export interface ErrorBoundaryProps {
	children: ReactNode;
	scope?: string | undefined;
	title?: string | undefined;
	fallback?: ReactNode | undefined;
	onReset?: (() => void) | undefined;
}

interface ErrorBoundaryState {
	hasError: boolean;
	errorMessage: string;
	copied: boolean;
}

async function clearLocalCaches(): Promise<void> {
	if (typeof caches !== 'undefined') {
		try {
			const keys = await caches.keys();
			await Promise.all(
				keys.filter((k) => k.startsWith('picedit-')).map((k) => caches.delete(k)),
			);
		} catch {
			// Ignore cache API errors
		}
	}
	try {
		if (typeof window !== 'undefined') {
			window.localStorage.clear();
		}
	} catch {
		// Ignore storage errors
	}
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
	constructor(props: ErrorBoundaryProps) {
		super(props);
		this.state = {
			hasError: false,
			errorMessage: '',
			copied: false,
		};
	}

	static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
		return {
			hasError: true,
			errorMessage: error.message || 'An unexpected rendering error occurred.',
		};
	}

	override componentDidCatch(error: Error, info: ErrorInfo): void {
		recordDiagnostic('error', this.props.scope ?? 'ui', error.message || 'Render error', {
			componentStackLines: info.componentStack ? info.componentStack.split('\n').length : 0,
		});
	}

	private readonly handleRetry = (): void => {
		this.setState({ hasError: false, errorMessage: '', copied: false });
		this.props.onReset?.();
	};

	private readonly handleCopyReport = async (): Promise<void> => {
		const report = formatDiagnosticsReport({
			scope: this.props.scope ?? 'ui',
			errorMessage: this.state.errorMessage,
		});
		try {
			if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
				await navigator.clipboard.writeText(report);
				this.setState({ copied: true });
			}
		} catch {
			// Clipboard unavailable in insecure context
		}
	};

	private readonly handleClearCache = async (): Promise<void> => {
		await clearLocalCaches();
		this.handleRetry();
	};

	override render(): ReactNode {
		if (!this.state.hasError) {
			return this.props.children;
		}

		if (this.props.fallback !== undefined) {
			return this.props.fallback;
		}

		const title = this.props.title ?? 'Something went wrong in this tool';

		return (
			<div
				role="alert"
				className="bg-surface border-border mx-auto my-8 max-w-lg rounded-2xl border p-6 text-center"
			>
				<div className="bg-error-soft text-error mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-xl">
					<svg
						className="h-5 w-5"
						fill="none"
						viewBox="0 0 24 24"
						stroke="currentColor"
						strokeWidth={2}
						aria-hidden="true"
					>
						<path
							strokeLinecap="round"
							strokeLinejoin="round"
							d="M12 9v4m0 4h.01M10.29 3.86l-7.5 13A1 1 0 003.66 18h16.68a1 1 0 00.87-1.5l-7.5-13a1 1 0 00-1.74 0z"
						/>
					</svg>
				</div>
				<h2 className="text-foreground text-base font-semibold">{title}</h2>
				<p className="text-secondary mt-2 text-sm wrap-break-word">
					{this.state.errorMessage}
				</p>
				<div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
					<button
						type="button"
						onClick={this.handleRetry}
						className="btn-primary min-h-11 px-4 py-2 text-sm"
					>
						Retry tool
					</button>
					<button
						type="button"
						onClick={() => void this.handleClearCache()}
						className="btn-secondary min-h-11 px-4 py-2 text-sm"
					>
						Clear local cache
					</button>
					<button
						type="button"
						onClick={() => void this.handleCopyReport()}
						className="btn-secondary min-h-11 px-4 py-2 text-sm"
					>
						{this.state.copied ? 'Report copied' : 'Copy error report'}
					</button>
				</div>
			</div>
		);
	}
}
