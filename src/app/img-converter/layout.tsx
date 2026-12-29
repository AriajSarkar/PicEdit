import type { Metadata } from 'next';

export const metadata: Metadata = {
	title: 'Format Converter & PDF Maker — PicEdit',
	description:
		'Convert images between JPEG, PNG, WebP, AVIF, BMP, TIFF, ICO, and PDF. Merge and reorder images into shareable PDFs, trace images to SVG, and share directly from your device. Free, private, no uploads.',
	openGraph: {
		title: 'Format Converter & PDF Maker — PicEdit',
		description:
			'Convert images, merge and reorder pages into PDFs, trace to SVG, and share directly. Free, private, no uploads.',
	},
	twitter: {
		title: 'Format Converter & PDF Maker — PicEdit',
		description:
			'Convert images, merge and reorder pages into PDFs, trace to SVG, and share directly. Free, private, no uploads.',
	},
};

export default function ImgConverterLayout({ children }: { children: React.ReactNode }) {
	return children;
}
