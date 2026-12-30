// ═══════════════════════════════════════════════════════════════════
// PicEdit — Strict Allowlist SVG XSS Sanitizer
//
// Uses DOMParser ('image/svg+xml') when available to rebuild an allowlisted
// SVG tree from scratch. Falls back to a pure structural sanitizer in
// non-DOM environments (e.g. unit tests, workers).
// ═══════════════════════════════════════════════════════════════════

const SVG_NS = 'http://www.w3.org/2000/svg';

const ALLOWED_TAGS = new Set([
	'svg',
	'g',
	'path',
	'rect',
	'circle',
	'ellipse',
	'line',
	'polyline',
	'polygon',
	'defs',
	'clippath',
	'lineargradient',
	'radialgradient',
	'stop',
	'title',
	'desc',
]);

const ALLOWED_ATTRS = new Set([
	'xmlns',
	'viewbox',
	'width',
	'height',
	'preserveaspectratio',
	'version',
	'id',
	'd',
	'x',
	'y',
	'x1',
	'y1',
	'x2',
	'y2',
	'cx',
	'cy',
	'r',
	'rx',
	'ry',
	'points',
	'transform',
	'fill',
	'fill-opacity',
	'fill-rule',
	'stroke',
	'stroke-width',
	'stroke-opacity',
	'stroke-linecap',
	'stroke-linejoin',
	'stroke-miterlimit',
	'stroke-dasharray',
	'stroke-dashoffset',
	'opacity',
	'clip-path',
	'clip-rule',
	'offset',
	'stop-color',
	'stop-opacity',
	'gradientunits',
	'gradienttransform',
	'spreadmethod',
	'href',
	'xlink:href',
]);

const CANONICAL_TAG_NAMES = new Map<string, string>([
	['clippath', 'clipPath'],
	['lineargradient', 'linearGradient'],
	['radialgradient', 'radialGradient'],
]);

const CANONICAL_ATTR_NAMES = new Map<string, string>([
	['viewbox', 'viewBox'],
	['preserveaspectratio', 'preserveAspectRatio'],
	['gradientunits', 'gradientUnits'],
	['gradienttransform', 'gradientTransform'],
	['spreadmethod', 'spreadMethod'],
]);

const FORBIDDEN_TAG_RE =
	/<(script|foreignObject|iframe|embed|object|style|image|animate\w*|set)\b[^>]*>[\s\S]*?<\/\1\s*>|<(script|foreignObject|iframe|embed|object|style|image|animate\w*|set)\b[^>]*\/?>/gi;
const DOCTYPE_ENTITY_RE = /<!DOCTYPE\b[\s\S]*?(?:\[[\s\S]*?\]\s*)?>|<!ENTITY\b[^>]*>/gi;
const UNSAFE_URL_RE = /(?:javascript|vbscript|data)\s*:/i;

