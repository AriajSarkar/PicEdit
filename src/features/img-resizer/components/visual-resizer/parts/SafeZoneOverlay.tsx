'use client';

import { memo } from 'react';
import type { SafeZoneType } from '@/features/img-resizer/types';

interface SafeZoneOverlayProps {
	zone: SafeZoneType;
	width: number;
	height: number;
}

/**
 * Pure SVG/CSS translucent safe-zone overlay (never baked into exported pixels).
 */
export const SafeZoneOverlay = memo(function SafeZoneOverlay({
	zone,
	width,
	height,
}: SafeZoneOverlayProps) {
	if (zone === 'none' || width <= 40 || height <= 40) return null;

	if (zone === 'circle') {
		return (
			<svg
				className="pointer-events-none absolute inset-0 h-full w-full"
				viewBox="0 0 100 100"
				preserveAspectRatio="none"
				aria-hidden="true"
			>
				<defs>
					<mask id="picedit-circle-dp">
						<rect width="100" height="100" fill="white" />
						<circle cx="50" cy="50" r="46" fill="black" />
					</mask>
				</defs>
				<rect
					width="100"
					height="100"
					fill="rgba(9,9,11,0.55)"
					mask="url(#picedit-circle-dp)"
				/>
				<circle
					cx="50"
					cy="50"
					r="46"
					fill="none"
					stroke="var(--accent-text)"
					strokeWidth="0.6"
					strokeDasharray="2 2"
				/>
			</svg>
		);
	}

	if (zone === 'reels' || zone === 'tiktok' || zone === 'shorts' || zone === 'story') {
		const topPct = zone === 'tiktok' ? 10 : zone === 'shorts' ? 10 : 13;
		const bottomPct = zone === 'shorts' ? 25 : zone === 'story' ? 17 : 21;
		const rightPct = zone === 'story' ? 0 : 13;
		return (
			<div className="pointer-events-none absolute inset-0" aria-hidden="true">
				<div
					className="absolute inset-x-0 top-0 bg-black/45"
					style={{ height: `${topPct}%` }}
				/>
				<div
					className="absolute inset-x-0 bottom-0 bg-black/50"
					style={{ height: `${bottomPct}%` }}
				/>
				{rightPct > 0 && (
					<div
						className="absolute right-0 flex flex-col items-center justify-end gap-2 bg-black/35 pb-2"
						style={{
							top: `${topPct}%`,
							bottom: `${bottomPct}%`,
							width: `${rightPct}%`,
						}}
					>
						<span className="h-2.5 w-2.5 rounded-full border border-white/55" />
						<span className="h-2.5 w-2.5 rounded-full border border-white/55" />
						<span className="h-2.5 w-2.5 rounded-full border border-white/55" />
					</div>
				)}
				{zone === 'reels' && (
					<div
						className="border-accent-text/75 absolute inset-x-0 border-y border-dashed"
						style={{ top: '12.5%', bottom: '12.5%' }}
					>
						<span className="text-accent-text absolute top-1 left-1.5 rounded bg-black/65 px-1 py-0.5 font-mono text-[9px]">
							3:4 Grid Cover Safe
						</span>
					</div>
				)}
				<div
					className="absolute border border-white/35"
					style={{
						top: `${topPct}%`,
						bottom: `${bottomPct}%`,
						left: '4%',
						right: `${rightPct + 2}%`,
					}}
				/>
			</div>
		);
	}

	if (zone === 'whatsapp-status') {
		return (
			<div className="pointer-events-none absolute inset-0" aria-hidden="true">
				<div className="absolute inset-x-0 top-0 h-[8.5%] bg-black/45" />
				<div className="absolute inset-x-0 bottom-0 flex h-[13.5%] items-center justify-center bg-black/50">
					<span className="rounded-full border border-white/35 px-3 py-0.5 text-[9px] text-white/75">
						Reply bar
					</span>
				</div>
			</div>
		);
	}

	if (zone === 'ig-grid-34') {
		return (
			<div className="pointer-events-none absolute inset-0" aria-hidden="true">
				<div className="border-accent-text/50 absolute inset-[2%] rounded-xs border border-dashed" />
				<span className="text-accent-text absolute top-1.5 left-1.5 rounded bg-black/65 px-1 py-0.5 font-mono text-[9px]">
					3:4 Feed Safe
				</span>
			</div>
		);
	}

	if (zone === 'yt-banner') {
		return (
			<div className="pointer-events-none absolute inset-0" aria-hidden="true">
				<div
					className="border-y border-white/45 bg-black/30"
					style={{ position: 'absolute', left: 0, right: 0, top: 0, height: '35.3%' }}
				/>
				<div
					className="border-y border-white/45 bg-black/30"
					style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '35.3%' }}
				/>
				<div
					className="border-accent-text absolute border border-dashed"
					style={{
						left: '19.8%',
						right: '19.8%',
						top: '35.3%',
						bottom: '35.3%',
					}}
				>
					<span className="text-accent-text absolute top-0.5 left-1 rounded bg-black/70 px-1 font-mono text-[9px]">
						All devices 1546×423
					</span>
				</div>
			</div>
		);
	}

	if (zone === 'yt-thumb') {
		return (
			<div className="pointer-events-none absolute inset-0" aria-hidden="true">
				<div
					className="absolute right-[3%] bottom-[4%] flex items-center justify-center rounded bg-black/80 px-1.5 py-0.5 font-mono text-[9px] text-white/90"
					style={{ width: '15.6%', height: '9%' }}
				>
					12:34
				</div>
			</div>
		);
	}

	if (zone === 'cover-avatar-left' || zone === 'fb-cover') {
		return (
			<div className="pointer-events-none absolute inset-0" aria-hidden="true">
				{zone === 'fb-cover' && (
					<div
						className="border-accent-text/70 absolute inset-y-0 border-x border-dashed"
						style={{ left: '11%', right: '11%' }}
					>
						<span className="text-accent-text absolute top-1 left-1 rounded bg-black/65 px-1 font-mono text-[9px]">
							Mobile safe
						</span>
					</div>
				)}
				<div
					className="absolute bottom-[4%] left-[4%] aspect-square rounded-full border border-dashed border-white/75 bg-black/55"
					style={{ width: zone === 'fb-cover' ? '16%' : '18%' }}
				/>
			</div>
		);
	}

	// Passport / ID / Visa oval + eye-line proportion guides
	const spec =
		zone === 'passport-us'
			? { label: 'US: Head 50–69% · Eyes 56–69% from bottom', eyeY: 38, topY: 16, chinY: 75 }
			: zone === 'passport-in'
				? { label: 'India: Face 80–85% · Plain white bg', eyeY: 36, topY: 8, chinY: 88 }
				: zone === 'passport-cn'
					? {
							label: 'China COVA: Ears visible · 40–120 KB',
							eyeY: 38,
							topY: 12,
							chinY: 82,
						}
					: zone === 'passport-uk'
						? {
								label: 'UK: Plain light-grey/cream bg · 50 KB+',
								eyeY: 39,
								topY: 13,
								chinY: 78,
							}
						: zone === 'passport-ca'
							? {
									label: 'Canada: Plain white bg · 200 KB–5 MB',
									eyeY: 38,
									topY: 14,
									chinY: 77,
								}
							: {
									label: 'ICAO: Face 70–80% · Neutral expression',
									eyeY: 38,
									topY: 12,
									chinY: 83,
								};

	return (
		<div className="pointer-events-none absolute inset-0" aria-hidden="true">
			<svg className="h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
				<ellipse
					cx="50"
					cy={(spec.topY + spec.chinY) / 2}
					rx="26"
					ry={(spec.chinY - spec.topY) / 2}
					fill="none"
					stroke="var(--accent-text)"
					strokeWidth="0.65"
					strokeDasharray="2 1.5"
				/>
				<line
					x1="8"
					y1={spec.eyeY}
					x2="92"
					y2={spec.eyeY}
					stroke="rgba(255,255,255,0.65)"
					strokeWidth="0.4"
					strokeDasharray="1.5 1.5"
				/>
				<line
					x1="15"
					y1={spec.topY}
					x2="85"
					y2={spec.topY}
					stroke="rgba(255,255,255,0.4)"
					strokeWidth="0.35"
				/>
				<line
					x1="15"
					y1={spec.chinY}
					x2="85"
					y2={spec.chinY}
					stroke="rgba(255,255,255,0.4)"
					strokeWidth="0.35"
				/>
			</svg>
			<span className="text-foreground absolute bottom-1.5 left-1/2 -translate-x-1/2 rounded bg-black/70 px-1.5 py-0.5 font-mono text-[9px] whitespace-nowrap">
				{spec.label}
			</span>
		</div>
	);
});
