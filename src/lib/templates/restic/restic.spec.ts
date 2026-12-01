import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
	projectProfiles,
	envValue,
	excludeMatcher,
	excludeChecker,
	pathParts,
	localRepository,
	mainProfiles,
	readMainProfiles,
	updateMainProfiles,
	parseSnapshots,
	pathVolume,
	parseRepository,
	readRestic,
	repositoryProblem,
	resolveExclude,
	resticSection,
	volumePath
} from './restic';

describe('restic section', () => {
	it('writes and reads the settings', () => {
		const settings = {
			schedule: 'daily',
			exclude: ['/logs', '*.tmp'],
			excludeVolumes: ['app_cache'],
			beforeUpdate: true
		};
		const section = resticSection(settings);
		expect(section).toEqual({
			schedule: 'daily',
			exclude: ['/logs', '*.tmp'],
			'exclude-volumes': ['app_cache'],
			'before-update': true
		});
		expect(readRestic(section)).toEqual(settings);
	});

	it('an empty section is backed up with the defaults, none is not backed up', () => {
		const none = { schedule: '', exclude: [], excludeVolumes: [], beforeUpdate: false };
		expect(resticSection(none)).toEqual({});
		expect(readRestic({})).toEqual(none);
		expect(resticSection(null)).toBeNull();
		expect(readRestic(null)).toBeNull();
	});
});