function isSafeAttribute(name: string, value: string): boolean {
	const lower = name.toLowerCase();
	if (lower.startsWith('on')) return false;
	if (!ALLOWED_ATTRS.has(lower)) return false;

	const trimmed = value.trim();
	if (lower === 'href' || lower === 'xlink:href') {
		return trimmed.startsWith('#');
	}
	if (UNSAFE_URL_RE.test(trimmed)) return false;
	if (/url\s*\(/i.test(trimmed)) {
		const urlMatches = trimmed.match(/url\s*\(\s*([^)]*)\s*\)/gi) ?? [];
		for (const match of urlMatches) {
			const inner = match
				.replace(/^url\s*\(/i, '')
				.replace(/\)$/, '')
				.trim()
				.replace(/^['"]|['"]$/g, '');
			if (!inner.startsWith('#')) return false;
		}
	}
	return true;
}

function stripPrologAndDoctypes(raw: string): string {
	return raw
		.replace(/^\uFEFF/, '')
		.replace(DOCTYPE_ENTITY_RE, '')
		.replace(/<!--[\s\S]*?-->/g, '');
}

function cloneAllowedElement(source: Element, doc: XMLDocument): Element | null {
	const tagLower = source.localName.toLowerCase();
	if (!ALLOWED_TAGS.has(tagLower)) return null;

	const canonicalTag = CANONICAL_TAG_NAMES.get(tagLower) ?? tagLower;
	const target = doc.createElementNS(SVG_NS, canonicalTag);

	for (const attr of Array.from(source.attributes)) {
		const lower = attr.name.toLowerCase();
		if (lower === 'xmlns' || lower === 'xmlns:xlink') continue;
		if (!isSafeAttribute(lower, attr.value)) continue;
		const canonicalAttr = CANONICAL_ATTR_NAMES.get(lower) ?? attr.name;
		target.setAttribute(canonicalAttr, attr.value);
	}

	if (tagLower === 'svg') {
		target.setAttribute('xmlns', SVG_NS);
	}

	for (const child of Array.from(source.childNodes)) {
		if (child.nodeType === 1) {
			const sanitizedChild = cloneAllowedElement(child as Element, doc);
			if (sanitizedChild) target.appendChild(sanitizedChild);
		} else if (child.nodeType === 3 && (tagLower === 'title' || tagLower === 'desc')) {
			target.appendChild(doc.createTextNode(child.textContent ?? ''));
		}
	}

	return target;
}

function sanitizeSvgFallback(cleaned: string): string {
	// Remove forbidden element blocks repeatedly to catch nested obfuscation.
	let working = cleaned;
	let prev = '';
	while (working !== prev) {
		prev = working;
		working = working.replace(FORBIDDEN_TAG_RE, '');
	}

	// Find root <svg ...>...</svg> block.
	const svgStart = working.search(/<svg\b/i);
	if (svgStart < 0) return '';
	working = working.slice(svgStart);

	// Filter tags and attributes through the strict allowlist.
	const tokenRe = /<\/?([a-zA-Z][\w:-]*)((?:\s+[^>"']*(?:"[^"]*"|'[^']*')?)*)\s*(\/?)>/g;
	const attrRe = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;

	const out: string[] = [];
	const tagStack: string[] = [];
	let match: RegExpExecArray | null;

	while ((match = tokenRe.exec(working)) !== null) {
		const rawToken = match[0];
		const isClose = rawToken.startsWith('</');
		const rawTag = match[1] ?? '';
		const tagLower = rawTag.toLowerCase();
		const attrStr = match[2] ?? '';
		const selfClose = match[3] === '/';

		if (!ALLOWED_TAGS.has(tagLower)) continue;
		const canonicalTag = CANONICAL_TAG_NAMES.get(tagLower) ?? tagLower;

		if (isClose) {
			if (tagStack[tagStack.length - 1] === canonicalTag) {
				tagStack.pop();
				out.push(`</${canonicalTag}>`);
			}
			continue;
		}

		const safeAttrs: string[] = [];
		let attrMatch: RegExpExecArray | null;
		attrRe.lastIndex = 0;

		while ((attrMatch = attrRe.exec(attrStr)) !== null) {
			const name = attrMatch[1] ?? '';
			const value = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? '';
			const lower = name.toLowerCase();
			if (lower === 'xmlns' || lower === 'xmlns:xlink') continue;
			if (!isSafeAttribute(lower, value)) continue;
			const canonicalAttr = CANONICAL_ATTR_NAMES.get(lower) ?? name;
			const escaped = value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
			safeAttrs.push(`${canonicalAttr}="${escaped}"`);
		}

		if (tagLower === 'svg') {
			safeAttrs.unshift(`xmlns="${SVG_NS}"`);
		}

		const attrSuffix = safeAttrs.length > 0 ? ` ${safeAttrs.join(' ')}` : '';
		out.push(`<${canonicalTag}${attrSuffix}${selfClose ? '/>' : '>'}`);
		if (!selfClose) {
			tagStack.push(canonicalTag);
		}
	}

	while (tagStack.length > 0) {
		out.push(`</${tagStack.pop()}>`);
	}

	const result = out.join('');
	return result.toLowerCase().includes('<svg') ? result : '';
}

/**
 * Sanitize raw SVG markup using a strict tag/attribute allowlist.
 * Returns an empty string if input is empty or cannot be parsed safely.
 */
export function sanitizeSvg(rawSvg: string): string {
	if (!rawSvg || typeof rawSvg !== 'string') return '';
	const cleaned = stripPrologAndDoctypes(rawSvg).trim();
	if (!cleaned) return '';

	if (typeof DOMParser === 'function' && typeof XMLSerializer === 'function') {
		try {
			const parser = new DOMParser();
			const parsed = parser.parseFromString(cleaned, 'image/svg+xml');
			if (parsed.querySelector('parsererror')) {
				return '';
			}
			const root = parsed.documentElement;
			if (!root || root.localName.toLowerCase() !== 'svg') {
				return '';
			}
			const cleanDoc = parsed.implementation.createDocument(SVG_NS, 'svg', null);
			const rebuilt = cloneAllowedElement(root, cleanDoc);
			if (!rebuilt) return '';
			cleanDoc.replaceChild(rebuilt, cleanDoc.documentElement);
			return new XMLSerializer().serializeToString(cleanDoc.documentElement);
		} catch {
			return '';
		}
	}

	return sanitizeSvgFallback(cleaned);
}

/** Quick safety check for untrusted SVG strings prior to rendering or download. */
export function isSafeSvgMarkup(rawSvg: string): boolean {
	if (!rawSvg || typeof rawSvg !== 'string') return false;
	if (DOCTYPE_ENTITY_RE.test(rawSvg)) {
		DOCTYPE_ENTITY_RE.lastIndex = 0;
		return false;
	}
	DOCTYPE_ENTITY_RE.lastIndex = 0;
	if (/<(script|foreignObject|iframe|embed|object|style|image|animate\w*|set)\b/i.test(rawSvg)) {
		return false;
	}
	if (/\bon[a-z]+\s*=/i.test(rawSvg)) return false;
	if (UNSAFE_URL_RE.test(rawSvg)) return false;
	if (/\b(?:xlink:)?href\s*=\s*(?:"(?!#)|'(?!#)|[^"'#\s])/i.test(rawSvg)) return false;
	return /<svg\b/i.test(rawSvg);
}
