import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import {
	defaultModes,
	freezeScript,
	isDatabaseImage,
	readServiceModes,
	resumeScript
} from './freeze';

describe('scripts', () => {
	it('are valid sh', () => {
		for (const script of [
			freezeScript("it's", 'myapp', { db: 'stop', cache: 'pause' }),
			resumeScript("it's")
		]) {
			expect(() => execFileSync('sh', ['-n'], { input: script })).not.toThrow();
		}
	});

	it('contain no go template actions, resticprofile would evaluate them', () => {
		for (const script of [
			freezeScript('app', 'myapp', { db: 'stop', cache: 'pause' }),
			resumeScript('app')
		]) {
			expect(script).not.toMatch(/\{\{|\}\}/);
		}
	});
});

describe('service modes', () => {
	it('reads only valid modes', () => {
		expect(readServiceModes({ db: 'stop', cache: 'pause', app: 'none', x: 1 })).toEqual({
			db: 'stop',
			cache: 'pause'
		});
		expect(readServiceModes(null)).toEqual({});
		expect(readServiceModes(['stop'])).toEqual({});
	});

	it('detects databases by image', () => {
		expect(isDatabaseImage('postgres:17-alpine')).toBe(true);
		expect(isDatabaseImage('docker.io/library/mariadb')).toBe(true);
		expect(isDatabaseImage('ghcr.io/me/redis@sha256:abc')).toBe(true);
		expect(isDatabaseImage('timescale/timescaledb-ha:pg17')).toBe(true);
		expect(isDatabaseImage('ghcr.io/me/app:1')).toBe(false);
		expect(isDatabaseImage('postgres-exporter')).toBe(false);
		expect(isDatabaseImage(null)).toBe(false);
	});

	it('stops the databases by default', () => {
		const services = [
			{ name: 'app', image: 'ghcr.io/me/app:1' },
			{ name: 'db', image: 'postgres:17' },
			{ name: 'build', image: null }
		];
		expect(defaultModes(services)).toEqual({ db: 'stop' });
	});
});
