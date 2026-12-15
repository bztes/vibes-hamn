import { describe, expect, it, vi } from 'vitest';

vi.mock('$app/server', () => ({ getRequestEvent: () => ({}) }));
vi.mock('./db', () => ({ db: {} }));

const { safeNext } = await import('./auth');

describe('safeNext', () => {
	it('keeps paths of this app', () => {
		expect(safeNext('/projects/a?tab=logs')).toBe('/projects/a?tab=logs');
	});

	it.each([null, undefined, '', 'https://evil.test', '//evil.test', '/\\evil.test', 'projects'])(
		'falls back to / for %s',
		(to) => {
			expect(safeNext(to)).toBe('/');
		}
	);
});
