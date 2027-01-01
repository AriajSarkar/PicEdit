'use client';

import { memo, useSyncExternalStore } from 'react';
import {
	MODE_HIERARCHY,
	MODE_INFO,
	ORT_RUNTIME_NOTE,
	type DeviceType,
	type ModelType,
	type RemovalMode,
	type WebGpuStatus,
} from '@/features/bg-remover/types';
import { formatModeDownloadHint } from '@/features/bg-remover/lib/bgRemoverUtils';
import { getModelSpec, isMobileModelTarget } from '@/features/bg-remover/lib/modelRegistry';

const subscribeNoop = () => () => {};

interface ModePickerProps {
	mode: RemovalMode;
	onModeChange: (mode: RemovalMode) => void;
	device: DeviceType;
	onDeviceChange: (device: DeviceType) => void;
	cachedModes: Record<RemovalMode, boolean>;
	webGpuStatus?: WebGpuStatus;
	webGpuFallbackReason?: string | null;
	disabled?: boolean;
	compact?: boolean;
}

export const ModePicker = memo(function ModePicker({
	mode,
	onModeChange,
	device,
	onDeviceChange,
	cachedModes,
	webGpuStatus = 'checking',
	webGpuFallbackReason = null,
	disabled = false,
	compact = false,
}: ModePickerProps) {
	const isMobile = useSyncExternalStore(subscribeNoop, isMobileModelTarget, () => false);
	const selectedMeta = MODE_INFO[mode];
	const showDeviceControls = selectedMeta.isAi || mode === 'auto';
	const webGpuUnavailable =
		showDeviceControls && device === 'gpu' && webGpuStatus === 'unavailable';
	const runtimeFallback = showDeviceControls && device === 'gpu' && Boolean(webGpuFallbackReason);
	const showCpuFallback = webGpuUnavailable || runtimeFallback;
	const showCpuModelNotice = showCpuFallback || (showDeviceControls && device === 'cpu');
	const effectiveDevice: DeviceType = showCpuFallback ? 'cpu' : device;
	const noticeText = webGpuUnavailable
		? `WebGPU is unavailable in this browser — using CPU lite models. Open in a WebGPU-enabled browser (Chrome/Edge) for ${MODE_INFO.birefnet_lite.name} / ${MODE_INFO.studio.name}.`
		: runtimeFallback
			? `WebGPU issue: ${webGpuFallbackReason}`
			: `CPU mode uses lite models. Switch to GPU for WebGPU-accelerated ${MODE_INFO.birefnet_lite.name} / ${MODE_INFO.studio.name}.`;

	return (
		<div
			className={
				compact ? 'space-y-2' : 'bg-surface border-border space-y-3 rounded-2xl border p-4'
			}
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<span className="text-secondary text-xs font-medium">Removal Mode</span>
				{showDeviceControls && (
					<div className="flex flex-wrap items-center gap-2">
						{showCpuFallback ? (
							<span className="border-warning/30 bg-warning/10 text-warning rounded-full border px-2.5 py-0.5 text-[11px] font-medium">
								{runtimeFallback ? 'WebGPU error' : 'CPU WASM fallback'}
							</span>
						) : (
							<span className="border-border bg-elevated text-secondary rounded-full border px-2.5 py-0.5 text-[11px] font-medium">
								{device === 'cpu'
									? 'CPU WASM'
									: webGpuStatus === 'available'
										? 'WebGPU ready'
										: 'Checking GPU'}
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
									className={`min-h-10 rounded-full px-3 py-1 text-[11px] font-semibold transition-colors disabled:opacity-50 sm:min-h-8 ${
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

			<div
				className={`grid gap-2 ${compact ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3'}`}
				role="group"
				aria-label="Background removal mode"
			>
				{MODE_HIERARCHY.map((id) => {
					const meta = MODE_INFO[id];
					const active = mode === id;
					const cached = cachedModes[id];
					const requiresWebGpu =
						Boolean(meta.webGpuRecommended) &&
						(device === 'cpu' || webGpuStatus === 'unavailable');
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
									: meta.description
							}
							className={`flex min-h-14 flex-col items-start justify-between rounded-xl border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
								active
									? 'bg-accent/15 border-accent/40 text-foreground'
									: 'bg-elevated border-border text-secondary hover:border-border-light hover:text-foreground'
							}`}
						>
							<div className="flex w-full items-center justify-between gap-1">
								<span
									className={`text-xs font-semibold ${active ? 'text-accent-text' : 'text-foreground'}`}
								>
									{meta.name}
								</span>
								{meta.isAi && cached && !requiresWebGpu && (
									<span
										className="text-success text-[10px] font-medium"
										aria-label="Cached locally"
									>
										✓ Cached
									</span>
								)}
							</div>
							<span className="text-muted font-mono text-[11px]">
								{id === 'auto'
									? '0 MB → AI'
									: meta.isAi
										? requiresWebGpu
											? 'WebGPU only'
											: `${sizeLabel}${meta.license ? ` · ${meta.license}` : ''}`
										: `${meta.size} · Local`}
							</span>
						</button>
					);
				})}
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
					<span className="min-w-0 wrap-break-word">{noticeText}</span>
				</p>
			)}

			<p className="text-muted text-[11px] leading-relaxed">
				{selectedMeta.isAi
					? `${formatModeDownloadHint(mode, effectiveDevice, cachedModes[mode])}. ${
							webGpuUnavailable
								? 'WebGPU unavailable in this browser — runs on WASM CPU.'
								: runtimeFallback
									? 'Previous WebGPU run failed — retry Ultra AI or switch to a lite model.'
									: `${ORT_RUNTIME_NOTE}.`
						}`
					: mode === 'auto'
						? `${selectedMeta.description}.${
								webGpuUnavailable
									? ' WebGPU unavailable — photo fallback runs on WASM CPU.'
									: ''
							}`
						: `${selectedMeta.description}. Zero network downloads.`}
			</p>
		</div>
	);
});
