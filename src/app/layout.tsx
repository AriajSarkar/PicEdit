import type { Metadata, Viewport } from 'next';
import { Outfit, Fira_Code } from 'next/font/google';
import { DiagnosticsShortcut } from '@/components/DiagnosticsShortcut';
import './globals.css';

const outfit = Outfit({
	variable: '--font-outfit',
	subsets: ['latin'],
	weight: ['400', '500', '600', '700'],
	display: 'swap',
});

const firaCode = Fira_Code({
	variable: '--font-fira-code',
	subsets: ['latin'],
	weight: ['400', '500'],
	display: 'swap',
});

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';
const siteUrl =
	process.env.NEXT_PUBLIC_SITE_URL ||
	(basePath ? `https://ariajsarkar.github.io${basePath}` : 'https://piceditbyajs.vercel.app');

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
