import { isMap, isScalar, isSeq, parseDocument, stringify } from 'yaml';
import {
	freezeScript,
	isDatabaseImage,
	readServiceModes,
	resumeScript,
	WARMUP_TAG,
	type ServiceModes
} from './freeze';

/**
 * Backup settings of a project live in the `restic` section of its
 * `compose.meta.json` (no section = not backed up). The restic template turns the
 * settings of all projects into resticprofile profiles (`conf/projects.yaml` of the restic project), one per
 * project, inheriting the `default` profile of the user's `profiles.yaml`.
 * Key names follow restic / resticprofile.
 *
 *   "restic": {
 *     "schedule": "daily",
 *     "exclude": ["/logs", "*.tmp"],
 *     "exclude-volumes": ["app_cache"],
 *     "before-update": true,
 *     "services": { "db": "stop", "cache": "pause" }
 *   }
 */
export interface ResticSettings {
	/** resticprofile schedule (systemd calendar syntax), empty = manual backups only */
	schedule: string;
	/** restic exclude patterns, a leading `/` is relative to the project folder */
	exclude: string[];
	/** names of docker volumes that are not backed up */
	excludeVolumes: string[];
	/** back up before every update */
	beforeUpdate: boolean;
	/**
	 * repositories (profiles of profiles.yaml) the project is backed up to, in the order of the
	 * backups. The first one runs the schedule, the others follow it.
	 */
	repositories: string[];
	/** services paused or stopped during backups (see `freeze.ts`) */
	services: ServiceModes;
}

export const DEFAULT_SETTINGS: ResticSettings = {
	schedule: 'daily',
	exclude: [],
	excludeVolumes: [],
	beforeUpdate: true,
	repositories: ['default'],
	services: {}
};

/** the repository of the restic project when it was created */
export const DEFAULT_REPOSITORY = 'default';

/** where the restic container sees the docker volumes */
export const VOLUMES_DIR = '/volumes';
/** where the restic container sees the config folder (`conf/` of the restic project) */
export const CONFIG_DIR = '/resticprofile';
/** stdout of the container, so scheduled runs show up in its logs */
const SCHEDULE_LOG = '/proc/1/fd/1';
const LOCK_WAIT = '2h';

import { isObject, overrideString, parseYamlMap, type Json } from '#lib/project-config.js';

const strings = (value: unknown) =>
	(Array.isArray(value) ? value : typeof value === 'string' ? [value] : [])
		.filter((v): v is string => typeof v === 'string')
		.map((v) => v.trim())
		.filter(Boolean);

/** The backup settings from the restic section of `compose.meta.json`, `null` = not backed up. */
export function readRestic(section: Json | null): ResticSettings | null {
	if (!section) return null;
	const repositories = [...new Set(strings(section.repositories))];
	return {
		schedule: typeof section.schedule === 'string' ? section.schedule.trim() : '',
		exclude: strings(section.exclude),
		excludeVolumes: strings(section['exclude-volumes']),
		beforeUpdate: section['before-update'] === true,
		repositories: repositories.length ? repositories : [DEFAULT_REPOSITORY],
		services: readServiceModes(section.services)
	};
}

/** Docker names of the named volumes of a compose service (external ones are not ours). */
function serviceVolumes(compose: Json, service: string, composeName: string) {
	const top = isObject(compose.volumes) ? compose.volumes : {};
	const def = isObject(compose.services) ? compose.services[service] : null;
	const mounts = isObject(def) && Array.isArray(def.volumes) ? def.volumes : [];
	return mounts.flatMap((m) => {
		const source =
			typeof m === 'string'
				? m.split(':')[0]
				: isObject(m) && m.type === 'volume'
					? m.source
					: null;
		if (typeof source !== 'string' || !(source in top)) return [];
		const volume = isObject(top[source]) ? top[source] : {};
		if (volume.external) return [];
		return [typeof volume.name === 'string' ? volume.name : `${composeName}_${source}`];
	});
}

/**
 * Settings of a project with backup hooks of an older version, which dumped databases and
 * excluded their volumes from the backup. The hooks don't run anymore: the database services
 * with hooks are stopped instead (unless they have a mode) and their volumes backed up again.
 */
