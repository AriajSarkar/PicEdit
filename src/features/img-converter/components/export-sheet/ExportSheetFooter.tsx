'use client';

import { memo } from 'react';
import { ShareButton } from '@/components';
import type { ExportSheetTab } from './ExportSheet';

interface ExportSheetFooterProps {
	selectedTab: ExportSheetTab;
	selectedCount: number;
	doneCount: number;
	canShare: boolean;
	isInsecureHttp: boolean;
	onBuildPdf: (action: 'ready' | 'download') => void;
	onShareSeparate: () => void;
	onDownloadSeparate: () => void;
}

export const ExportSheetFooter = memo(function ExportSheetFooter({
	selectedTab,
	selectedCount,
	doneCount,
	canShare,
	isInsecureHttp,
	onBuildPdf,
	onShareSeparate,
	onDownloadSeparate,
}: ExportSheetFooterProps) {
	const shareUnavailableTitle = isInsecureHttp
		? 'Direct share is blocked on plain http:// links. Open the HTTPS site on your phone to share directly.'
		: 'Direct file sharing works on mobile browsers over HTTPS.';
	return (
		<div className="border-border bg-surface/90 shrink-0 space-y-2 border-t px-4 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
			{selectedTab === 'pdf' && (
				<div className="flex flex-col gap-2 min-[360px]:flex-row">
					<button
						type="button"
						onClick={() => onBuildPdf('ready')}
						disabled={selectedCount < 1}
						title={
							canShare
								? 'Build PDF and tap Share'
								: 'Opens share sheet on mobile HTTPS'
						}
						className={`${canShare ? 'btn-primary' : 'btn-secondary'} min-h-11 flex-1 px-4 py-2.5 text-sm disabled:opacity-40`}
					>
						Build &amp; Share PDF
					</button>
					<button
						type="button"
						onClick={() => onBuildPdf('download')}
						disabled={selectedCount < 1}
						className={`${canShare ? 'btn-secondary' : 'btn-primary'} min-h-11 flex-1 px-4 py-2.5 text-sm disabled:opacity-40`}
					>
						Download PDF
					</button>
				</div>
			)}

			{selectedTab === 'share-files' &&
				(canShare ? (
					<div className="flex flex-col gap-2 min-[360px]:flex-row">
						<div className="flex-1">
							<ShareButton
								onClick={onShareSeparate}
								label={
									doneCount === 1 ? 'Share File' : `Share Files (${doneCount})`
								}
								variant="primary"
								fullWidth
								size="md"
							/>
						</div>
						<button
							type="button"
							onClick={onDownloadSeparate}
							className="btn-secondary min-h-11 flex-1 px-4 py-2.5 text-sm"
						>
							{doneCount === 1 ? 'Download' : 'Save ZIP'}
						</button>
					</div>
				) : (
					<div className="flex flex-col gap-2 min-[360px]:flex-row">
						<button
							type="button"
							onClick={onDownloadSeparate}
							className="btn-primary min-h-11 flex-1 px-4 py-2.5 text-sm"
						>
							{doneCount === 1 ? 'Download' : `Save ZIP (${doneCount})`}
						</button>
						<button
							type="button"
							onClick={onShareSeparate}
							title={shareUnavailableTitle}
							aria-label={`Share (HTTPS) — ${shareUnavailableTitle}`}
							className="border-border bg-surface text-secondary hover:bg-surface-hover hover:text-foreground inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl border px-3.5 py-2.5 text-sm font-medium transition-colors"
						>
							<svg
								className="h-4 w-4 shrink-0"
								fill="none"
								stroke="currentColor"
								viewBox="0 0 24 24"
								strokeWidth={2}
								aria-hidden="true"
							>
								<path
									strokeLinecap="round"
									strokeLinejoin="round"
									d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z"
								/>
							</svg>
							Share (HTTPS)
						</button>
					</div>
				))}

			{selectedTab === 'download' && (
				<button
					type="button"
					onClick={onDownloadSeparate}
					className="btn-primary min-h-11 w-full px-4 py-2.5 text-sm"
				>
					{doneCount === 1 ? 'Download File' : `Download ZIP (${doneCount})`}
				</button>
			)}
		</div>
	);
});
