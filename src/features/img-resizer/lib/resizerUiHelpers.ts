import { RESIZE_PRESETS, type ResizerConfig } from '@/features/img-resizer/types';

export const DESKTOP_SHARE_HINT =
	'Direct sharing works on mobile (Android/iOS) over HTTPS — use Download here on PC.';

export const SUPPORTED_FORMATS: string[] = ['JPEG', 'PNG', 'WebP'];

const FORMAT_LABELS: Record<ResizerConfig['outputFormat'], string> = {
	preserve: 'Original',
	jpeg: 'JPEG',
	png: 'PNG',
	webp: 'WebP',
};

export const RESIZER_STEPS = [
	{
		step: '1',
		label: 'Upload',
		icon: 'M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5',
	},
	{
		step: '2',
		label: 'Configure',
		icon: 'M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4',
	},
	{
		step: '3',
		label: 'Share / Save',
		icon: 'M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3',
	},
] as const;

export function formatSettingsSummary(config: ResizerConfig, fileName?: string): string {
	let sizePart: string;
	if (config.method === 'percentage') sizePart = `${config.percentage}%`;
	else if (config.method === 'pack') sizePart = `Pack: ${config.packId}`;
	else if (config.method === 'carousel') sizePart = `${config.carouselSlides} slides`;
	else if (config.method === 'preset') {
		const preset = RESIZE_PRESETS.find((p) => p.id === config.presetId);
		sizePart = preset ? `${preset.width}×${preset.height}` : 'Preset';
	} else {
		sizePart = `${config.width}×${config.height}`;
	}
	const parts = [sizePart, FORMAT_LABELS[config.outputFormat]];
	if (config.outputFormat !== 'png') parts.push(`${Math.round(config.quality * 100)}%`);
	return fileName ? `${fileName} · ${parts.join(' · ')}` : parts.join(' · ');
}
