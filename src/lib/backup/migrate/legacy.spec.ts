import { describe, expect, it } from 'vitest';
import type { ResticSettings } from '../restic';
import { convertSettings, legacyCalendar, matchSchedule, withoutLegacyHooks } from './legacy';
import { readProfiles } from './profiles';

describe('legacy hooks', () => {
	const settingsOf = (extra: Partial<ResticSettings> = {}): ResticSettings => ({
		schedule: '',
		exclude: [],
		excludeVolumes: [],
		beforeUpdate: false,
		repositories: ['default'],
		stop: false,
		...extra
	});

	it('stops projects with legacy hooks and backs up their database volumes again', () => {
		const compose = {
			services: {
				db: { image: 'postgres:17', volumes: ['data:/var/lib/postgresql/data'] },
				cache: { image: 'redis', volumes: ['cache:/data'] },
				app: { image: 'ghcr.io/me/app', volumes: ['uploads:/uploads'] }
			},
			volumes: { data: null, cache: { name: 'shared-cache' }, uploads: {} }
		};
		const settings = settingsOf({
			excludeVolumes: ['myapp_data', 'shared-cache', 'myapp_uploads']
		});
		expect(withoutLegacyHooks(settings, ['db', 'cache', 'app'], compose, 'myapp')).toEqual({
			...settings,
			excludeVolumes: ['myapp_uploads'],
			stop: true
		});
		expect(withoutLegacyHooks(settings, ['app'], compose, 'myapp')).toBe(settings);
	});
});

describe('schedules of older versions', () => {
	const schedules = [
		{ name: 'daily', calendar: '*-*-* 02:00' },
		{ name: 'nightly', calendar: '02:00' }
	];
	it('matches a keyword by name and a calendar by expression', () => {
		expect(matchSchedule('Daily', schedules)).toBe('daily');
		expect(matchSchedule('02:00', schedules)).toBe('nightly');
		expect(matchSchedule('weekly', schedules)).toBeNull();
		expect(matchSchedule('Sun 04:00', schedules)).toBeNull();
		expect(matchSchedule('whenever', schedules)).toBe('');
	});
});

describe('settings of older versions', () => {
	const project = (config: Record<string, unknown>) => ({
		config,
		compose: {
			services: { db: { image: 'postgres:17', volumes: ['data:/data'] } },
			volumes: { data: null }
		},
		composeName: 'app'
	});

	it('finds the calendar of older versions', () => {
		expect(legacyCalendar({ schedule: 'Sun 04:00' })).toBe('Sun 04:00');
		expect(legacyCalendar({ 'schedule-name': 'nightly', schedule: 'x' })).toBeNull();
		expect(legacyCalendar({})).toBeNull();
	});

	it('converts calendars, services and hooks', () => {
		const schedules = [{ name: 'nightly', calendar: '02:00' }];
		expect(convertSettings(project({ restic: { 'schedule-name': 'nightly' } }), schedules)).toBe(
			undefined
		);
		expect(convertSettings(project({ restic: { schedule: '02:00' } }), schedules)?.schedule).toBe(
			'nightly'
		);
		expect(
			convertSettings(project({ restic: { schedule: 'Sun 04:00' } }), schedules)?.schedule
		).toBe('schedule1');
		expect(convertSettings(project({ restic: { schedule: 'daily' } }), schedules)?.schedule).toBe(
			'daily'
		);
		expect(schedules.map((s) => s.name)).toEqual(['nightly', 'schedule1', 'daily']);
		expect(
			convertSettings(project({ restic: { services: { db: 'stop' } } }), schedules)?.stop
		).toBe(true);
		expect(
			convertSettings(
				project({ restic: { 'exclude-volumes': ['app_data'] }, 'restic-hooks': { db: {} } }),
				schedules
			)
		).toMatchObject({ excludeVolumes: [], stop: true });
		// hooks without backups: only removed
		expect(convertSettings(project({ 'restic-hooks': { db: {} } }), schedules)).toBeNull();
	});
});

describe('migration', () => {
	it('reads the repositories of an old profiles.yaml', () => {
		const text = `version: "1"
includes:
  - projects.yaml
default:
  repository: "/srv/backups/restic"
  password-file: password
  initialize: true
  retention:
    after-backup: true
    keep-daily: 7
    keep-weekly: 4
    keep-monthly: 6
prune:
  inherit: default
  prune:
    schedule: "Sun 04:00"
offsite:
  repository: rest:https://b.dev/
  password-file: password-offsite
  env:
    restic_rest_username: nico
project-app:
  inherit: default
`;
		expect(readProfiles(text)).toEqual([
			{
				name: 'default',
				repository: '/srv/backups/restic',
				passwordFile: 'password',
				env: {},
				retention: { keepDaily: 7, keepWeekly: 4, keepMonthly: 6 },
				pruneSchedule: 'Sun 04:00'
			},
			{
				name: 'offsite',
				repository: 'rest:https://b.dev/',
				passwordFile: 'password-offsite',
				env: { RESTIC_REST_USERNAME: 'nico' },
				retention: null,
				pruneSchedule: ''
			}
		]);
		expect(() => readProfiles('a: [')).toThrow(/invalid/);
	});
});
