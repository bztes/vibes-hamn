import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { isDatabaseImage, startScript, stopScript } from './stop';

describe('scripts', () => {
	it('are valid sh', () => {
		for (const script of [stopScript("/opt/it's"), startScript("/opt/it's")]) {
			expect(() => execFileSync('sh', ['-n'], { input: script })).not.toThrow();
		}
	});

	it('stop the project and start it like a deploy', () => {
		expect(stopScript('/opt/app')).toContain("docker-compose --project-directory '/opt/app' stop");
		expect(startScript('/opt/app')).toContain(
			"docker-compose --project-directory '/opt/app' up -d --remove-orphans"
		);
	});
});

describe('databases', () => {
	it('are detected by image', () => {
		expect(isDatabaseImage('postgres:17-alpine')).toBe(true);
		expect(isDatabaseImage('docker.io/library/mariadb')).toBe(true);
		expect(isDatabaseImage('ghcr.io/me/redis@sha256:abc')).toBe(true);
		expect(isDatabaseImage('timescale/timescaledb-ha:pg17')).toBe(true);
		expect(isDatabaseImage('ghcr.io/me/app:1')).toBe(false);
		expect(isDatabaseImage('postgres-exporter')).toBe(false);
		expect(isDatabaseImage(null)).toBe(false);
	});
});
