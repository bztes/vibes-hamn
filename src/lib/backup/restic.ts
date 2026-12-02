import type { Json } from '#lib/project-config.js';

/**
 * Backup settings of a project live in the `restic` section of its
 * `compose.meta.json` (no section = not backed up). Hamn schedules the backups and runs
 * restic in a short-lived container (see `backup.server.ts`). The repositories are app
 * settings (`backups.json` in the data folder, see `repositories.server.ts`).
 *
 *   "restic": {
 *     "schedule-name": "nightly",
 *     "exclude": ["/logs", "*.tmp"],
 *     "exclude-volumes": ["app_cache"],
 *     "before-update": true,
 *     "stop": true
 *   }
 */
export interface ResticSettings {
	/** name of the schedule the project joins (see `repositories.server.ts`), empty = manual only */
	schedule: string;
	/** restic exclude patterns, a leading `/` is relative to the project folder */
	exclude: string[];
	/** names of docker volumes that are not backed up */
	excludeVolumes: string[];
	/** back up before every update */
	beforeUpdate: boolean;
	/** repositories the project is backed up to, in this order */
	repositories: string[];
	/** the project is stopped during backups (see `stop.ts`) */
	stop: boolean;
}

/** the action of backup jobs (and the label of their failure notifications) */
export const BACKUP_ACTION = 'Backup';

/** the first repository, the one older versions created with the restic project */
export const DEFAULT_REPOSITORY = 'default';

/** the schedule created when there is none, the default of new backup settings */
export const DEFAULT_SCHEDULE = { name: 'nightly', calendar: '02:00' };

export const DEFAULT_SETTINGS: ResticSettings = {
	schedule: DEFAULT_SCHEDULE.name,
	exclude: [],
	excludeVolumes: [],
	beforeUpdate: true,
	repositories: [DEFAULT_REPOSITORY],
	stop: false
};

/** where the restic container sees the docker volumes (also the paths in the snapshots) */
const VOLUMES_DIR = '/volumes';

const strings = (value: unknown) =>
	(Array.isArray(value) ? value : typeof value === 'string' ? [value] : [])
		.filter((v): v is string => typeof v === 'string')
		.map((v) => v.trim())
		.filter(Boolean);

/** the name of the schedule a project joins (older versions had a calendar in `schedule`) */
export const SCHEDULE_KEY = 'schedule-name';

/** The backup settings from the restic section of `compose.meta.json`, `null` = not backed up. */
export function readRestic(section: Json | null): ResticSettings | null {
	if (!section) return null;
	const repositories = [...new Set(strings(section.repositories))];
	return {
		schedule: typeof section[SCHEDULE_KEY] === 'string' ? section[SCHEDULE_KEY].trim() : '',
		exclude: strings(section.exclude),
		excludeVolumes: strings(section['exclude-volumes']),
		beforeUpdate: section['before-update'] === true,
		repositories: repositories.length ? repositories : [DEFAULT_REPOSITORY],
		stop: section.stop === true
	};
}

/** The restic section of `compose.meta.json` for the settings, `null` = not backed up. */
export function resticSection(settings: ResticSettings | null): Json | null {
	if (!settings) return null;
	const section: Json = {};
	if (settings.schedule.trim()) section[SCHEDULE_KEY] = settings.schedule.trim();
	if (settings.exclude.length) section.exclude = settings.exclude;
	if (settings.excludeVolumes.length) section['exclude-volumes'] = settings.excludeVolumes;
	if (settings.beforeUpdate) section['before-update'] = true;
	// only the default repository: nothing stored, like before there were several
	const repos = settings.repositories;
	if (!(repos.length === 1 && repos[0] === DEFAULT_REPOSITORY)) section.repositories = repos;
	if (settings.stop) section.stop = true;
	return section;
}

/** name of a repository or schedule */
export const REPOSITORY_NAME = /^[a-z][a-z0-9]{0,29}$/;

