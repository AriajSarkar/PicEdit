export const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH || '';

/**
 * Resolve the canonical origin for the active build target:
 * - GitHub Pages (`PAGES_BASE_PATH=/PicEdit`) -> `https://ariajsarkar.github.io/PicEdit`
 * - Vercel / root deploy (`PAGES_BASE_PATH` unset) -> `https://piceditbyajs.vercel.app`
 * - Custom deploy -> `NEXT_PUBLIC_SITE_URL` override
 */
export const SITE_URL =
	process.env.NEXT_PUBLIC_SITE_URL ||
	(BASE_PATH ? `https://ariajsarkar.github.io${BASE_PATH}` : 'https://piceditbyajs.vercel.app');
