import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import { DiagnosticsShortcut } from '@/components/DiagnosticsShortcut';
import { BASE_PATH, SITE_URL } from '@/lib/siteUrl';
import './globals.css';

const outfit = localFont({
	src: './fonts/outfit-latin.woff2',
	variable: '--font-outfit',
	weight: '100 900',
	display: 'swap',
});

const firaCode = localFont({
	src: './fonts/fira-code-latin.woff2',
	variable: '--font-fira-code',
	weight: '300 700',
	display: 'swap',
	preload: false,
});

const siteUrl = SITE_URL;
const basePath = BASE_PATH;

export const viewport: Viewport = {
	themeColor: '#a8573e',
	width: 'device-width',
	initialScale: 1,
	viewportFit: 'cover',
};

export const metadata: Metadata = {
	title: {
		default: 'PicEdit - Free Online Image Tools',
		template: '%s | PicEdit',
	},
	description:
		'Free online image editing tools. Remove backgrounds with AI, compress images, resize, and convert formats. 100% private - all processing happens in your browser.',
	keywords: [
		'background remover',
		'remove background',
		'image editor',
		'online image tools',
		'compress image',
		'resize image',
		'convert image',
		'free image editor',
		'AI background removal',
		'no watermark',
		'privacy',
		'browser-based',
	],
	authors: [{ name: 'AriajSarkar', url: 'https://github.com/AriajSarkar' }],
	creator: 'AriajSarkar',
	publisher: 'AriajSarkar',
	metadataBase: new URL(siteUrl),

	// Open Graph - for Facebook, LinkedIn, Discord, etc.
	openGraph: {
		type: 'website',
		locale: 'en_US',
		url: siteUrl,
		siteName: 'PicEdit',
		title: 'PicEdit - Free Online Image Tools',
		description:
			'Remove backgrounds with AI, compress, resize, and convert images. Free, private, no watermarks. All processing in your browser.',
		images: [
			{
				url: `${siteUrl}/og-image.png`,
				width: 1200,
				height: 630,
				alt: 'PicEdit - Free Online Image Tools',
			},
		],
	},

	// Twitter Card
	twitter: {
		card: 'summary_large_image',
		title: 'PicEdit - Free Online Image Tools',
		description:
			'Remove backgrounds with AI, compress, resize, and convert images. Free, private, no watermarks.',
		images: [`${siteUrl}/og-image.png`],
		creator: '@AriajSarkar',
	},

	// Robots
	robots: {
		index: true,
		follow: true,
		googleBot: {
			index: true,
			follow: true,
			'max-video-preview': -1,
			'max-image-preview': 'large',
			'max-snippet': -1,
		},
	},

	// Icons — raster PNGs + SVG for favicon, Chrome WebAPK, and Apple Touch
	icons: {
		icon: [
			{ url: `${basePath}/icon.svg`, type: 'image/svg+xml' },
			{ url: `${basePath}/icons/icon-192.png`, sizes: '192x192', type: 'image/png' },
			{ url: `${basePath}/icons/icon-512.png`, sizes: '512x512', type: 'image/png' },
		],
		shortcut: `${basePath}/icons/icon-192.png`,
		apple: [
			{
				url: `${basePath}/icons/apple-touch-icon.png`,
				sizes: '180x180',
				type: 'image/png',
			},
		],
	},

	// Manifest for PWA
	manifest: `${basePath}/manifest.json`,

	// Verification (add your own IDs later)
	// verification: {
	//   google: "your-google-verification-code",
	//   yandex: "your-yandex-verification-code",
	// },
};

export default function RootLayout({
	children,
}: Readonly<{
	children: React.ReactNode;
}>) {
	return (
		<html lang="en">
			<head>
				{/* JSON-LD Structured Data for SEO */}
				<script
					type="application/ld+json"
					// oxlint-disable-next-line react/no-danger
					dangerouslySetInnerHTML={{
						__html: JSON.stringify({
							'@context': 'https://schema.org',
							'@type': 'WebApplication',
							name: 'PicEdit',
							description:
								'Free online image editing tools. Remove backgrounds with AI, compress images, resize, and convert formats.',
							url: siteUrl,
							applicationCategory: 'DesignApplication',
							operatingSystem: 'Any',
							offers: {
								'@type': 'Offer',
								price: '0',
								priceCurrency: 'USD',
							},
							author: {
								'@type': 'Person',
								name: 'AriajSarkar',
								url: 'https://github.com/AriajSarkar',
							},
							featureList: [
								'AI Background Removal',
								'Image Compression',
								'Image Resizing',
								'Format Conversion',
								'100% Browser-based',
								'No Watermarks',
								'Free to Use',
							],
						}),
					}}
				/>
				{/* Enable Cross-Origin Isolation for WASM threads */}
				<script src={`${basePath}/coi-serviceworker.js`} async></script>
			</head>
			<body className={`${outfit.variable} ${firaCode.variable} antialiased`}>
				{children}
				<DiagnosticsShortcut />
			</body>
		</html>
	);
}
