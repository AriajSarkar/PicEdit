'use client';

import { memo, useSyncExternalStore } from 'react';
import {
	MODE_HIERARCHY,
	MODE_INFO,
	type DeviceType,
	type ModelType,
	type RemovalMode,
	type WebGpuStatus,
} from '@/features/bg-remover/types';
import {
	getModelSpec,
	isMobileModelTarget,
	type ModelExecutionProvider,
} from '@/features/bg-remover/lib/modelRegistry';

const subscribeNoop = () => () => {};

interface ModeBarProps {
	mode: RemovalMode;
	onModeChange: (mode: RemovalMode) => void;
	device: DeviceType;
	onDeviceChange: (device: DeviceType) => void;
	cachedModes: Record<RemovalMode, boolean>;
	webGpuStatus: WebGpuStatus;
	executionProvider?: ModelExecutionProvider | null;
	webGpuFallbackReason?: string | null;
	autoDecision?: string | null;
	disabled?: boolean;
}

export const ModeBar = memo(function ModeBar({
	mode,
	onModeChange,
	device,
	onDeviceChange,
	cachedModes,
	webGpuStatus,
	executionProvider = null,
	webGpuFallbackReason = null,
	autoDecision = null,
	disabled = false,
}: ModeBarProps) {
	const isMobile = useSyncExternalStore(subscribeNoop, isMobileModelTarget, () => false);
	const isAi = MODE_INFO[mode].isAi;
	const showDeviceControls = isAi || mode === 'auto';
	const webGpuUnavailable =
		showDeviceControls && device === 'gpu' && webGpuStatus === 'unavailable';
	const runtimeFallback = showDeviceControls && device === 'gpu' && Boolean(webGpuFallbackReason);
	const showCpuFallback = webGpuUnavailable || runtimeFallback;
	const showCpuModelNotice = showCpuFallback || (showDeviceControls && device === 'cpu');
	const isVerifiedWebGpuRun = executionProvider === 'webgpu' && !runtimeFallback;
	const cpuNoticeText = webGpuUnavailable
		? `WebGPU is unavailable in this browser — using CPU lite models. Open in a WebGPU-enabled browser (Chrome/Edge) for ${MODE_INFO.birefnet_lite.name} / ${MODE_INFO.studio.name}.`
		: runtimeFallback
			? executionProvider === 'wasm'
				? `WebGPU fallback to CPU WASM: ${webGpuFallbackReason}`
				: `WebGPU error: ${webGpuFallbackReason}`
			: `CPU mode uses lite models. Switch to GPU for WebGPU-accelerated ${MODE_INFO.birefnet_lite.name} / ${MODE_INFO.studio.name}.`;
	const runtimeBadgeLabel =
		executionProvider === 'webgpu'
			? runtimeFallback
				? 'WebGPU error'
				: 'WebGPU'
			: executionProvider === 'wasm'
				? showCpuFallback
					? 'CPU WASM fallback'
					: 'CPU WASM'
				: device === 'cpu'
					? 'CPU WASM'
					: runtimeFallback
						? 'WebGPU error'
						: webGpuStatus === 'available'
							? 'WebGPU ready'
							: webGpuStatus === 'unavailable'
								? 'CPU WASM fallback'
								: null;

	return (
		<div className="bg-surface border-border space-y-2 rounded-2xl border px-3 py-2">
			<div className="flex flex-wrap items-center justify-between gap-2.5">
				<div
					className="bg-elevated border-border flex flex-wrap items-center gap-0.5 rounded-xl border p-0.5"
					role="group"
					aria-label="Background removal mode"
				>
					{MODE_HIERARCHY.map((id) => {
						const meta = MODE_INFO[id];
						const active = mode === id;
						const cached = meta.isAi && cachedModes[id];
						const requiresWebGpu =
							Boolean(meta.webGpuRecommended) &&
							(device === 'cpu' || webGpuStatus === 'unavailable');
						const licensePart = meta.license ? ` · ${meta.license}` : '';
						const sizeLabel =
							id === 'studio'
								? meta.size
								: meta.isAi
									? getModelSpec(id as ModelType, isMobile).sizeLabel
									: meta.size;
						return (
							<button
								type="button"
								key={id}
								disabled={disabled || requiresWebGpu}
								onClick={() => onModeChange(id)}
								aria-pressed={active}
								title={
									requiresWebGpu
										? `${meta.name} requires WebGPU — unavailable in this browser/GPU setup`
										: `${meta.name} · ${sizeLabel}${licensePart}${cached ? ' (cached)' : ''} — ${meta.description}`
								}
								className={`inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-8 sm:px-3 ${
									active
										? 'from-accent to-accent-hover bg-linear-to-r text-white'
										: 'text-muted hover:text-foreground'
								}`}
							>
								<span>{meta.shortName}</span>
								{meta.isAi && (
									<span
										className={`font-mono text-[10px] font-medium ${active ? 'text-white/85' : 'text-secondary'}`}
									>
										{requiresWebGpu ? 'WebGPU' : sizeLabel}
									</span>
								)}
								{cached && !requiresWebGpu && <span aria-label="Cached">✓</span>}
							</button>
						);
					})}
				</div>

				{showDeviceControls && (
					<div className="flex flex-wrap items-center gap-2">
						{runtimeBadgeLabel && (
							<span
								className={`rounded-full border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
									showCpuFallback
										? 'border-warning/30 bg-warning/10 text-warning'
										: isVerifiedWebGpuRun
											? 'border-success/30 bg-success-soft text-success'
											: 'border-border bg-elevated text-secondary'
								}`}
								title={
									showCpuFallback
										? webGpuFallbackReason
											? `WebGPU fallback reason: ${webGpuFallbackReason}`
											: 'WebGPU unavailable — running on CPU WASM'
										: isVerifiedWebGpuRun
											? 'Verified active compute backend: WebGPU'
											: `Compute backend: ${runtimeBadgeLabel}`
								}
							>
								{runtimeBadgeLabel}
							</span>
						)}
						<div
							className="bg-elevated border-border flex rounded-full border p-0.5"
							role="group"
							aria-label="AI compute device"
						>
							{(['gpu', 'cpu'] as DeviceType[]).map((d) => (
								<button
									type="button"
									key={d}
									disabled={disabled}
									onClick={() => onDeviceChange(d)}
									aria-pressed={device === d}
									className={`min-h-10 rounded-full px-3 py-1 text-xs font-semibold transition-colors disabled:opacity-50 sm:min-h-8 ${
										device === d
											? 'bg-foreground text-background'
											: 'text-muted hover:text-foreground'
									}`}
								>
									{d.toUpperCase()}
								</button>
							))}
						</div>
					</div>
				)}
			</div>

			{showCpuModelNotice && (
				<p
					role="note"
					className="border-warning/30 bg-warning/10 text-warning inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] leading-snug font-medium"
				>
					<span
						className="bg-warning h-1.5 w-1.5 shrink-0 rounded-full"
						aria-hidden="true"
					/>
					<span className="min-w-0 wrap-break-word">{cpuNoticeText}</span>
				</p>
			)}

			{autoDecision && (
				<p className="text-accent-text flex items-center gap-1.5 px-1 text-[11px] font-medium">
					<span
						className="bg-accent h-1.5 w-1.5 shrink-0 rounded-full"
						aria-hidden="true"
					/>
					<span>{autoDecision}</span>
				</p>
			)}
		</div>
	);
});
