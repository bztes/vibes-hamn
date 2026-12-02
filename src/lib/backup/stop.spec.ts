import { describe, expect, it } from 'vitest';
import { isDatabaseImage } from './stop';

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
