import { describe, expect, it } from 'vitest';
import {
	excludeChecker,
	excludeMatcher,
	keepArgs,
	localRepository,
	parseEnv,
	parseRepository,
	parseSnapshots,
	pathParts,
	pathVolume,
	readRestic,
	repositoryNameProblem,
	repositoryProblem,
	resolveExclude,
	resticSection,
	switchEnv,
	volumePath
} from './restic';

describe('restic section', () => {
	it('writes and reads the settings', () => {
		const settings = {
			schedule: 'daily',
			exclude: ['/logs', '*.tmp'],
			excludeVolumes: ['app_cache'],
			beforeUpdate: true,
			repositories: ['default'],
			stop: true
		};
		const section = resticSection(settings);
		expect(section).toEqual({
			'schedule-name': 'daily',
			exclude: ['/logs', '*.tmp'],
			'exclude-volumes': ['app_cache'],
			'before-update': true,
			stop: true
		});
		expect(readRestic(section)).toEqual(settings);
	});

	it('an empty section is backed up with the defaults, none is not backed up', () => {
		const none = {
			schedule: '',
			exclude: [],
			excludeVolumes: [],
			beforeUpdate: false,
			repositories: ['default'],
			stop: false
		};
		expect(resticSection(none)).toEqual({});
		expect(readRestic({})).toEqual(none);
		expect(resticSection(null)).toBeNull();
		expect(readRestic(null)).toBeNull();
	});

	it('stores the repositories unless it is only the default one', () => {
		const settings = {
			schedule: '',
			exclude: [],
			excludeVolumes: [],
			beforeUpdate: false,
			repositories: ['offsite', 'default'],
			stop: false
		};
		expect(resticSection(settings)).toEqual({ repositories: ['offsite', 'default'] });
		expect(readRestic({ repositories: ['offsite', 'default'] })?.repositories).toEqual([
			'offsite',
			'default'
		]);
	});
});

describe('excludes', () => {
	it('resolves excludes relative to the project folder', () => {
		expect(
			resolveExclude('/opt/stacks/app', ['/logs/', '*.tmp', '!/logs/keep', 'cache/x'])
		).toEqual(['/opt/stacks/app/logs', '*.tmp', '!/opt/stacks/app/logs/keep', 'cache/x']);
	});

	it('matches exclude patterns like restic', () => {
		const m = (p: string) => (abs: string) => excludeMatcher(p)(pathParts(abs));
		expect(m('/opt/app/logs')('/opt/app/logs')).toBe(true);
		expect(m('/opt/app/logs')('/opt/app/logs2')).toBe(false);
		expect(m('*.tmp')('/opt/app/a/b.tmp')).toBe(true);
		expect(m('*.tmp')('/opt/app/a')).toBe(false);
		expect(m('cache/x')('/opt/app/data/cache/x')).toBe(true);
		expect(m('/opt/app/*/x')('/opt/app/a/b/x')).toBe(false);
		expect(m('/opt/app/**/x')('/opt/app/a/b/x')).toBe(true);
		expect(m('/opt/app/**/x')('/opt/app/x')).toBe(true);
		expect(m('file[0-9].log')('/a/file3.log')).toBe(true);
		expect(m('file[^0-9].log')('/a/file3.log')).toBe(false);
	});

	it('tells what excludes a path', () => {
		const dir = '/opt/stacks/app';
		expect(excludeChecker(dir, ['/logs'])('logs/a/b')).toBe('/logs');
		expect(excludeChecker(dir, ['/logs'])('log')).toBeNull();
		const tmp = excludeChecker(dir, ['*.tmp', '!/keep.tmp']);
		expect(tmp('keep.tmp')).toBeNull();
		expect(tmp('x/keep.tmp')).toBe('*.tmp');
	});
});