describe('profiles', () => {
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

	it('generates one profile per project', () => {
		const out = parse(
			projectProfiles([
				{
					project: 'app',
					dir: '/opt/stacks/app',
					volumes: ['app_cache', 'app_data'],
					settings: {
						schedule: 'daily',
						exclude: ['/logs'],
						excludeVolumes: ['app_cache'],
						beforeUpdate: false
					},
					hooks: {
						db: { 'pre-backup': 'docker exec app-db-1 true', 'post-restore': 'true' },
						cache: { 'pre-backup': 'docker exec app-cache-1 true', 'backup-failed': 'echo no' }
					}
				},
				{
					project: 'default',
					dir: '/opt/stacks/default',
					volumes: [],
					settings: { schedule: '', exclude: [], excludeVolumes: [], beforeUpdate: false },
					hooks: {}
				}
			])
		);
		expect(out.global).toEqual({ scheduler: 'crond' });
		expect(out['project-app']).toEqual({
			inherit: 'default',
			backup: {
				source: ['/opt/stacks/app', volumePath('app_data')],
				exclude: ['/opt/stacks/app/logs', '/opt/stacks/app/.backup/*.tmp'],
				tag: ['project=app'],
				'run-before': [
					"set -e\necho '--- pre-backup hooks of db'\ncd '/opt/stacks/app'\ndocker exec app-db-1 true\n",
					"set -e\necho '--- pre-backup hooks of cache'\ncd '/opt/stacks/app'\ndocker exec app-cache-1 true\n"
				],
				'run-after-fail': [
					"set -e\necho '--- backup-failed hooks of cache'\ncd '/opt/stacks/app'\necho no\n"
				],
				schedule: 'daily',
				'schedule-permission': 'system',
				'schedule-lock-wait': '2h',
				'schedule-log': '/proc/1/fd/1'
			},
			retention: { path: false, tag: ['project=app'], 'group-by': 'tags' }
		});
		// no schedule = manual backups only, the name can't clash with the default profile
		expect(out['project-default'].backup.schedule).toBeUndefined();
		// without hooks there is nothing to call
		expect(out['project-default'].backup['run-before']).toBeUndefined();
		expect(out.default).toBeUndefined();
	});

	it('writes a valid main file', () => {
		const out = parse(
			mainProfiles('s3:host/bucket', { keepDaily: 7, keepWeekly: 4, keepMonthly: 6 })
		);
		expect(out.includes).toEqual(['projects.yaml']);
		expect(out.default.repository).toBe('s3:host/bucket');
		expect(out.default.retention['keep-daily']).toBe(7);
		expect(out.prune.prune.schedule).toBe('Sun 04:00');
	});

	it('leaves out retention and prune for append-only repositories', () => {
		const out = parse(mainProfiles('rest:https://host:8000/', null));
		expect(out.includes).toEqual(['projects.yaml']);
		expect(out.default.repository).toBe('rest:https://host:8000/');
		expect(out.default.retention).toBeUndefined();
		expect(out.prune).toBeUndefined();
	});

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
		expect(parseRepository('rest:https://nico:pw@host/')?.problem).toMatch(/own fields/);
	});

	it('checks the repository of the form', () => {
		const values = { repository: '/srv/backups/restic', restUser: '', restPassword: '' };
		expect(repositoryProblem(values)).toBeNull();
		expect(repositoryProblem({ ...values, repository: '' })).toMatch(/required/);
		const rest = { ...values, repository: 'rest:https://host:8000/', restUser: 'nico' };
		expect(repositoryProblem(rest)).toBeNull();
		expect(repositoryProblem({ ...rest, restPassword: "it's" })).toMatch(/quotes/);
		// credentials of other repositories are ignored
		expect(repositoryProblem({ ...values, restPassword: "it's" })).toBeNull();
	});

	it('quotes .env values', () => {
		expect(envValue('pa$$ "word"')).toBe(`'pa$$ "word"'`);
		expect(() => envValue("it's")).toThrow();
	});

	it('maps volume paths back to volumes', () => {
		expect(pathVolume(volumePath('app_data'))).toBe('app_data');
		expect(pathVolume('/opt/stacks/app')).toBeNull();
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

describe('repository settings', () => {
	const retention = { keepDaily: 7, keepWeekly: 4, keepMonthly: 6 };
	const main = mainProfiles('/srv/backups/restic', retention);

	it('reads the generated profiles.yaml', () => {
		expect(readMainProfiles(main)).toEqual({
			repository: '/srv/backups/restic',
			retention,
			pruneSchedule: 'Sun 04:00'
		});
		expect(readMainProfiles(mainProfiles('rest:https://b.dev/', null))).toEqual({
			repository: 'rest:https://b.dev/',
			retention: null,
			pruneSchedule: ''
		});
	});

	it('updates retention and the prune schedule, keeping comments and other keys', () => {
		const edited = main.replace('keep-monthly: 6', 'keep-monthly: 6\n    keep-last: 3');
		const next = updateMainProfiles(edited, {
			retention: { keepDaily: 14, keepWeekly: 8, keepMonthly: 12 },
			pruneSchedule: 'daily'
		});
		expect(next).toContain('# resticprofile configuration');
		const parsed = parse(next);
		expect(parsed.default.retention).toEqual({
			'after-backup': true,
			'keep-daily': 14,
			'keep-weekly': 8,
			'keep-monthly': 12,
			'keep-last': 3
		});
		expect(parsed.prune.prune.schedule).toBe('daily');
		expect(parsed.prune.prune['schedule-permission']).toBe('system');
	});

	it('switches to append-only and back', () => {
		const appendOnly = updateMainProfiles(main, { retention: null, pruneSchedule: '' });
		expect(parse(appendOnly).default.retention).toBeUndefined();
		expect(parse(appendOnly).prune).toBeUndefined();
		const back = parse(updateMainProfiles(appendOnly, { retention, pruneSchedule: 'Sun 04:00' }));
		expect(back.default.retention['keep-daily']).toBe(7);
		expect(back.prune).toMatchObject({ inherit: 'default', prune: { schedule: 'Sun 04:00' } });
	});

	it('removes the prune profile without a schedule', () => {
		expect(parse(updateMainProfiles(main, { retention, pruneSchedule: '' })).prune).toBeUndefined();
	});

	it('rejects a file without a default profile', () => {
		expect(() => readMainProfiles('version: "1"\n')).toThrow(/default/);
	});
});
