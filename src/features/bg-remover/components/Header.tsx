'use client';

import {
	MODE_HIERARCHY,
	MODE_INFO,
	type DeviceType,
	type RemovalMode,
} from '@/features/bg-remover/types';
import { ToolHeader } from '@/components/ToolHeader';

interface HeaderProps {
	device: DeviceType;
	setDevice: (device: DeviceType) => void;
	model: RemovalMode;
	setModel: (model: RemovalMode) => void;
	cachedModes: Record<RemovalMode, boolean>;
}

export function Header({ device, setDevice, model, setModel, cachedModes }: HeaderProps) {
	const isAi = MODE_INFO[model].isAi;

	return (
		<ToolHeader toolLabel="BG Remover" currentHref="/bg-remover">
			{isAi && (
				<div className="bg-elevated border-border flex rounded-full border p-0.5">
					{(['gpu', 'cpu'] as DeviceType[]).map((d) => (
						<button
							type="button"
							key={d}
							onClick={() => setDevice(d)}
							aria-pressed={device === d}
							className={`min-h-11 rounded-full px-4 py-2.5 text-xs font-semibold transition-all sm:min-h-0 sm:px-3 sm:py-1.5 ${
								device === d
									? 'bg-foreground text-background'
									: 'text-muted hover:text-secondary'
							}`}
						>
							{d.toUpperCase()}
						</button>
					))}
				</div>
			)}

			{/* Mobile compact mode selector */}
			<select
				aria-label="Removal mode"
				value={model}
				onChange={(e) => setModel(e.target.value as RemovalMode)}
				className="bg-elevated border-border text-foreground min-h-11 rounded-full border px-3 py-2 text-xs font-semibold sm:hidden"
			>
				{MODE_HIERARCHY.map((m) => (
					<option key={m} value={m}>
						{MODE_INFO[m].shortName} ({MODE_INFO[m].size})
					</option>
				))}
			</select>

			{/* Desktop mode selector */}
			<div className="bg-elevated border-border hidden rounded-full border p-0.5 sm:flex">
				{MODE_HIERARCHY.map((m) => {
					const meta = MODE_INFO[m];
					const cached = meta.isAi && cachedModes[m];
					return (
						<button
							type="button"
							key={m}
							onClick={() => setModel(m)}
							aria-pressed={model === m}
							className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-all ${
								model === m
									? 'from-accent to-accent-hover bg-linear-to-r text-white'
									: 'text-muted hover:text-secondary'
							}`}
							title={`${meta.name} · ${meta.size}${cached ? ' (cached)' : ''} — ${meta.description}`}
						>
							{meta.shortName}
							{cached ? ' ✓' : ''}
						</button>
					);
				})}
			</div>
		</ToolHeader>
	);
}
