/**
 * Pure resize presets, multi-platform packs, and carousel targets.
 *
 * Single source of truth shared by main-thread utilities and resizeWorker
 * via relative imports (zero DOM, React, or `@/` alias dependencies).
 */

export type SafeZoneType =
	| 'none'
	| 'reels'
	| 'tiktok'
	| 'shorts'
	| 'story'
	| 'ig-grid-34'
	| 'yt-banner'
	| 'yt-thumb'
	| 'cover-avatar-left'
	| 'fb-cover'
	| 'circle'
	| 'whatsapp-status'
	| 'passport-us'
	| 'passport-in'
	| 'passport-icao'
	| 'passport-uk'
	| 'passport-ca'
	| 'passport-cn';

export interface ResizePreset {
	id: string;
	label: string;
	category: string;
	platform: string;
	width: number;
	height: number;
	targetMaxKB?: number;
	targetMinKB?: number;
	forceJpeg?: boolean;
	safeZone?: SafeZoneType;
	note?: string;
}

export interface PlatformPack {
	id: string;
	label: string;
	description: string;
	presetIds: readonly string[];
}

import { ID_VISA_PRESETS } from './idPresets';

export const RESIZE_PRESETS: ResizePreset[] = [
	// Instagram (2026)
	{
		id: 'ig-feed-34',
		label: 'Grid 3:4',
		category: 'Instagram',
		platform: 'instagram',
		width: 1080,
		height: 1440,
		safeZone: 'ig-grid-34',
		note: 'Matches 3:4 profile grid',
	},
	{
		id: 'ig-feed-45',
		label: 'Feed 4:5',
		category: 'Instagram',
		platform: 'instagram',
		width: 1080,
		height: 1350,
		safeZone: 'ig-grid-34',
	},
	{
		id: 'ig-story',
		label: 'Reels / Story',
		category: 'Instagram',
		platform: 'instagram',
		width: 1080,
		height: 1920,
		safeZone: 'reels',
		note: 'Includes 3:4 grid cover box',
	},
	{
		id: 'ig-post',
		label: 'Square 1:1',
		category: 'Instagram',
		platform: 'instagram',
		width: 1080,
		height: 1080,
	},
	{
		id: 'ig-landscape',
		label: 'Landscape',
		category: 'Instagram',
		platform: 'instagram',
		width: 1080,
		height: 566,
	},
	{
		id: 'ig-avatar',
		label: 'Profile DP',
		category: 'Instagram',
		platform: 'instagram',
		width: 320,
		height: 320,
		safeZone: 'circle',
	},

	// TikTok
	{
		id: 'tt-vertical',
		label: 'Video / Photo',
		category: 'TikTok',
		platform: 'tiktok',
		width: 1080,
		height: 1920,
		safeZone: 'tiktok',
	},

	// YouTube
	{
		id: 'yt-shorts',
		label: 'Shorts Cover',
		category: 'YouTube',
		platform: 'youtube',
		width: 1080,
		height: 1920,
		safeZone: 'shorts',
	},
	{
		id: 'yt-thumb',
		label: 'Thumbnail',
		category: 'YouTube',
		platform: 'youtube',
		width: 1280,
		height: 720,
		targetMaxKB: 2048,
		forceJpeg: true,
		safeZone: 'yt-thumb',
		note: 'Max 2 MB mobile upload',
	},
	{
		id: 'yt-banner',
		label: 'Channel Banner',
		category: 'YouTube',
		platform: 'youtube',
		width: 2560,
		height: 1440,
		targetMaxKB: 6144,
		safeZone: 'yt-banner',
		note: 'Max 6 MB; core 1546×423',
	},

	// LinkedIn
	{
		id: 'li-post-45',
		label: 'Feed 4:5',
		category: 'LinkedIn',
		platform: 'linkedin',
		width: 1080,
		height: 1350,
	},
	{
		id: 'li-post',
		label: 'Link Preview',
		category: 'LinkedIn',
		platform: 'linkedin',
		width: 1200,
		height: 627,
	},
	{
		id: 'li-cover',
		label: 'Banner',
		category: 'LinkedIn',
		platform: 'linkedin',
		width: 1584,
		height: 396,
		safeZone: 'cover-avatar-left',
	},

	// X / Twitter
	{
		id: 'tw-post',
		label: 'Post 16:9',
		category: 'X / Twitter',
		platform: 'x',
		width: 1200,
		height: 675,
	},
	{
		id: 'tw-header',
		label: 'Header 3:1',
		category: 'X / Twitter',
		platform: 'x',
		width: 1500,
		height: 500,
		safeZone: 'cover-avatar-left',
	},
	{
		id: 'x-avatar',
		label: 'Profile DP',
		category: 'X / Twitter',
		platform: 'x',
		width: 400,
		height: 400,
		safeZone: 'circle',
	},

	// Threads
	{
		id: 'th-feed-34',
		label: 'Feed 3:4',
		category: 'Threads',
		platform: 'threads',
		width: 1080,
		height: 1440,
	},
	{
		id: 'th-vertical',
		label: 'Vertical 9:16',
		category: 'Threads',
		platform: 'threads',
		width: 1080,
		height: 1920,
		safeZone: 'reels',
	},

	// Pinterest
	{
		id: 'pin-pin',
		label: 'Pin 2:3',
		category: 'Pinterest',
		platform: 'pinterest',
		width: 1000,
		height: 1500,
	},
	{
		id: 'pin-story',
		label: 'Idea Pin 9:16',
		category: 'Pinterest',
		platform: 'pinterest',
		width: 1080,
		height: 1920,
		safeZone: 'tiktok',
	},

	// Facebook
	{
		id: 'fb-post',
		label: 'Post / Link',
		category: 'Facebook',
		platform: 'facebook',
		width: 1200,
		height: 630,
	},
	{
		id: 'fb-cover',
		label: 'Page Cover',
		category: 'Facebook',
		platform: 'facebook',
		width: 820,
		height: 312,
		safeZone: 'fb-cover',
	},
	{
		id: 'fb-story',
		label: 'Story / Reels',
		category: 'Facebook',
		platform: 'facebook',
		width: 1080,
		height: 1920,
		safeZone: 'reels',
	},

	// WhatsApp
	{
		id: 'wa-dp',
		label: 'Profile DP',
		category: 'WhatsApp',
		platform: 'whatsapp',
		width: 500,
		height: 500,
		safeZone: 'circle',
	},
	{
		id: 'wa-status',
		label: 'Status 9:16',
		category: 'WhatsApp',
		platform: 'whatsapp',
		width: 1080,
		height: 1920,
		safeZone: 'whatsapp-status',
	},

	// ID / Passport / Visa / Exam (with Target-KB rules + forced JPEG)
	...ID_VISA_PRESETS,

	// Standard
	{ id: 'hd', label: 'HD', category: 'Standard', platform: 'standard', width: 1280, height: 720 },
	{
		id: 'fhd',
		label: 'Full HD',
		category: 'Standard',
		platform: 'standard',
		width: 1920,
		height: 1080,
	},
	{
		id: '2k',
		label: '2K',
		category: 'Standard',
		platform: 'standard',
		width: 2560,
		height: 1440,
	},
	{
		id: '4k',
		label: '4K UHD',
		category: 'Standard',
		platform: 'standard',
		width: 3840,
		height: 2160,
	},

	// Web
	{ id: 'favicon', label: 'Favicon', category: 'Web', platform: 'web', width: 32, height: 32 },
	{
		id: 'og-image',
		label: 'OG Image',
		category: 'Web',
		platform: 'web',
		width: 1200,
		height: 630,
	},
	{
		id: 'icon-192',
		label: 'PWA Icon',
		category: 'Web',
		platform: 'web',
		width: 192,
		height: 192,
	},
	{
		id: 'icon-512',
		label: 'PWA Splash',
		category: 'Web',
		platform: 'web',
		width: 512,
		height: 512,
	},
];

