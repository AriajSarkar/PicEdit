'use client';

import { memo } from 'react';
import { FeedbackBanner, ShareButton, type FeedbackMessage } from '@/components';
import type { BuiltPdf } from '@/features/img-converter/hooks/useConversion';
import { formatBytes } from '@/lib/imageUtils';

interface ExportBuildingViewProps {
	stage: string;
	percent: number;
}

export const ExportBuildingView = memo(function ExportBuildingView({
	stage,
	percent,
}: ExportBuildingViewProps) {
	return (
		<div className="border-border bg-surface/70 space-y-3 rounded-xl border p-5 text-center">
			<div className="bg-accent-soft text-accent-text mx-auto flex h-11 w-11 items-center justify-center rounded-xl">
				<svg
					className="h-5 w-5 animate-spin"
					fill="none"
					viewBox="0 0 24 24"
					aria-hidden="true"
				>
					<circle
						className="opacity-25"
						cx="12"
						cy="12"
						r="10"
						stroke="currentColor"
						strokeWidth="4"
					/>
					<path
						className="opacity-75"
						fill="currentColor"
						d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
					/>
				</svg>
			</div>
			<div>
				<p className="text-foreground text-sm font-semibold tabular-nums">
					Building PDF… {percent}%
				</p>
				<p className="text-muted mt-0.5 text-xs">{stage || 'Preparing pages locally'}</p>
			</div>
			<div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
				<div
					className="bg-accent h-full rounded-full transition-[width] duration-200"
					style={{ width: `${percent}%` }}
				/>
			</div>
		</div>
	);
});

interface ExportPdfReadyViewProps {
	builtPdf: BuiltPdf;
	canShare: boolean;
	feedback?: FeedbackMessage | null | undefined;
	onDismissFeedback?: (() => void) | undefined;
	onShare: () => Promise<void>;
	onDownload: () => void;
	onBack: () => void;
}

export const ExportPdfReadyView = memo(function ExportPdfReadyView({
	builtPdf,
	canShare,
	feedback = null,
	onDismissFeedback,
	onShare,
	onDownload,
	onBack,
}: ExportPdfReadyViewProps) {
	const isInsecureHttp = typeof window !== 'undefined' && !window.isSecureContext;

	return (
		<div className="border-accent/35 bg-accent-soft space-y-4 rounded-xl border p-4">
			<div className="flex items-start gap-3">
				<div className="bg-accent/20 text-accent-text flex h-10 w-10 shrink-0 items-center justify-center rounded-xl">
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
							d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
						/>
					</svg>
				</div>
				<div className="min-w-0 flex-1">
					<p className="text-foreground text-sm font-semibold">
						{canShare ? 'PDF Ready — Tap to Share Now' : 'PDF Ready — Download Below'}
					</p>
					<p className="text-secondary truncate text-xs">{builtPdf.filename}</p>
					<p className="text-muted mt-0.5 font-mono text-xs tabular-nums">
						{builtPdf.pageCount} {builtPdf.pageCount === 1 ? 'page' : 'pages'} ·{' '}
						{formatBytes(builtPdf.size)}
					</p>
				</div>
			</div>

			{feedback && onDismissFeedback && (
				<FeedbackBanner feedback={feedback} onDismiss={onDismissFeedback} />
			)}

			{!canShare && !feedback && (
				<p className="border-warning/30 bg-warning/10 text-warning rounded-lg border px-3 py-2 text-xs leading-relaxed">
					{isInsecureHttp
						? 'Direct share is blocked by the browser on plain http:// links. Tap Download PDF below, or open the live HTTPS site on your phone to share straight to WhatsApp.'
						: 'Direct file sharing works on mobile browsers over HTTPS. Tap Download PDF below to save it here.'}
				</p>
			)}

			<div className="flex flex-col gap-2 min-[360px]:flex-row">
				<div className="flex-1">
					<ShareButton
						onClick={onShare}
						label="Share PDF"
						variant={canShare ? 'primary' : 'secondary'}
						fullWidth
						size="md"
					/>
				</div>
				<button
					type="button"
					onClick={onDownload}
					className={`${canShare ? 'btn-secondary' : 'btn-primary'} inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 px-4 py-2 text-sm`}
				>
					Download PDF
				</button>
			</div>

			<button
				type="button"
				onClick={onBack}
				className="text-secondary hover:text-foreground text-xs underline-offset-4 hover:underline"
			>
				Back to export options
			</button>
		</div>
	);
});
