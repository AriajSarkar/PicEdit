'use client';

import { memo } from 'react';
import { ShareButton } from '@/components/ShareButton';
import type { PackOutputItem, ResizerConfig } from '@/features/img-resizer/types';
import { resolvePackPresets } from '@/features/img-resizer/lib/resizeUtils';
import { formatBytes } from '@/lib/imageUtils';
import { PlatformIcon } from './controls/PlatformIcons';

interface MultiPackPreviewProps {
	config: ResizerConfig;
	sourceFilename: string;
	outputs: PackOutputItem[];
	busy: boolean;
	progress: { stage: string; percent: number };
	error: string | null;
	canShare: boolean;
	onGenerate: () => void;
	onDownloadZip: () => void;
	onShare: () => void;
}

export const MultiPackPreview = memo(function MultiPackPreview({
	config,
	sourceFilename,
	outputs,
	busy,
	progress,
	error,
	canShare,
	onGenerate,
	onDownloadZip,
	onShare,
}: MultiPackPreviewProps) {
	const presets = resolvePackPresets(config.packId, config.packPresetIds);

	return (
		<section className="glass-panel space-y-4 p-4 sm:p-5">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="min-w-0">
					<h2 className="text-foreground text-sm font-medium">
						Multi-Platform Pack ({presets.length} outputs)
					</h2>
					<p className="text-muted truncate text-xs">
						Source: {sourceFilename} · Single decode, synced focal point
					</p>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					<button
						type="button"
						onClick={onGenerate}
						disabled={busy || presets.length === 0}
						className="btn-primary min-h-10 px-4 py-2 text-xs font-medium disabled:opacity-50"
					>
						{busy ? `${progress.percent}%…` : `Generate Pack (${presets.length})`}
					</button>
					{outputs.length > 0 && (
						<>
							<button
								type="button"
								onClick={onDownloadZip}
								className="btn-secondary min-h-10 px-3 py-2 text-xs font-medium"
							>
								Download ZIP
							</button>
							<ShareButton
								onClick={onShare}
								label="Share Pack"
								variant="secondary"
								fullWidth={false}
								size="sm"
							/>
						</>
					)}
				</div>
			</div>

			{busy && (
				<div className="space-y-1">
					<div className="text-muted flex justify-between text-[11px]">
						<span>{progress.stage}</span>
						<span className="font-mono">{progress.percent}%</span>
					</div>
					<div className="h-1.5 w-full overflow-hidden rounded-full bg-white/5">
						<div
							className="bg-accent h-full rounded-full transition-all"
							style={{ width: `${progress.percent}%` }}
						/>
					</div>
				</div>
			)}

			{error && <p className="text-xs text-red-400">{error}</p>}

			{outputs.length > 0 ? (
				<div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
					{outputs.map((item) => {
						const comp = item.targetCompliance;
						return (
							<div
								key={item.presetId}
								className="bg-elevated border-border overflow-hidden rounded-xl border"
							>
								<div className="checkerboard flex aspect-square items-center justify-center p-2">
									<img
										src={item.url}
										alt={`${item.label} ${item.width}x${item.height}`}
										className="max-h-full max-w-full rounded object-contain shadow"
									/>
								</div>
								<div className="space-y-1 p-2.5">
									<div className="text-foreground flex items-center gap-1.5 text-xs font-medium">
										<PlatformIcon
											platform={item.platform}
											className="text-secondary h-3.5 w-3.5 shrink-0"
										/>
										<span className="truncate">{item.label}</span>
									</div>
									<div className="text-muted flex items-center justify-between font-mono text-[10px]">
										<span>
											{item.width}×{item.height}
										</span>
										<span>{formatBytes(item.newSize)}</span>
									</div>
									{comp && (
										<span
											className={`inline-block rounded px-1.5 py-0.5 font-mono text-[9px] font-medium ${
												comp.withinBudget
													? 'bg-emerald-500/15 text-emerald-300'
													: 'bg-amber-500/15 text-amber-300'
											}`}
										>
											{comp.withinBudget
												? 'Within KB limit'
												: comp.exceededMax
													? 'Over max KB'
													: 'Below min KB'}
										</span>
									)}
								</div>
							</div>
						);
					})}
				</div>
			) : (
				<div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
					{presets.map((p) => (
						<div
							key={p.id}
							className="bg-background border-border rounded-lg border px-2.5 py-2"
						>
							<div className="text-foreground flex items-center gap-1.5 text-[11px] font-medium">
								<PlatformIcon
									platform={p.platform}
									className="text-secondary h-3.5 w-3.5 shrink-0"
								/>
								<span className="truncate">{p.label}</span>
							</div>
							<div className="text-muted font-mono text-[10px]">
								{p.width}×{p.height}
							</div>
						</div>
					))}
				</div>
			)}
			{!canShare && outputs.length > 0 && (
				<p className="text-muted text-[11px]">
					Direct multi-file share works on mobile HTTPS; use Download ZIP on desktop.
				</p>
			)}
		</section>
	);
});
