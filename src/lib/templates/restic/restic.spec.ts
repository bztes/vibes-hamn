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
	volumePath,
	withoutLegacyHooks,
	type ResticSettings
} from './restic';

describe('restic section', () => {
	it('writes and reads the settings', () => {
		const settings = {
			schedule: 'daily',
			exclude: ['/logs', '*.tmp'],
			excludeVolumes: ['app_cache'],
			beforeUpdate: true,
			repositories: ['default'],
			services: { db: 'stop' as const, cache: 'pause' as const }
		};
		const section = resticSection(settings);
		expect(section).toEqual({
			schedule: 'daily',
			exclude: ['/logs', '*.tmp'],
			'exclude-volumes': ['app_cache'],
			'before-update': true,
			services: { cache: 'pause', db: 'stop' }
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
			services: {}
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
			services: {}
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

	const settingsOf = (extra: Partial<ResticSettings> = {}): ResticSettings => ({
		schedule: '',
		exclude: [],
		excludeVolumes: [],
		beforeUpdate: false,
		repositories: ['default'],
		services: {},
		...extra
	});

	it('generates one profile per project', () => {
		const out = parse(
			projectProfiles([
				{
					project: 'app',
					dir: '/opt/stacks/app',
					composeName: 'app',
					volumes: ['app_cache', 'app_data'],
					settings: settingsOf({
						schedule: 'daily',
						exclude: ['/logs'],
						excludeVolumes: ['app_cache']
					}),
					repositories: ['default']
				},
				{
					project: 'default',
					dir: '/opt/stacks/default',
					composeName: 'default',
					volumes: [],
					settings: settingsOf(),
					repositories: ['default']
				}
			])
		);
		expect(out.global).toEqual({ scheduler: 'crond' });
		expect(out['project-app']).toEqual({
			inherit: 'default',
			backup: {
				source: ['/opt/stacks/app', volumePath('app_data')],
				exclude: ['/opt/stacks/app/logs'],
				tag: ['project=app'],
				schedule: 'daily',
				'schedule-permission': 'system',
				'schedule-lock-wait': '2h',
				'schedule-log': '/proc/1/fd/1'
			},
			retention: { path: false, tag: ['project=app'], 'group-by': 'tags' }
		});
		// no schedule = manual backups only, the name can't clash with the default profile
		expect(out['project-default'].backup.schedule).toBeUndefined();
		// nothing paused: one backup, no warm-up
		expect(out['project-app'].backup['run-before']).toBeUndefined();
		expect(out['warmup-app']).toBeUndefined();
		expect(out.default).toBeUndefined();
	});

	it('backs up to the other repositories after the first one', () => {
		const out = parse(
			projectProfiles([
				{
					project: 'app',
					dir: '/opt/stacks/app',
					composeName: 'app',
					volumes: [],
					settings: settingsOf({ schedule: 'daily', repositories: ['offsite', 'default'] }),
					repositories: ['offsite', 'default']
				}
			])
		);
		const first = out['project-app@offsite'];
		expect(first.inherit).toBe('offsite');
		expect(first.backup.schedule).toBe('daily');
		expect(first.backup['run-after']).toEqual([
			'resticprofile --no-ansi --lock-wait 2h -c /resticprofile/profiles.yaml -n project-app backup'
		]);
		const second = out['project-app'];
		expect(second.inherit).toBe('default');
		expect(second.backup.schedule).toBeUndefined();
		expect(second.backup['run-after']).toBeUndefined();
		expect(second.backup.tag).toEqual(['project=app']);
		expect(second.retention).toEqual(first.retention);
	});

	it('runs a warm-up backup before pausing and stopping services', () => {
		const out = parse(
			projectProfiles([
				{
					project: 'app',
					dir: '/opt/stacks/app',
					composeName: 'myapp',
					volumes: ['myapp_db'],
					settings: settingsOf({
						schedule: 'daily',
						repositories: ['default', 'offsite'],
						services: { db: 'stop', cache: 'pause' }
					}),
					repositories: ['default', 'offsite']
				}
			])
		);
		const rp = (profile: string, command: string) =>
			`resticprofile --no-ansi --lock-wait 2h -c /resticprofile/profiles.yaml -n ${profile} ${command}`;
		const main = out['project-app'];
		expect(main.lock).toBe('/tmp/resticprofile-project-app.lock');
		const [warmup, freeze] = main.backup['run-before'];
		expect(warmup).toContain(rp('warmup-app', 'backup'));
		expect(freeze).toContain('docker stop $stop');
		expect(freeze).toContain('docker pause $pause');
		// containers a failed resume left behind stay in the state file
		expect(freeze).not.toContain(": >'/tmp/hamn-app");
		expect(freeze).toContain("'label=com.docker.compose.project=myapp'");
		expect(freeze).toContain("'label=com.docker.compose.service=db'");
		// resumed first, then the warm-up snapshot is forgotten, then the other repositories
		const [resume, forget, chained] = main.backup['run-after'];
		expect(resume).toContain('docker start');
		expect(resume).toContain('docker unpause');
		expect(forget).toContain(
			rp('warmup-app', 'forget -q --tag project=app,hamn-warmup --unsafe-allow-remove-all')
		);
		// it runs while this backup holds the project's lock
		expect(chained).toBe(
			'resticprofile --no-ansi --no-lock -c /resticprofile/profiles.yaml -n project-app@offsite backup'
		);
		expect(main.backup['run-after-fail']).toEqual([resume, forget]);
		expect(main.backup['run-finally']).toEqual([resume]);
		// the warm-up backs up the same paths (restic picks it as parent) without retention
		expect(out['warmup-app']).toEqual({
			inherit: 'default',
			backup: {
				source: main.backup.source,
				exclude: main.backup.exclude,
				tag: ['project=app', 'hamn-warmup']
			},
			retention: { 'after-backup': false }
		});
		// every repository gets a consistent backup of its own
		const offsite = out['project-app@offsite'];
		expect(offsite.backup['run-before'][0]).toContain(rp('warmup-app@offsite', 'backup'));
		expect(offsite.backup['run-after']).toHaveLength(2);
		expect(out['warmup-app@offsite'].inherit).toBe('offsite');
		// one backup of the project at a time, whatever the repository
		expect(offsite.lock).toBe(main.lock);
	});

	it('runs no warm-up backup on append-only repositories', () => {
		const out = parse(
			projectProfiles(
				[
					{
						project: 'app',
						dir: '/a',
						composeName: 'app',
						volumes: [],
						settings: settingsOf({ services: { db: 'stop' } }),
						repositories: ['default']
					}
				],
				['default']
			)
		);
		expect(out['warmup-app']).toBeUndefined();
		const backup = out['project-app'].backup;
		expect(backup['run-before']).toHaveLength(1);
		expect(backup['run-before'][0]).toContain('docker stop');
		expect(backup['run-after']).toHaveLength(1);
		expect(backup['run-after'][0]).toContain('docker start');
	});

	it('stops the databases of legacy hooks and backs up their volumes again', () => {
		const compose = {
			services: {
				db: { image: 'postgres:17', volumes: ['data:/var/lib/postgresql/data'] },
				cache: { image: 'redis', volumes: ['cache:/data'] },
				app: { image: 'ghcr.io/me/app', volumes: ['uploads:/uploads'] }
			},
			volumes: { data: null, cache: { name: 'shared-cache' }, uploads: {} }
		};
		const settings = settingsOf({
			excludeVolumes: ['myapp_data', 'shared-cache', 'myapp_uploads'],
			services: { cache: 'pause' }
		});
		expect(withoutLegacyHooks(settings, ['db', 'cache', 'app'], compose, 'myapp')).toEqual({
			...settings,
			excludeVolumes: ['myapp_uploads'],
			services: { db: 'stop', cache: 'pause' }
		});
		expect(withoutLegacyHooks(settings, ['app'], compose, 'myapp')).toBe(settings);
	});

	it('skips a project without an existing repository', () => {
		const out = parse(
			projectProfiles([
				{
					project: 'app',
					dir: '/a',
					composeName: 'app',
					volumes: [],
					settings: settingsOf({ repositories: ['gone'] }),
					repositories: []
				}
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