export function withoutLegacyHooks(
	settings: ResticSettings,
	hooked: string[],
	compose: Json | null,
	composeName: string
): ResticSettings {
	if (!compose || !isObject(compose.services)) return settings;
	const services = compose.services;
	const databases = hooked.filter((name) => {
		const def = services[name];
		return isObject(def) && typeof def.image === 'string' && isDatabaseImage(def.image);
	});
	if (!databases.length) return settings;
	const volumes = new Set(databases.flatMap((name) => serviceVolumes(compose, name, composeName)));
	return {
		...settings,
		excludeVolumes: settings.excludeVolumes.filter((v) => !volumes.has(v)),
		services: {
			...Object.fromEntries(databases.map((name) => [name, 'stop' as const])),
			...settings.services
		}
	};
}

/** The restic section of `compose.meta.json` for the settings, `null` = not backed up. */
export function resticSection(settings: ResticSettings | null): Json | null {
	if (!settings) return null;
	const section: Json = {};
	if (settings.schedule.trim()) section.schedule = settings.schedule.trim();
	if (settings.exclude.length) section.exclude = settings.exclude;
	if (settings.excludeVolumes.length) section['exclude-volumes'] = settings.excludeVolumes;
	if (settings.beforeUpdate) section['before-update'] = true;
	// only the default repository: nothing stored, like before there were several
	const repos = settings.repositories;
	if (!(repos.length === 1 && repos[0] === DEFAULT_REPOSITORY)) section.repositories = repos;
	const services = Object.entries(settings.services).sort(([a], [b]) => a.localeCompare(b));
	if (services.length) section.services = Object.fromEntries(services);
	return section;
}

/** Profile name of a project. Prefixed, so projects can't clash with reserved keys like `global`. */
function profileName(project: string) {
	return `project-${project}`;
}

/** A profile for one repository. The default repository keeps the plain name. */
const atRepository = (name: string, repository: string) =>
	repository === DEFAULT_REPOSITORY ? name : `${name}@${repository}`;

/** Profile of a project for one repository. */
export const projectProfile = (project: string, repository: string) =>
	atRepository(profileName(project), repository);

/** Profile of the warm-up backups of a project (see `freeze.ts`). */
export const warmupProfile = (project: string, repository: string) =>
	atRepository(`warmup-${project}`, repository);

/** Profile that prunes a repository on a schedule. */
export const pruneProfile = (repository: string) => atRepository('prune', repository);

/** Password file of a repository (in `conf/`). */
export function passwordFile(repository: string) {
	return repository === DEFAULT_REPOSITORY ? 'password' : `password-${repository}`;
}

/** name of an added repository: part of profile and file names */
export const REPOSITORY_NAME = /^[a-z][a-z0-9]{0,29}$/;
const RESERVED_NAMES = new Set(['global', 'groups', 'includes', 'version', 'profiles', 'prune']);

export function repositoryNameProblem(name: string, existing: string[]) {
	if (!REPOSITORY_NAME.test(name)) {
		return 'Use lowercase letters and digits, starting with a letter (e.g. offsite)';
	}
	if (RESERVED_NAMES.has(name) || name.startsWith('project')) return `${name} is reserved`;
	if (existing.includes(name)) return `There is already a repository ${name}`;
	return null;
}

export function projectTag(project: string) {
	return `project=${project}`;
}

/** Path of a docker volume inside the restic container. */
export function volumePath(volume: string) {
	return `${VOLUMES_DIR}/${volume}/_data`;
}

/** The volume of a snapshot path, `null` for other paths. */
export function pathVolume(p: string) {
	const prefix = `${VOLUMES_DIR}/`;
	return p.startsWith(prefix) && p.endsWith('/_data')
		? p.slice(prefix.length, -'/_data'.length)
		: null;
}

/** The volumes in a snapshot. */
export function snapshotVolumes(snapshot: { paths: string[] }) {
	return snapshot.paths.map(pathVolume).filter((v) => v !== null);
}

