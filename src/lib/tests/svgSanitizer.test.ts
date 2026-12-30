import { describe, expect, it } from 'bun:test';
import { isSafeSvgMarkup, sanitizeSvg } from '../svgSanitizer';

describe('svgSanitizer', () => {
	it('preserves safe traced vector geometry and enforces xmlns', () => {
		const clean =
			'<svg viewBox="0 0 100 100"><defs><linearGradient id="g"><stop offset="0%" stop-color="#fff"/></linearGradient></defs><path d="M0 0L10 10Z" fill="url(#g)"/><rect x="1" y="2" width="3" height="4" clip-path="url(#c)"/></svg>';
		const result = sanitizeSvg(clean);
		expect(result).toContain('xmlns="http://www.w3.org/2000/svg"');
		expect(result).toContain('viewBox="0 0 100 100"');
		expect(result).toContain('<path d="M0 0L10 10Z" fill="url(#g)"/>');
		expect(result).toContain('<linearGradient id="g">');
		expect(isSafeSvgMarkup(result)).toBe(true);
	});

	it('strips script, foreignObject, iframe, event handlers, external hrefs, and XXE doctypes', () => {
		const malicious = `
			<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
			<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">
				<script>alert(1)</script>
				<foreignObject width="10" height="10"><div>xss</div></foreignObject>
				<iframe src="https://evil.example"></iframe>
				<image href="https://evil.example/a.png"/>
				<path d="M0 0H10" onclick="steal()" fill="url(https://evil.example/bg)" href="javascript:alert(1)"/>
				<rect width="5" height="5" xlink:href="https://evil.example/x"/>
			</svg>
		`;
		const sanitized = sanitizeSvg(malicious);
		expect(sanitized.toLowerCase()).not.toContain('doctype');
		expect(sanitized.toLowerCase()).not.toContain('entity');
		expect(sanitized.toLowerCase()).not.toContain('<script');
		expect(sanitized.toLowerCase()).not.toContain('foreignobject');
		expect(sanitized.toLowerCase()).not.toContain('<iframe');
		expect(sanitized.toLowerCase()).not.toContain('<image');
		expect(sanitized.toLowerCase()).not.toContain('onload');
		expect(sanitized.toLowerCase()).not.toContain('onclick');
		expect(sanitized.toLowerCase()).not.toContain('javascript:');
		expect(sanitized.toLowerCase()).not.toContain('evil.example');
		expect(sanitized).toContain('<path d="M0 0H10"/>');
		expect(isSafeSvgMarkup(malicious)).toBe(false);
		expect(isSafeSvgMarkup(sanitized)).toBe(true);
	});

	it('returns empty string for non-SVG input', () => {
		expect(sanitizeSvg('')).toBe('');
		expect(sanitizeSvg('<div>hello</div>')).toBe('');
		expect(isSafeSvgMarkup('<svg><path href="#ok"/></svg>')).toBe(true);
		expect(isSafeSvgMarkup('<svg><path href="https://evil.example"/></svg>')).toBe(false);
	});
});
