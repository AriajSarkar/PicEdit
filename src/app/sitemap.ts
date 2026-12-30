import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/siteUrl';

export const dynamic = 'force-static';

export default function sitemap(): MetadataRoute.Sitemap {
	const base = SITE_URL.replace(/\/+$/, '');
	return [
		{ url: `${base}/`, changeFrequency: 'weekly', priority: 1.0 },
		{ url: `${base}/img-converter/`, changeFrequency: 'weekly', priority: 0.9 },
		{ url: `${base}/bg-remover/`, changeFrequency: 'weekly', priority: 0.9 },
		{ url: `${base}/img-compressor/`, changeFrequency: 'weekly', priority: 0.8 },
		{ url: `${base}/img-resizer/`, changeFrequency: 'weekly', priority: 0.8 },
	];
}