export const PLATFORM_PACKS: PlatformPack[] = [
	{
		id: 'ig-creator',
		label: 'IG Creator',
		description: 'Grid 3:4, Feed 4:5, Reels/Story, DP, Threads',
		presetIds: ['ig-feed-34', 'ig-feed-45', 'ig-story', 'ig-avatar', 'th-feed-34'],
	},
	{
		id: 'short-form',
		label: 'Short-Form Video',
		description: 'Reels, TikTok, YT Shorts, Pinterest Idea Pin',
		presetIds: ['ig-story', 'tt-vertical', 'yt-shorts', 'pin-story'],
	},
	{
		id: 'youtube-creator',
		label: 'YouTube Creator',
		description: 'Thumbnail (≤2 MB), Banner (≤6 MB), Shorts',
		presetIds: ['yt-thumb', 'yt-banner', 'yt-shorts'],
	},
	{
		id: 'cross-platform',
		label: 'Cross-Platform',
		description: '8 creator formats across IG, TT, YT, X, LI, Pin',
		presetIds: [
			'ig-feed-34',
			'ig-feed-45',
			'ig-story',
			'tt-vertical',
			'yt-thumb',
			'tw-post',
			'li-post-45',
			'pin-pin',
		],
	},
	{
		id: 'branding-kit',
		label: 'Social Branding Kit',
		description: 'DPs and banners for IG, X, LI, FB, and YouTube',
		presetIds: ['ig-avatar', 'x-avatar', 'tw-header', 'li-cover', 'fb-cover', 'yt-banner'],
	},
];

export const CAROUSEL_PRESET_IDS: readonly string[] = [
	'ig-feed-34',
	'ig-feed-45',
	'ig-post',
	'li-post-45',
	'tt-vertical',
];

export function findPreset(presetId: string): ResizePreset | undefined {
	return RESIZE_PRESETS.find((p) => p.id === presetId);
}

export function findPack(packId: string): PlatformPack | undefined {
	return PLATFORM_PACKS.find((p) => p.id === packId);
}

export function resolvePackPresets(packId: string, customIds: readonly string[]): ResizePreset[] {
	const ids =
		packId === 'custom'
			? customIds
			: (findPack(packId)?.presetIds ?? PLATFORM_PACKS[0]!.presetIds);
	const out: ResizePreset[] = [];
	const seen = new Set<string>();
	for (const id of ids) {
		if (seen.has(id)) continue;
		const preset = findPreset(id);
		if (preset) {
			seen.add(id);
			out.push(preset);
		}
	}
	return out;
}
