'use client';

import { memo } from 'react';
import { ShareButton } from '@/components';
import type { ExportSheetTab } from './ExportSheet';

interface ExportSheetFooterProps {
	selectedTab: ExportSheetTab;
	selectedCount: number;
	doneCount: number;
	canShare: boolean;
	onBuildPdf: (action: 'ready' | 'download') => void;
	onShareSeparate: () => void;
	onDownloadSeparate: () => void;
}

export const ExportSheetFooter = memo(function ExportSheetFooter({
	selectedTab,
	selectedCount,
	doneCount,
	canShare,
	onBuildPdf,
	onShareSeparate,
	onDownloadSeparate,
}: ExportSheetFooterProps) {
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

			{selectedTab === 'share-files' && (
				<div className="flex flex-col gap-2 min-[360px]:flex-row">
					<div className="flex-1">
						<ShareButton
							onClick={onShareSeparate}
							label={doneCount === 1 ? 'Share File' : `Share Files (${doneCount})`}
							variant={canShare ? 'primary' : 'secondary'}
							fullWidth
							size="md"
						/>
					</div>
					<button
						type="button"
						onClick={onDownloadSeparate}
						className={`${canShare ? 'btn-secondary' : 'btn-primary'} min-h-11 flex-1 px-4 py-2.5 text-sm`}
					>
						{doneCount === 1 ? 'Download' : 'Save ZIP'}
					</button>
				</div>
			)}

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
