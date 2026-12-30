import { describe, expect, test } from 'bun:test';
import { formatFilenameTemplate } from '../filenameTemplate';

describe('formatFilenameTemplate', () => {
	test('expands all common tokens and normalizes jpeg to jpg', () => {
		const out = formatFilenameTemplate(
			'{platform}/{name}-{preset}-{ratio}-{w}x{h}-{idx2}of{total}-{date}.{ext}',
			{
				originalName: 'My Vacation Photo.PNG',
				preset: 'ig-feed-34',
				platform: 'Instagram',
				width: 1080,
				height: 1440,
				index: 2,
				total: 5,
				ext: 'jpeg',
				date: '2026-12-30',
			},
		);
		expect(out).toBe(
			'instagram-my-vacation-photo-ig-feed-34-3x4-1080x1440-02of5-2026-12-30.jpg',
		);
	});

	test('sanitizes traversal chars and appends extension when missing', () => {
		const out = formatFilenameTemplate('../../{name}_{w}x{h}', {
			originalName: '../secret:file?.png',
			width: 600,
			height: 600,
			ext: 'png',
		});
		expect(out.includes('/')).toBe(false);
		expect(out.includes('..')).toBe(false);
		expect(out.endsWith('.png')).toBe(true);
	});
});
