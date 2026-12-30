'use client';

import { memo } from 'react';
import {
	MODE_HIERARCHY,
	MODE_INFO,
	type DeviceType,
	type RemovalMode,
	type WebGpuStatus,
} from '@/features/bg-remover/types';

interface ModeBarProps {
	mode: RemovalMode;
	onModeChange: (mode: RemovalMode) => void;
	device: DeviceType;
	onDeviceChange: (device: DeviceType) => void;
	cachedModes: Record<RemovalMode, boolean>;
	webGpuStatus: WebGpuStatus;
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
	autoDecision = null,
	disabled = false,
}: ModeBarProps) {
	const isAi = MODE_INFO[mode].isAi;
	const showDeviceControls = isAi || mode === 'auto';
	const showCpuFallback =
		showDeviceControls && device === 'gpu' && webGpuStatus === 'unavailable';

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
						return (
							<button
								type="button"
								key={id}
								disabled={disabled}
								onClick={() => onModeChange(id)}
								aria-pressed={active}
								title={`${meta.name} · ${meta.size}${cached ? ' (cached)' : ''} — ${meta.description}`}
								className={`min-h-9 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors disabled:opacity-50 sm:min-h-8 ${
									active
										? 'from-accent to-accent-hover bg-linear-to-r text-white'
										: 'text-muted hover:text-foreground'
								}`}
							>
								{meta.shortName}
								{cached ? ' ✓' : ''}
							</button>
						);
					})}
				</div>

				{showDeviceControls && (
					<div className="flex flex-wrap items-center gap-2">
						{showCpuFallback && (
							<span
								className="border-warning/30 bg-warning/10 text-warning rounded-full border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap"
								title="WebGPU unavailable in this browser — runs on WASM CPU"
							>
								CPU fallback
								<span className="hidden sm:inline"> · WebGPU unavailable</span>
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
									className={`min-h-9 rounded-full px-3 py-1 text-xs font-semibold transition-colors disabled:opacity-50 sm:min-h-8 ${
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
