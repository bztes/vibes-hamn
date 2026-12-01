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
	addRepository,
	readRepositories,
	removeRepository,
	repositoryMount,
	repositoryNameProblem,
	updateRepository,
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
			beforeUpdate: true,
			repositories: ['default']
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
		const none = {
			schedule: '',
			exclude: [],
			excludeVolumes: [],
			beforeUpdate: false,
			repositories: ['default']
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
			repositories: ['offsite', 'default']
		};
		expect(resticSection(settings)).toEqual({ repositories: ['offsite', 'default'] });
		expect(readRestic({ repositories: ['offsite', 'default'] })?.repositories).toEqual([
			'offsite',
			'default'
		]);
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
						beforeUpdate: false,
						repositories: ['default']
					},
					repositories: ['default'],
					hooks: {
						db: { 'pre-backup': 'docker exec app-db-1 true', 'post-restore': 'true' },
						cache: { 'pre-backup': 'docker exec app-cache-1 true', 'backup-failed': 'echo no' }
					}
				},
				{
					project: 'default',
					dir: '/opt/stacks/default',
					volumes: [],
					settings: {
						schedule: '',
						exclude: [],
						excludeVolumes: [],
						beforeUpdate: false,
						repositories: ['default']
					},
					repositories: ['default'],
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

	it('backs up to the other repositories after the first one', () => {
		const out = parse(
			projectProfiles([
				{
					project: 'app',
					dir: '/opt/stacks/app',
					volumes: [],
					settings: {
						schedule: 'daily',
						exclude: [],
						excludeVolumes: [],
						beforeUpdate: false,
						repositories: ['offsite', 'default']
					},
					repositories: ['offsite', 'default'],
					hooks: { db: { 'pre-backup': 'dump', 'post-backup': 'done' } }
				}
			])
		);
		const first = out['project-app@offsite'];
		expect(first.inherit).toBe('offsite');
		expect(first.backup.schedule).toBe('daily');
		expect(first.backup['run-before']).toHaveLength(1);
		// the other repositories first, then the post-backup hooks
		expect(first.backup['run-after'][0]).toBe(
			'resticprofile --no-ansi --lock-wait 2h -c /resticprofile/profiles.yaml -n project-app backup'
		);
		expect(first.backup['run-after'][1]).toContain('done');
		const second = out['project-app'];
		expect(second.inherit).toBe('default');
		expect(second.backup.schedule).toBeUndefined();
		expect(second.backup['run-before']).toBeUndefined();
		expect(second.backup.tag).toEqual(['project=app']);
		expect(second.retention).toEqual(first.retention);
	});

	it('skips a project without an existing repository', () => {
		const settings = {
			schedule: '',
			exclude: [],
			excludeVolumes: [],
			beforeUpdate: false,
			repositories: ['gone']
		};
		const out = parse(
			projectProfiles([
				{ project: 'app', dir: '/a', volumes: [], settings, repositories: [], hooks: {} }
			])
		);
		expect(Object.keys(out)).toEqual(['version', 'global']);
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

describe('repositories', () => {
	const retention = { keepDaily: 7, keepWeekly: 4, keepMonthly: 6 };
	const main = mainProfiles('/srv/backups/restic', retention);

	it('reads the generated profiles.yaml', () => {
		expect(readRepositories(main)).toEqual([
			{
				name: 'default',
				repository: '/srv/backups/restic',
				retention,
				pruneSchedule: 'Sun 04:00'
			}
		]);
		expect(readRepositories(mainProfiles('rest:https://b.dev/', null))).toEqual([
			{ name: 'default', repository: 'rest:https://b.dev/', retention: null, pruneSchedule: '' }
		]);
	});

	it('updates retention and the prune schedule, keeping comments and other keys', () => {
		const edited = main.replace('keep-monthly: 6', 'keep-monthly: 6\n    keep-last: 3');
		const next = updateRepository(edited, 'default', {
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
		const appendOnly = updateRepository(main, 'default', { retention: null, pruneSchedule: '' });
		expect(parse(appendOnly).default.retention).toBeUndefined();
		expect(parse(appendOnly).prune).toBeUndefined();
		const back = parse(
			updateRepository(appendOnly, 'default', { retention, pruneSchedule: 'Sun 04:00' })
		);
		expect(back.default.retention['keep-daily']).toBe(7);
		expect(back.prune).toMatchObject({ inherit: 'default', prune: { schedule: 'Sun 04:00' } });
	});

	it('removes the prune profile without a schedule', () => {
		const next = updateRepository(main, 'default', { retention, pruneSchedule: '' });
		expect(parse(next).prune).toBeUndefined();
	});

	it('adds and removes repositories', () => {
		const added = addRepository(
			main,
			'offsite',
			'rest:https://b.dev/',
			{ retention, pruneSchedule: 'Sat 03:00' },
			{ RESTIC_REST_USERNAME: 'u' }
		);
		const parsed = parse(added);
		expect(parsed.offsite).toMatchObject({
			repository: 'rest:https://b.dev/',
			'password-file': 'password-offsite',
			initialize: true,
			env: { RESTIC_REST_USERNAME: 'u' },
			retention: { 'keep-daily': 7 }
		});
		expect(parsed['prune@offsite']).toMatchObject({
			inherit: 'offsite',
			prune: { schedule: 'Sat 03:00' }
		});
		expect(readRepositories(added).map((r) => r.name)).toEqual(['default', 'offsite']);
		expect(() => addRepository(added, 'offsite', '/x', { retention, pruneSchedule: '' })).toThrow(
			/already/
		);

		const removed = parse(removeRepository(added, 'offsite'));
		expect(removed.offsite).toBeUndefined();
		expect(removed['prune@offsite']).toBeUndefined();
		expect(removed.prune).toBeDefined();
		expect(() => removeRepository(added, 'default')).toThrow();
	});

	it('validates repository names', () => {
		expect(repositoryNameProblem('offsite', ['default'])).toBeNull();
		expect(repositoryNameProblem('default', ['default'])).toMatch(/already/);
		expect(repositoryNameProblem('Off-site', [])).toMatch(/lowercase/);
		expect(repositoryNameProblem('prune', [])).toMatch(/reserved/);
		expect(repositoryNameProblem('project2', [])).toMatch(/reserved/);
	});

	it('mounts the folder of a local repository in the override file', () => {
		const mounted = repositoryMount('', '/mnt/usb', true);
		expect(parse(mounted)).toEqual({ services: { restic: { volumes: ['/mnt/usb:/mnt/usb'] } } });
		expect(repositoryMount(mounted, '/mnt/usb', true)).toBe(mounted);
		expect(repositoryMount(mounted, '/mnt/usb', false)).toBe('');
		const other = 'services:\n  restic:\n    environment:\n      A: b\n';
		expect(parse(repositoryMount(repositoryMount(other, '/m', true), '/m', false))).toEqual(
			parse(other)
		);
	});

	it('rejects a file without a default profile', () => {
		expect(() => readRepositories('version: "1"\n')).toThrow(/default/);
	});
});
