'use client';

import { type DeviceType, type ModelType, MODEL_INFO } from '@/types';
import { ToolHeader } from '@/components/ToolHeader';

interface HeaderProps {
	device: DeviceType;
	setDevice: (device: DeviceType) => void;
	model: ModelType;
	setModel: (model: ModelType) => void;
}

export function Header({ device, setDevice, model, setModel }: HeaderProps) {
	return (
		<ToolHeader toolLabel="BG Remover" currentHref="/bg-remover">
			{/* Device Toggle */}
			<div className="bg-elevated border-border flex rounded-full border p-0.5">
				{(['gpu', 'cpu'] as DeviceType[]).map((d) => (
					<button
						key={d}
						onClick={() => setDevice(d)}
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

			{/* Model Selector – mobile: dropdown, desktop: button group */}
			<select
				value={model}
				onChange={(e) => setModel(e.target.value as ModelType)}
				className="bg-elevated border-border text-foreground min-h-11 rounded-full border px-3 py-2 text-xs font-semibold sm:hidden"
			>
				{(Object.keys(MODEL_INFO) as ModelType[]).map((m) => (
					<option key={m} value={m}>
						{MODEL_INFO[m].name}
					</option>
				))}
			</select>

			<div className="bg-elevated border-border hidden rounded-full border p-0.5 sm:flex">
				{(Object.keys(MODEL_INFO) as ModelType[]).map((m) => (
					<button
						key={m}
						onClick={() => setModel(m)}
						className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-all ${
							model === m
								? 'from-accent to-accent-hover bg-linear-to-r text-white'
								: 'text-muted hover:text-secondary'
						}`}
						title={`${MODEL_INFO[m].size} - ${MODEL_INFO[m].precision}`}
					>
						{MODEL_INFO[m].name}
					</button>
				))}
			</div>
		</ToolHeader>
	);
}