describe('repositories', () => {
	it('detects local repositories', () => {
		expect(localRepository('/srv/restic/')).toBe('/srv/restic');
		expect(localRepository('local:/srv/restic')).toBe('/srv/restic');
		expect(localRepository('s3:s3.amazonaws.com/bucket')).toBeNull();
		expect(localRepository('sftp:host:/srv')).toBeNull();
	});

	it('parses repositories', () => {
		expect(parseRepository('  ')).toBeNull();
		expect(parseRepository('/srv/restic')).toMatchObject({ backend: 'local', problem: null });
		expect(parseRepository('local:/srv/restic')).toMatchObject({
			backend: 'local',
			location: '/srv/restic',
			problem: null
		});
		expect(parseRepository('srv/restic')?.problem).toMatch(/absolute/);
		expect(parseRepository('foo:bar')?.problem).toMatch(/Unknown/);
		expect(parseRepository('s3:s3.amazonaws.com/bucket')).toMatchObject({
			backend: 's3',
			location: 's3.amazonaws.com/bucket',
			problem: null
		});
		expect(parseRepository('sftp:host:/srv')).toMatchObject({ backend: 'sftp', problem: null });
		expect(parseRepository('b2:')?.problem).toMatch(/missing/);
		expect(parseRepository('rest:https://host:8000/nico/')).toMatchObject({
			backend: 'rest',
			label: 'REST server',
			location: 'https://host:8000/nico/',
			problem: null
		});
		expect(parseRepository('rest:host:8000')?.problem).toMatch(/http/);
		expect(parseRepository('rest:nope')?.problem).toMatch(/Invalid/);
		expect(parseRepository('rest:https://nico:pw@host/')?.problem).toMatch(/RESTIC_REST_USERNAME/);
	});

	it('checks the location of a new repository', () => {
		expect(repositoryProblem('/srv/backups/restic')).toBeNull();
		expect(repositoryProblem('rest:https://host:8000/')).toBeNull();
		expect(repositoryProblem('')).toMatch(/required/);
		expect(repositoryProblem('srv')).toMatch(/absolute/);
	});

	it('validates repository names', () => {
		expect(repositoryNameProblem('offsite', ['default'])).toBeNull();
		expect(repositoryNameProblem('default', ['default'])).toMatch(/already/);
		expect(repositoryNameProblem('Off-site', [])).toMatch(/lowercase/);
	});

	it('parses the environment of a repository', () => {
		expect(parseEnv('# S3\nAWS_ACCESS_KEY_ID=abc\n\nAWS_SECRET_ACCESS_KEY = x=y \n')).toEqual({
			env: { AWS_ACCESS_KEY_ID: 'abc', AWS_SECRET_ACCESS_KEY: 'x=y' },
			problem: null
		});
		expect(parseEnv('aws_key=1').problem).toMatch(/Invalid/);
		expect(parseEnv('NOVALUE').problem).toMatch(/Invalid/);
	});

	it('keeps snapshots by the retention', () => {
		expect(keepArgs({ keepDaily: 7, keepWeekly: 4, keepMonthly: 6 })).toEqual([
			'--keep-daily',
			'7',
			'--keep-weekly',
			'4',
			'--keep-monthly',
			'6'
		]);
	});

	it('maps volume paths back to volumes', () => {
		expect(pathVolume(volumePath('app_data'))).toBe('app_data');
		expect(pathVolume('/opt/stacks/app')).toBeNull();
	});
});

describe('environment template', () => {
	it('starts with the variables of the backend', () => {
		expect(switchEnv('', undefined, 'rest')).toBe('RESTIC_REST_USERNAME=\nRESTIC_REST_PASSWORD=');
		expect(switchEnv('', undefined, 'sftp')).toBe('');
	});

	it('replaces an untouched template, keeps typed values', () => {
		const rest = switchEnv('', undefined, 'rest');
		expect(switchEnv(rest, 'rest', 'b2')).toBe('B2_ACCOUNT_ID=\nB2_ACCOUNT_KEY=');
		expect(switchEnv('RESTIC_REST_USERNAME=me', 'rest', 'b2')).toBe('RESTIC_REST_USERNAME=me');
	});
});

describe('snapshots', () => {
	it('parses restic json between log lines, newest first', () => {
		const out = parseSnapshots(
			[
				'2026/11/18 10:00:00 profile default: starting snapshots',
				JSON.stringify([
					{ id: 'a'.repeat(64), short_id: 'aaaaaaaa', time: '2026-11-17T03:00:00Z', paths: ['/x'] },
					{
						id: 'b'.repeat(64),
						time: '2026-11-18T03:00:00Z',
						paths: ['/x'],
						tags: ['project=x'],
						summary: { data_added: 10, total_bytes_processed: 100 }
					}
				]),
				''
			].join('\n')
		);
		expect(out.map((s) => s.shortId)).toEqual(['bbbbbbbb', 'aaaaaaaa']);
		expect(out[0]).toMatchObject({ added: 10, size: 100, tags: ['project=x'] });
		expect(out[1]).toMatchObject({ added: null, size: null, tags: [] });
	});
});