export function repositoryNameProblem(
	name: string,
	existing: string[],
	{ what = 'repository', example = 'offsite' } = {}
) {
	if (!REPOSITORY_NAME.test(name)) {
		return `Use lowercase letters and digits, starting with a letter (e.g. ${example})`;
	}
	if (existing.includes(name)) return `There is already a ${what} ${name}`;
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

export interface Retention {
	keepDaily: number;
	keepWeekly: number;
	keepMonthly: number;
}

export const DEFAULT_RETENTION: Retention = { keepDaily: 7, keepWeekly: 4, keepMonthly: 6 };

/** Maintenance commands on a whole repository. */
export const MAINTENANCE_KINDS = ['unlock', 'unlock-all', 'check', 'prune'] as const;
export type Maintenance = (typeof MAINTENANCE_KINDS)[number];

/** The settings of a repository that can be changed after it was added. */
export interface RepositorySettings {
	/** `null` = append-only repository: no retention and no prune */
	retention: Retention | null;
	/** calendar expression of the prune (see `schedule.ts`), empty = no scheduled prune */
	pruneSchedule: string;
}

export interface RepositoryConfig extends RepositorySettings {
	name: string;
	/** restic repository string, e.g. `/srv/backups/restic` or `rest:https://…` */
	repository: string;
}

export const DEFAULT_PRUNE_SCHEDULE = 'Sun 04:00';

/** The `--keep-*` arguments of a retention. */
export function keepArgs(retention: Retention) {
	return [
		'--keep-daily',
		String(retention.keepDaily),
		'--keep-weekly',
		String(retention.keepWeekly),
		'--keep-monthly',
		String(retention.keepMonthly)
	];
}

/** Host path of a local repository (it has to be mounted into the container). */
export function localRepository(repository: string) {
	const repo = repository.trim().replace(/^local:/, '');
	return repo.startsWith('/') ? repo.replace(/\/+$/, '') || '/' : null;
}

interface Backend {
	label: string;
	/** variables restic reads for the credentials: the environment editor starts with them */
	envKeys?: string[];
	/** how the backend logs in, when it isn't through the environment */
	envHint?: string;
}

const BACKENDS: Record<string, Backend> = {
	local: { label: 'Folder on this host' },
	rest: { label: 'REST server', envKeys: ['RESTIC_REST_USERNAME', 'RESTIC_REST_PASSWORD'] },
	s3: {
		label: 'S3',
		envKeys: ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_DEFAULT_REGION']
	},
	b2: { label: 'Backblaze B2', envKeys: ['B2_ACCOUNT_ID', 'B2_ACCOUNT_KEY'] },
	sftp: {
		label: 'SFTP',
		envHint: 'sftp logs in with the SSH keys of the container. Add KEY=value lines only if needed.'
	},
	azure: { label: 'Azure Blob Storage', envKeys: ['AZURE_ACCOUNT_NAME', 'AZURE_ACCOUNT_KEY'] },
	gs: {
		label: 'Google Cloud Storage',
		envKeys: ['GOOGLE_PROJECT_ID', 'GOOGLE_APPLICATION_CREDENTIALS']
	},
	swift: {
		label: 'OpenStack Swift',
		envKeys: [
			'OS_AUTH_URL',
			'OS_REGION_NAME',
			'OS_USERNAME',
			'OS_USER_DOMAIN_NAME',
			'OS_PASSWORD',
			'OS_PROJECT_NAME',
			'OS_PROJECT_DOMAIN_NAME'
		]
	},
	rclone: {
		label: 'rclone',
		envHint: 'rclone uses its own config, or RCLONE_CONFIG_… variables, one KEY=value per line.'
	}
};

/** How the credentials of a backend are entered, `undefined` = it needs none. */
export function backendEnvHint(backend: string | undefined) {
	if (!backend || backend === 'local') return undefined;
	return BACKENDS[backend]?.envHint ?? 'Credentials of the repository, one KEY=value per line.';
}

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
	const info = {
		backend,
		label: BACKENDS[backend].label,
		location,
		problem: null as string | null
	};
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
		return 'Put the username and password into RESTIC_REST_USERNAME and RESTIC_REST_PASSWORD, not into the URL';
	}
	return null;
}

/** Problem with the location of a new repository, `null` = fine. */
export function repositoryProblem(repository: string): string | null {
	const info = parseRepository(repository);
	if (!info) return 'A repository is required';
	return info.problem;
}

/** name of an environment variable of a repository (credentials of its backend) */
export const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/;

/** `KEY=` lines of the given variable names, the start of an environment editor. */
export const envTemplate = (keys: string[]) => keys.map((key) => `${key}=`).join('\n');

/**
 * The environment editor after the repository changed to another backend: an untouched
 * template (or nothing) becomes the template of the new backend, typed values stay.
 */
export function switchEnv(env: string, from: string | undefined, to: string | undefined) {
	const template = (backend: string | undefined) =>
		envTemplate(BACKENDS[backend ?? '']?.envKeys ?? []);
	const untouched = !env.trim() || env.trim() === template(from);
	return untouched ? template(to) : env;
}

/**
 * Parses `KEY=value` lines (the environment of a repository). Empty lines and `#` comments
 * are skipped, the value is taken literally.
 */
export function parseEnv(text: string): { env: Record<string, string>; problem: string | null } {
	const env: Record<string, string> = {};
	for (const raw of text.split('\n')) {
		const line = raw.trim();
		if (!line || line.startsWith('#')) continue;
		const eq = line.indexOf('=');
		const key = eq > 0 ? line.slice(0, eq).trim() : '';
		if (!ENV_NAME.test(key)) return { env, problem: `Invalid line: ${line.slice(0, 40)}` };
		env[key] = line.slice(eq + 1).trim();
	}
	return { env, problem: null };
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