/** Restic exclude patterns: a leading `/` (also after `!`) means the project folder. */
export function resolveExclude(dir: string, patterns: string[]) {
	return patterns.map((p) => {
		const negated = p.startsWith('!');
		const pattern = negated ? p.slice(1) : p;
		if (!pattern.startsWith('/')) return p;
		if (pattern.replace(/\/+/g, '') === '') return negated ? `!${dir}` : dir;
		const resolved = `${dir.replace(/\/+$/, '')}/${pattern.replace(/^\/+|\/+$/g, '')}`;
		return negated ? `!${resolved}` : resolved;
	});
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** One path component of a restic pattern (Go filepath.Match: `*`, `?`, `[...]`, `\`). */
function componentRegex(p: string) {
	let re = '';
	for (let i = 0; i < p.length; i++) {
		const c = p[i];
		const end = c === '[' ? p.indexOf(']', i + 1) : -1;
		if (c === '*') re += '[^/]*';
		else if (c === '?') re += '[^/]';
		else if (c === '\\' && i + 1 < p.length) re += escapeRegex(p[++i]);
		else if (end > i + 1) {
			let body = p.slice(i + 1, end);
			const negated = body.startsWith('^');
			if (negated) body = body.slice(1);
			re += `[${negated ? '^' : ''}${body.replace(/[[\]^]/g, '\\$&')}]`;
			i = end;
		} else re += escapeRegex(c);
	}
	return new RegExp(`^${re}$`);
}

/** `null` = `**` (any number of components) */
function matchParts(pattern: (RegExp | null)[], parts: string[], i = 0, j = 0): boolean {
	if (i === pattern.length) return j === parts.length;
	const p = pattern[i];
	if (p === null) {
		for (let k = j; k <= parts.length; k++) if (matchParts(pattern, parts, i + 1, k)) return true;
		return false;
	}
	return j < parts.length && p.test(parts[j]) && matchParts(pattern, parts, i + 1, j + 1);
}

/** Splits an absolute path into its components. */
export const pathParts = (abs: string) => abs.split('/').filter(Boolean);

/**
 * Tests absolute paths (as `pathParts`) against one restic exclude pattern, already
 * resolved with `resolveExclude`. Patterns not starting with `/` match at any depth.
 */
export function excludeMatcher(pattern: string) {
	const p = pattern.replace(/^!/, '');
	const compiled = pathParts(p).map((c) => (c === '**' ? null : componentRegex(c)));
	if (!p.startsWith('/')) compiled.unshift(null);
	return (parts: string[]) => matchParts(compiled, parts);
}

/** The project relative path a pattern names exactly (`/logs/` → `logs`), else `null`. */
export const patternPath = (pattern: string) =>
	pattern.startsWith('/') ? pathParts(pattern).join('/') : null;

/**
 * Compiles the patterns once. The checker tells which pattern excludes `rel` (relative to
 * the project folder `dir`), like restic: the last pattern matching the path or one of its
 * parent folders wins, `!` patterns include it again.
 */
export function excludeChecker(dir: string, patterns: string[]) {
	const root = pathParts(dir);
	const tests = resolveExclude(dir, patterns).map((resolved, i) => ({
		test: excludeMatcher(resolved),
		by: resolved.startsWith('!') ? null : patterns[i]
	}));
	return (rel: string) => {
		const parts = pathParts(rel);
		const paths = parts.map((_, i) => [...root, ...parts.slice(0, i + 1)]);
		let by: string | null = null;
		for (const t of tests) if (paths.some(t.test)) by = t.by;
		return by;
	};
}

export interface ProfileSource {
	project: string;
	dir: string;
	/** name of the compose project, its containers are paused / stopped by their labels */
	composeName: string;
	/** volumes of the project that exist (exclusions not applied yet) */
	volumes: string[];
	settings: ResticSettings;
	/** the repositories of the settings that exist, the first one runs the schedule */
	repositories: string[];
}

/** Sources of a project's backup: the project folder and its volumes. */
function backupSources(source: ProfileSource) {
	const skip = new Set(source.settings.excludeVolumes);
	return [source.dir, ...source.volumes.filter((v) => !skip.has(v)).map(volumePath)];
}

/**
 * A resticprofile command in a run hook. `noLock`: the profile's lock is already held by the
 * profile that runs the hook (the backups to the other repositories of a project).
 */
const resticprofileCommand = (profile: string, command: string, noLock = false) =>
	`resticprofile --no-ansi ${noLock ? '--no-lock' : `--lock-wait ${LOCK_WAIT}`} -c ${CONFIG_DIR}/profiles.yaml -n ${profile} ${command}`;

/**
 * The run hooks of a backup that pauses / stops services (see `freeze.ts`): warm-up backup,
 * pause / stop, (backup), resume and forget the warm-up snapshot. `after` runs once the
 * services run again. `warmup: false` (append-only repository, where the warm-up snapshot
 * could not be forgotten): the services are down for the whole backup.
 */
function freezeHooks(s: ProfileSource, repository: string, after: string[], warmup: boolean) {
	const freeze = freezeScript(s.project, s.composeName, s.settings.services);
	const resume = resumeScript(s.project);
	if (!warmup) {
		return {
			'run-before': [freeze],
			'run-after': [resume, ...after],
			'run-after-fail': [resume],
			'run-finally': [resume]
		};
	}
	const profile = warmupProfile(s.project, repository);
	// warm-up profiles have no lock: the profile of the backup holds its own until the end
	const forget =
		`${resticprofileCommand(profile, `forget -q --tag ${projectTag(s.project)},${WARMUP_TAG} --unsafe-allow-remove-all`)}` +
		` || echo 'Could not forget the warm-up snapshot, the next backup does'`;
	return {
		'run-before': [
			`echo '--- warm-up backup, the services keep running'\n${resticprofileCommand(profile, 'backup')}` +
				` || echo 'The warm-up backup failed, the backup continues'`,
			freeze
		],
		'run-after': [resume, forget, ...after],
		'run-after-fail': [resume, forget],
		// in case a run-after command failed before the services were resumed
		'run-finally': [resume]
	};
}

/**
 * `conf/projects.yaml`: one profile per backed up project and repository. The profile
 * of the first repository has the schedule; after its backup it runs the backups to
 * the other repositories. With paused / stopped services, each of them first runs a
 * warm-up backup with the `warmup-` profile of its repository (not on the `appendOnly`
 * repositories), and all profiles of the project share one lock.
 */
export function projectProfiles(sources: ProfileSource[], appendOnly: string[] = []) {
	const config: Json = { version: '1', global: { scheduler: 'crond' } };
	for (const s of [...sources].sort((a, b) => a.project.localeCompare(b.project))) {
		const [primary, ...others] = s.repositories;
		if (!primary) continue;
		const tag = [projectTag(s.project)];
		const freeze = Object.keys(s.settings.services).length > 0;
		const source = backupSources(s);
		const exclude = resolveExclude(s.dir, s.settings.exclude);
		// by tag, not by path: excluding a volume must not orphan the older snapshots
		const retention = () => ({ path: false, tag, 'group-by': 'tags' });

		for (const r of s.repositories) {
			const isPrimary = r === primary;
			const name = projectProfile(s.project, r);
			const backup: Json = { source, exclude, tag };
			const profile: Json = { inherit: r };
			// the first repository runs the others
			// (inside its run-after, so they run while it holds the project's lock)
			const after = isPrimary
				? others.map((o) => resticprofileCommand(projectProfile(s.project, o), 'backup', freeze))
				: [];
			if (freeze) {
				const warmup = !appendOnly.includes(r);
				if (warmup) {
					config[warmupProfile(s.project, r)] = {
						inherit: r,
						backup: { source, exclude, tag: [...tag, WARMUP_TAG] },
						// forgotten right after the backup
						retention: { 'after-backup': false }
					};
				}
				Object.assign(backup, freezeHooks(s, r, after, warmup));
				// one backup of a project at a time: they share the state of the paused services
				profile.lock = `/tmp/resticprofile-${profileName(s.project)}.lock`;
			} else if (after.length) backup['run-after'] = after;
			if (isPrimary && s.settings.schedule) {
				backup.schedule = s.settings.schedule;
				backup['schedule-permission'] = 'system';
				backup['schedule-lock-wait'] = LOCK_WAIT;
				backup['schedule-log'] = SCHEDULE_LOG;
			}
			config[name] = { ...profile, backup, retention: retention() };
		}
	}
	return (
		'# Generated by Hamn from the backup settings of the projects (restic in compose.meta.json).\n' +
		'# Do not edit — your own settings go into profiles.yaml.\n' +
		stringify(config, { aliasDuplicateObjects: false, lineWidth: 0 })
	);
}

export interface Retention {
	keepDaily: number;
	keepWeekly: number;
	keepMonthly: number;
}

export const DEFAULT_RETENTION: Retention = { keepDaily: 7, keepWeekly: 4, keepMonthly: 6 };

/**
 * `conf/profiles.yaml`: the user's part of the configuration.
 * `retention: null` = append-only repository: forget and prune would fail on it.
 */
export function mainProfiles(repository: string, retention: Retention | null) {
	const header = `# resticprofile configuration — https://creativeprojects.github.io/resticprofile/
# Every project with backups enabled gets a profile in projects.yaml that inherits
# from "default". Keep backup sources and excludes out of "default": they are
# set per project in Hamn.
version: "1"

includes:
  - projects.yaml

default:
  repository: ${JSON.stringify(repository)}
  password-file: ${passwordFile(DEFAULT_REPOSITORY)}
  initialize: true
`;
	if (!retention) {
		return `${header}
# The repository is append-only: snapshots can't be forgotten or pruned from
# here. Do that with full access to the repository, e.g. on the server.
`;
	}
	return `${header}  # applied to every project after its backup
  retention:
    after-backup: true
    keep-daily: ${retention.keepDaily}
    keep-weekly: ${retention.keepWeekly}
    keep-monthly: ${retention.keepMonthly}

# removes the data of forgotten snapshots from the repository
prune:
  inherit: default
  prune:
    schedule: "${DEFAULT_PRUNE_SCHEDULE}"
    schedule-permission: system
    schedule-lock-wait: ${LOCK_WAIT}
    schedule-log: ${SCHEDULE_LOG}
`;
}

/** The settings of a repository in `profiles.yaml` the Restic tab edits. */
export interface RepositorySettings {
	/** `null` = append-only repository: no retention and no prune */
	retention: Retention | null;
	/** resticprofile schedule of the prune profile, empty = no scheduled prune */
	pruneSchedule: string;
}

export interface RepositoryConfig extends RepositorySettings {
	/** profile name, `default` for the one created with the restic project */
	name: string;
	repository: string;
}

export const DEFAULT_PRUNE_SCHEDULE = 'Sun 04:00';

function profilesDocument(text: string) {
	const doc = parseDocument(text);
	if (doc.errors.length) throw new Error(`profiles.yaml is invalid: ${doc.errors[0].message}`);
	if (!isMap(doc.contents)) throw new Error('profiles.yaml is empty');
	if (!isMap(doc.get(DEFAULT_REPOSITORY))) {
		throw new Error(`profiles.yaml has no "${DEFAULT_REPOSITORY}" profile`);
	}
	return doc;
}

const keepValue = (value: unknown) =>
	typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0;

function readRepository(doc: ReturnType<typeof profilesDocument>, name: string): RepositoryConfig {
	const repository = doc.getIn([name, 'repository']);
	const retention = doc.getIn([name, 'retention']);
	const schedule = doc.getIn([pruneProfile(name), 'prune', 'schedule']);
	return {
		name,
		repository: typeof repository === 'string' ? repository : '',
		retention: isMap(retention)
			? {
					keepDaily: keepValue(retention.get('keep-daily')),
					keepWeekly: keepValue(retention.get('keep-weekly')),
					keepMonthly: keepValue(retention.get('keep-monthly'))
				}
			: null,
		pruneSchedule: typeof schedule === 'string' ? schedule : ''
	};
}

/**
 * The repositories of `conf/profiles.yaml`: the profiles with a `repository`,
 * `default` first. Profiles of projects and prune profiles are skipped.
 */
export function readRepositories(text: string): RepositoryConfig[] {
	const doc = profilesDocument(text);
	return repositoryNamesOf(doc).map((name) => readRepository(doc, name));
}

function repositoryNamesOf(doc: ReturnType<typeof profilesDocument>) {
	const names: string[] = [];
	for (const item of (doc.contents as { items: { key: unknown; value: unknown }[] }).items) {
		const key = isScalar(item.key) ? item.key.value : item.key;
		// generated profiles: project-<name>[@<repo>], prune[@<repo>]
		if (
			typeof key !== 'string' ||
			key.startsWith('project-') ||
			key === 'prune' ||
			key.includes('@')
		) {
			continue;
		}
		if (isMap(item.value) && item.value.has('repository')) names.push(key);
	}
	return [DEFAULT_REPOSITORY, ...names.filter((n) => n !== DEFAULT_REPOSITORY)];
}

function applySettings(
	doc: ReturnType<typeof profilesDocument>,
	name: string,
	settings: RepositorySettings
) {
	const { retention, pruneSchedule } = settings;
	const prune = pruneProfile(name);
	if (!retention) {
		doc.deleteIn([name, 'retention']);
		doc.delete(prune);
		return;
	}
	doc.setIn([name, 'retention', 'after-backup'], true);
	doc.setIn([name, 'retention', 'keep-daily'], retention.keepDaily);
	doc.setIn([name, 'retention', 'keep-weekly'], retention.keepWeekly);
	doc.setIn([name, 'retention', 'keep-monthly'], retention.keepMonthly);
	if (!pruneSchedule) {
		doc.delete(prune);
		return;
	}
	if (!doc.hasIn([prune, 'inherit'])) doc.setIn([prune, 'inherit'], name);
	doc.setIn([prune, 'prune', 'schedule'], pruneSchedule);
	const defaults: [string, string][] = [
		['schedule-permission', 'system'],
		['schedule-lock-wait', LOCK_WAIT],
		['schedule-log', SCHEDULE_LOG]
	];
	for (const [key, value] of defaults) {
		if (!doc.hasIn([prune, 'prune', key])) doc.setIn([prune, 'prune', key], value);
	}
}

/**
 * Applies the settings of a repository to `conf/profiles.yaml`. Comments and other
 * keys (e.g. a hand-written `keep-last`) are kept.
 */
export function updateRepository(text: string, name: string, settings: RepositorySettings) {
	const doc = profilesDocument(text);
	if (!isMap(doc.get(name))) throw new Error(`There is no repository ${name}`);
	applySettings(doc, name, settings);
	return doc.toString();
}

/** Adds a repository profile. `env`: environment of its restic runs (e.g. REST credentials). */
export function addRepository(
	text: string,
	name: string,
	repository: string,
	settings: RepositorySettings,
	env?: Record<string, string>
) {
	const doc = profilesDocument(text);
	const problem = repositoryNameProblem(name, repositoryNamesOf(doc));
	if (problem) throw new Error(problem);
	const profile: Json = { repository, 'password-file': passwordFile(name), initialize: true };
	if (env && Object.keys(env).length) profile.env = env;
	doc.set(name, doc.createNode(profile));
	applySettings(doc, name, settings);
	return doc.toString();
}

/** Removes a repository profile and its prune profile. */
export function removeRepository(text: string, name: string) {
	if (name === DEFAULT_REPOSITORY) throw new Error('The default repository cannot be removed');
	const doc = profilesDocument(text);
	if (!isMap(doc.get(name))) throw new Error(`There is no repository ${name}`);
	doc.delete(name);
	doc.delete(pruneProfile(name));
	return doc.toString();
}

/** the service of the restic project's compose file */
const RESTIC_SERVICE = 'restic';

/**
 * Mounts (or unmounts) the folder of a local repository into the restic container
 * in the override file. Returns the new override file, '' = empty.
 */
export function repositoryMount(override: string, dir: string, mount: boolean) {
	const doc = parseYamlMap(override, 'The compose override file');
	const entry = `${dir}:${dir}`;
	const path = ['services', RESTIC_SERVICE, 'volumes'];
	const volumes = doc.getIn(path);
	const has = isSeq(volumes) && volumes.items.some((i) => isScalar(i) && i.value === entry);
	if (mount && !has) {
		if (isSeq(volumes)) volumes.add(doc.createNode(entry));
		else doc.setIn(path, doc.createNode([entry]));
	}
	if (!mount && has) {
		volumes.items = volumes.items.filter((i) => !(isScalar(i) && i.value === entry));
		// clean up what only held the mount
		for (let depth = path.length; depth > 0; depth--) {
			const node = doc.getIn(path.slice(0, depth));
			if ((isSeq(node) || isMap(node)) && node.items.length === 0) {
				doc.deleteIn(path.slice(0, depth));
			}
		}
	}
	return overrideString(doc);
}

/** Host path of a local repository (it has to be mounted into the container). */
export function localRepository(repository: string) {
	const repo = repository.trim().replace(/^local:/, '');
	return repo.startsWith('/') ? repo.replace(/\/+$/, '') || '/' : null;
}

const BACKENDS: Record<string, string> = {
	local: 'Folder on this host',
	rest: 'REST server',
	s3: 'S3',
	b2: 'Backblaze B2',
	sftp: 'SFTP',
	azure: 'Azure Blob Storage',
	gs: 'Google Cloud Storage',
	swift: 'OpenStack Swift',
	rclone: 'rclone'
};

export interface RepositoryInfo {
	/** restic backend, e.g. `local`, `rest`, `s3` */
	backend: string;
	/** human readable backend */
	label: string;
	/** the repository without the backend prefix */
	location: string;
	problem: string | null;
}

/** What a restic repository string points to, `null` = empty. */
export function parseRepository(repository: string): RepositoryInfo | null {
	const value = repository.trim();
	if (!value) return null;
	const prefix = /^([a-z0-9]+):/.exec(value)?.[1];
	const backend = prefix && prefix in BACKENDS ? prefix : 'local';
	const location = backend === prefix ? value.slice(prefix.length + 1) : value;
	const info = { backend, label: BACKENDS[backend], location, problem: null as string | null };
	if (backend === 'local') {
		if (prefix && prefix !== 'local') info.problem = `Unknown repository type ${prefix}:`;
		else if (!localRepository(value)) {
			info.problem = 'A folder has to be an absolute path, e.g. /srv/backups/restic';
		}
	} else if (!location) {
		info.problem = `The ${info.label} location is missing`;
	} else if (backend === 'rest') {
		info.problem = restUrlProblem(location);
	}
	return info;
}

function restUrlProblem(url: string): string | null {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return 'Invalid REST server URL, e.g. rest:https://backup.example.com:8000/';
	}
	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
		return 'The REST server URL has to start with http:// or https://';
	}
	if (parsed.username || parsed.password) {
		return 'Put the username and password into their own fields, not into the URL';
	}
	return null;
}

/** Problem with the repository of the restic template form, `null` = fine. */
export function repositoryProblem(values: {
	repository: string;
	restUser: string;
	restPassword: string;
}): string | null {
	const info = parseRepository(values.repository);
	if (!info) return 'A repository is required';
	if (info.problem) return info.problem;
	if (info.backend === 'rest' && /['\n\r]/.test(values.restUser + values.restPassword)) {
		return 'Single quotes are not supported in the REST server credentials';
	}
	return null;
}

/** A value for the `.env` file, taken literally by docker compose (no `$` interpolation). */
export function envValue(value: string) {
	if (/['\n\r]/.test(value)) throw new Error('Single quotes and line breaks are not supported');
	return `'${value}'`;
}

export interface Snapshot {
	id: string;
	shortId: string;
	time: string;
	paths: string[];
	tags: string[];
	/** bytes added to the repository by this snapshot (restic ≥ 0.17) */
	added: number | null;
	/** size of the backed up files */
	size: number | null;
}

/** Parses `restic snapshots --json` (the json may be surrounded by log lines). */
export function parseSnapshots(stdout: string): Snapshot[] {
	const line = stdout
		.split('\n')
		.map((l) => l.trim())
		.find((l) => l.startsWith('['));
	if (!line) throw new Error(stdout.trim() || 'restic returned no snapshots');
	const list = JSON.parse(line) as {
		id: string;
		short_id?: string;
		time: string;
		paths?: string[];
		tags?: string[];
		summary?: { data_added?: number; total_bytes_processed?: number };
	}[];
	return list
		.map((s) => ({
			id: s.id,
			shortId: s.short_id ?? s.id.slice(0, 8),
			time: s.time,
			paths: s.paths ?? [],
			tags: s.tags ?? [],
			added: s.summary?.data_added ?? null,
			size: s.summary?.total_bytes_processed ?? null
		}))
		.sort((a, b) => b.time.localeCompare(a.time));
}
