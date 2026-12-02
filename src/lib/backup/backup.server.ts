import { readdir } from 'node:fs/promises';
import { error } from '@sveltejs/kit';
import { composeUp, containersOf, runProjectAction } from '#lib/server/actions.js';
import {
	inspectContainers,
	listContainers,
	listVolumes,
	type Container,
	type ContainerDetails,
	type Volume
} from '#lib/server/docker.js';
import { CommandError, commandError, run, type RunResult } from '#lib/server/exec.js';
import { startJob, waitForJob, type JobContext } from '#lib/server/jobs.js';
import { logActivity } from '#lib/server/db/index.js';
import { notifyJobFailed } from '#lib/server/notify.js';
import { getSection, setSection } from '#lib/project-config.js';
import { loadProject, readSources, saveSources, type ProjectInfo } from '#lib/server/projects.js';
import { isDatabaseImage, WARMUP_TAG } from './stop';
import { nextRunOf, scheduleProblem } from './schedule';
import {
	BACKUP_ACTION,
	excludeMatcher,
	keepArgs,
	localRepository,
	parseSnapshots,
	pathParts,
	projectTag,
	readRestic,
	resolveExclude,
	resticSection,
	volumePath,
	type Maintenance,
	type ResticSettings,
	type Snapshot
} from './restic';
import {
	getRepository,
	getSchedule,
	listSchedules,
	repositoryNames,
	type StoredRepository
} from './repositories.server';

/**
 * Hamn runs restic itself: every command is a short-lived `restic/restic` container with only
 * what it needs mounted (the project folder, its volumes, a local repository and the cache).
 * Commands that change a repository run one at a time (`exclusive`), so backups of different
 * projects never run at the same time. The scheduler is in `scheduler.server.ts`.
 */
const RESTIC_IMAGE = 'restic/restic:0.18.1';
/** restic's cache, shared by all runs */
const CACHE_VOLUME = 'hamn-restic-cache';
/** host name of the snapshots: restic finds the previous snapshot of a project by host and paths */
const HOST = 'restic';
/** jobs on whole repositories (prune, check, unlock) belong to no project */
const REPOSITORIES_JOB = 'Backups';
/** waits for locks of other hosts using the repository */
const RETRY_LOCK = ['--retry-lock', '1h'];

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------------------------------------------------------------------------
// running restic

/** Backups, restores and maintenance wait for each other. */
let tail: Promise<unknown> = Promise.resolve();
let waiting = 0;

async function exclusive<T>(ctx: JobContext | null, fn: () => Promise<T>): Promise<T> {
	const previous = tail;
	let release!: () => void;
	tail = new Promise<void>((resolve) => (release = resolve));
	if (waiting++ > 0) ctx?.log('Waiting for another backup job to finish…\n');
	try {
		await previous;
		return await fn();
	} finally {
		waiting--;
		release();
	}
}

interface Mount {
	source: string;
	target: string;
	readonly?: boolean;
}

/** variables the docker CLI itself reads: a repository must not change them */
const RESERVED_ENV = /^(DOCKER_|PATH$|HOME$|SSH_AUTH_SOCK$)/;

interface ResticOptions {
	mounts?: Mount[];
	timeout?: number;
	/** exit codes that are no failure */
	ok?: number[];
	/** don't print the command and its output into the job log */
	quiet?: boolean;
}

/** Runs restic on a repository in a container, throws a `CommandError` on failure. */
async function restic(
	ctx: JobContext | null,
	repo: StoredRepository,
	args: string[],
	{ mounts = [], timeout, ok = [0], quiet = false }: ResticOptions = {}
): Promise<RunResult> {
	const env: Record<string, string> = {
		...Object.fromEntries(Object.entries(repo.env).filter(([k]) => !RESERVED_ENV.test(k))),
		RESTIC_REPOSITORY: repo.repository,
		RESTIC_PASSWORD: repo.password
	};
	const local = localRepository(repo.repository);
	const volumes = [
		`${CACHE_VOLUME}:/root/.cache/restic`,
		...(local ? [`${local}:${local}`] : []),
		...mounts.map((m) => `${m.source}:${m.target}${m.readonly ? ':ro' : ''}`)
	];
	const name = `hamn-restic-${crypto.randomUUID().slice(0, 8)}`;
	const docker = [
		'run',
		'--rm',
		'--name',
		name,
		'--label',
		'hamn.backup=true',
		'--hostname',
		HOST,
		// values come from the environment of the docker CLI, not the command line
		...Object.keys(env).flatMap((k) => ['-e', k]),
		...volumes.flatMap((v) => ['-v', v]),
		RESTIC_IMAGE,
		...args
	];
	const log = quiet ? undefined : ctx?.log;
	log?.(`\x1b[2m$ restic ${args.join(' ')}\x1b[0m\n`);
	const start = Date.now();
	const result = await run('docker', docker, {
		env,
		timeout,
		onOutput: log ? (chunk) => log(chunk) : undefined
	});
	// killing the CLI leaves the container running
	if (timeout && Date.now() - start >= timeout) {
		await run('docker', ['rm', '-f', name], { timeout: 30_000 });
	}
	if (!ok.includes(result.code)) throw commandError(result, `restic ${args[0]}`);
	return result;
}

/** "No repository yet" is not an error: nothing was backed up so far. */
const NO_REPOSITORY =
	/repository does not exist|Is there a repository at the following location|config file does not exist/i;

const noRepository = (e: unknown) =>
	e instanceof CommandError &&
	(e.result.code === 10 || NO_REPOSITORY.test(`${e.result.stdout}\n${e.result.stderr}`));

/** repositories known to exist (checked once per start of the app) */
const initialized = new Set<string>();

/** Creates the repository when it doesn't exist yet. */
async function ensureRepository(ctx: JobContext, repo: StoredRepository) {
	const key = `${repo.name}\n${repo.repository}`;
	if (initialized.has(key)) return;
	try {
		await restic(ctx, repo, ['cat', 'config', '--no-lock'], { quiet: true });
	} catch (e) {
		if (!noRepository(e)) throw e;
		ctx.log(`Creating the repository ${repo.name}\n`);
		await restic(ctx, repo, ['init']);
	}
	initialized.add(key);
}

// ---------------------------------------------------------------------------
// projects

/** Backup settings of a project, `null` = not backed up. */
export const projectSettings = (project: ProjectInfo) =>
	readRestic(getSection(project.config, 'restic'));

/** The repositories of the settings that exist, in their order. */
function repositoriesOf(settings: ResticSettings) {
	return settings.repositories.flatMap((name) => getRepository(name) ?? []);
}

/** Local volumes of a project: created by its compose project or mounted by its containers. */
async function projectVolumes(project: ProjectInfo) {
	const [volumes, containers] = await Promise.all([
		listVolumes().catch(() => [] as Volume[]),
		listContainers().catch(() => [] as Container[])
	]);
	const own = containersOf(project, containers);
	const details: ContainerDetails[] = await inspectContainers(own.map((c) => c.id)).catch(() => []);
	const local = new Set(volumes.filter((v) => v.driver === 'local').map((v) => v.name));
	const names = new Set([
		...volumes
			.filter((v) => v.labels['com.docker.compose.project'] === project.composeName)
			.map((v) => v.name),
		...details.flatMap((d) => d.volumes)
	]);
	return [...names].filter((n) => local.has(n)).sort();
}

/** Whether a container of the project runs, by compose project like `docker compose stop` / `up`. */
async function isRunning(project: ProjectInfo) {
	const ps = await run('docker', ['compose', 'ps', '--quiet', '--status', 'running'], {
		cwd: project.dir,
		timeout: 60_000
	});
	return ps.code === 0 && ps.stdout.trim() !== '';
}

/** The schedules with their next run, for the client. */
export const schedulesWithNext = () =>
	listSchedules().map((s) => ({
		...s,
		next: nextRunOf(s.calendar)?.toISOString() ?? null,
		problem: scheduleProblem(s.calendar)
	}));

export async function readProjectBackup(name: string) {
	const project = await loadProject(name);
	const settings = projectSettings(project);
	return {
		settings,
		parseError: project.parseError,
		volumes: await projectVolumes(project),
		/** projects with a database are stopped during backups by default */
		hasDatabase: project.services.some((s) => isDatabaseImage(s.image)),
		dir: project.dir,
		isSelf: project.isSelf,
		/** the repositories a project can be backed up to */
		repositories: repositoryNames(),
		/** the schedules a project can join */
		schedules: schedulesWithNext()
	};
}

/** The projects that joined a schedule, by name: the order they are backed up in. */
export const projectsInSchedule = (projects: ProjectInfo[], schedule: string) =>
	projects
		.filter((p) => projectSettings(p)?.schedule === schedule)
		.map((p) => p.name)
		.sort((a, b) => a.localeCompare(b));

/** Saves the settings, returns a problem with them. */
export async function saveProjectBackup(name: string, settings: ResticSettings | null) {
	if (settings?.schedule && !getSchedule(settings.schedule))
		return `There is no schedule ${settings.schedule}`;
	const project = await loadProject(name);
	const sources = await readSources(project);
	const config = setSection(sources.config, 'restic', resticSection(settings));
	if (JSON.stringify(config) === JSON.stringify(sources.config)) return null;
	await saveSources(project, sources, { config });
	return null;
}

/** the exclude check stops after this many files */
const CHECK_LIMIT = 20_000;

/**
 * What each exclude pattern matches in the project folder, to spot typos: the number of
 * matches, the first one, and whether it matches the project folder (or a parent) itself.
 * Like restic, symlinks are not followed and a matched folder counts once.
 */
export async function checkProjectExclude(name: string, patterns: string[]) {
	const project = await loadProject(name);
	const root = project.dir.replace(/\/+$/, '');
	const tests = resolveExclude(root, patterns).map(excludeMatcher);
	const rootParts = pathParts(root);
	const parents = rootParts.map((_, i) => rootParts.slice(0, i + 1));
	const results = tests.map((test) => ({
		count: 0,
		first: null as string | null,
		all: parents.some(test)
	}));

	let scanned = 0;
	const queue = [{ rel: '', parts: rootParts, covered: results.map((r) => r.all) }];
	for (let head = 0; head < queue.length && scanned < CHECK_LIMIT; head++) {
		const { rel, parts, covered } = queue[head];
		if (covered.every(Boolean)) continue;
		const entries = await readdir(root + rel, { withFileTypes: true }).catch(() => []);
		for (const e of entries) {
			if (++scanned > CHECK_LIMIT) break;
			const child = `${rel}/${e.name}`;
			const childParts = [...parts, e.name];
			const now = [...covered];
			for (let i = 0; i < tests.length; i++) {
				if (now[i] || !tests[i](childParts)) continue;
				now[i] = true;
				results[i].count++;
				results[i].first ??= child;
			}
			if (e.isDirectory()) queue.push({ rel: child, parts: childParts, covered: now });
		}
	}
	return { results, truncated: scanned > CHECK_LIMIT };
}

// ---------------------------------------------------------------------------
// snapshots

const SNAPSHOTS_TIMEOUT = 30_000;

/** A repository by name, 400 otherwise. */
function knownRepository(name: string) {
	return getRepository(name) ?? error(400, `There is no repository ${name}`);
}

/** Snapshots with a tag filter (`a,b` = both tags), without locking the repository. */
async function findSnapshots(repo: StoredRepository, tags: string) {
	const start = Date.now();
	try {
		const res = await restic(null, repo, ['snapshots', '--json', '--no-lock', '--tag', tags], {
			timeout: SNAPSHOTS_TIMEOUT
		});
		return parseSnapshots(res.stdout);
	} catch (e) {
		if (noRepository(e)) return [];
		// restic retries an unreachable repository for minutes without any output
		if (Date.now() - start >= SNAPSHOTS_TIMEOUT) {
			throw new Error(
				`The repository did not answer within ${SNAPSHOTS_TIMEOUT / 1000} s. Is it reachable from Docker?`,
				{ cause: e }
			);
		}
		throw e;
	}
}

/** The snapshots of a project in one repository. */
async function listSnapshots(name: string, repository: string): Promise<Snapshot[]> {
	const snapshots = await findSnapshots(knownRepository(repository), projectTag(name));
	// warm-up snapshots only exist while a backup runs (or when forgetting them failed)
	return snapshots.filter((s) => !s.tags.includes(WARMUP_TAG));
}

/**
 * The snapshots of a project in each of its repositories (all of them when it is not
 * backed up: older snapshots may still be there). An error is per repository.
 */
export async function projectSnapshots(name: string) {
	const project = await loadProject(name);
	const settings = projectSettings(project);
	const names = repositoryNames();
	const repos = settings ? settings.repositories.filter((r) => names.includes(r)) : names;
	return Promise.all(
		repos.map(async (repository) => {
			try {
				return { repository, snapshots: await listSnapshots(name, repository), error: null };
			} catch (e) {
				return { repository, snapshots: [] as Snapshot[], error: errorMessage(e) };
			}
		})
	);
}

// ---------------------------------------------------------------------------
// backups

const done = (text: string) => `\n\x1b[32m✔ ${text}\x1b[0m\n`;

/** Backs up a project to all its repositories (stopping it if set). Runs in a job of the project. */
async function runBackup(project: ProjectInfo, ctx: JobContext, settings: ResticSettings | null) {
	if (!settings) throw new Error(`Backups of ${project.name} are disabled`);
	const repos = repositoriesOf(settings);
	const missing = settings.repositories.filter((r) => !getRepository(r));
	if (!repos.length) {
		throw new Error(`None of the repositories of ${project.name} exists. Add one in the settings.`);
	}
	if (missing.length) ctx.log(`Skipping the missing repositories ${missing.join(', ')}\n`);

	const skip = new Set(settings.excludeVolumes);
	const volumes = (await projectVolumes(project)).filter((v) => !skip.has(v));
	const mounts: Mount[] = [
		{ source: project.dir, target: project.dir, readonly: true },
		...volumes.map((v) => ({ source: v, target: volumePath(v), readonly: true }))
	];
	const paths = [project.dir, ...volumes.map(volumePath)];
	const exclude = resolveExclude(project.dir, settings.exclude).flatMap((e) => ['--exclude', e]);
	const tag = projectTag(project.name);

	const backup = async (repo: StoredRepository, warmup = false) => {
		ctx.log(`\n--- ${warmup ? 'warm-up backup' : 'backup'} to ${repo.name}\n`);
		const tags = warmup ? `${tag},${WARMUP_TAG}` : tag;
		const res = await restic(
			ctx,
			repo,
			['backup', ...RETRY_LOCK, '--host', HOST, '--tag', tags, ...exclude, ...paths],
			// 3: some files could not be read, the snapshot exists
			{ mounts, ok: [0, 3] }
		);
		if (res.code === 3) ctx.log('\x1b[33mSome files could not be read\x1b[0m\n');
	};

	await exclusive(ctx, async () => {
		for (const repo of repos) await ensureRepository(ctx, repo);
		const running = await isRunning(project);
		const stop = settings.stop && !project.isSelf && running;
		if (settings.stop && !stop) {
			ctx.log(project.isSelf ? 'Hamn does not stop itself\n' : 'The project is not running\n');
		}
		if (stop) {
			// append-only repositories keep the warm-up snapshot: there, the project is down longer
			const warmup = repos.filter((r) => r.retention);
			for (const repo of warmup) {
				await backup(repo, true).catch((e) =>
					ctx.log(`The warm-up backup failed, the backup continues: ${errorMessage(e)}\n`)
				);
			}
			ctx.log('\n--- stopping the project\n');
			await ctx.exec('docker', ['compose', 'stop'], { cwd: project.dir });
			try {
				for (const repo of repos) await backup(repo);
			} finally {
				ctx.log('\n--- starting the project\n');
				await composeUp(project, ctx);
			}
			for (const repo of warmup) {
				try {
					const old = await findSnapshots(repo, `${tag},${WARMUP_TAG}`);
					if (old.length)
						await restic(ctx, repo, ['forget', ...RETRY_LOCK, ...old.map((s) => s.id)]);
				} catch (e) {
					ctx.log(
						`Could not forget the warm-up snapshot, the next backup does: ${errorMessage(e)}\n`
					);
				}
			}
		} else {
			for (const repo of repos) await backup(repo);
		}
		for (const repo of repos) {
			if (!repo.retention) continue;
			ctx.log(`\n--- applying the retention of ${repo.name}\n`);
			await restic(ctx, repo, [
				'forget',
				...RETRY_LOCK,
				'--tag',
				tag,
				'--group-by',
				'tags',
				...keepArgs(repo.retention)
			]);
		}
	});
}

/** Starts a backup job of a project, `user` = `null` for scheduled backups. */
export async function backupProject(name: string, user: string | null) {
	const project = await loadProject(name);
	return startJob(project.name, BACKUP_ACTION, user, async (ctx) => {
		try {
			// the latest settings: the job may have waited for another one
			await runBackup(project, ctx, projectSettings(await loadProject(name)));
			ctx.log(done('Backup finished'));
			await logActivity({
				project: project.name,
				type: 'backup',
				level: 'success',
				message: user ? `Backup by ${user}` : 'Scheduled backup'
			});
		} catch (e) {
			await notifyJobFailed(ctx, 'action_failed', BACKUP_ACTION, e);
			throw e;
		}
	});
}

/** Backs up before an update of the project (in the update's job), when set. */
export async function backupBeforeUpdate(project: ProjectInfo, ctx: JobContext) {
	const settings = projectSettings(project);
	if (!settings?.beforeUpdate || repositoriesOf(settings).length === 0) return;
	ctx.log('Backing up before the update\n');
	await runBackup(project, ctx, settings);
	ctx.log('\n');
}

/** Forgets a snapshot of the project, `prune` also removes its data from the repository. */
export async function forgetSnapshot(
	name: string,
	repository: string,
	id: string,
	prune: boolean,
	user: string | null
) {
	const project = await loadProject(name);
	const repo = knownRepository(repository);
	const snapshot = (await listSnapshots(name, repository)).find(
		(s) => s.id === id || s.shortId === id
	);
	if (!snapshot) error(404, 'Snapshot not found');
	return startJob(project.name, `Delete snapshot ${snapshot.shortId}`, user, async (ctx) => {
		try {
			await exclusive(ctx, () =>
				restic(ctx, repo, ['forget', ...RETRY_LOCK, ...(prune ? ['--prune'] : []), snapshot.id])
			);
			ctx.log(done('Snapshot deleted'));
			await logActivity({
				project: project.name,
				type: 'backup',
				level: 'success',
				message: `Deleted snapshot ${snapshot.shortId} from ${repository}${user ? ` by ${user}` : ''}`
			});
		} catch (e) {
			await notifyJobFailed(ctx, 'action_failed', 'Delete snapshot', e);
			throw e;
		}
	});
}

// ---------------------------------------------------------------------------
// repositories

const MAINTENANCE: Record<Maintenance, { action: string; done: string; args: string[] }> = {
	// only stale locks: older than 30 min or of a process that is gone
	unlock: { action: 'Unlock', done: 'unlocked', args: ['unlock'] },
	'unlock-all': {
		action: 'Unlock',
		done: 'unlocked (all locks)',
		args: ['unlock', '--remove-all']
	},
	check: { action: 'Check', done: 'checked', args: ['check', ...RETRY_LOCK] },
	prune: { action: 'Prune', done: 'pruned', args: ['prune', ...RETRY_LOCK] }
};

/** Runs a maintenance command on a whole repository, `user` = `null` for a scheduled prune. */
export function maintainRepository(repository: string, kind: Maintenance, user: string | null) {
	const repo = knownRepository(repository);
	const { args } = MAINTENANCE[kind];
	const action = `${MAINTENANCE[kind].action} repository ${repository}`;
	const message = `Repository ${repository} ${MAINTENANCE[kind].done}`;
	return startJob(REPOSITORIES_JOB, action, user, async (ctx) => {
		try {
			const command = () => restic(ctx, repo, args);
			// unlock must not wait for the backup whose lock it removes
			await (kind.startsWith('unlock') ? command() : exclusive(ctx, command));
			ctx.log(done(message));
			await logActivity({
				project: null,
				type: 'backup',
				level: 'success',
				message: `${message}${user ? ` by ${user}` : ''}`
			});
		} catch (e) {
			await notifyJobFailed(ctx, 'action_failed', action, e);
			throw e;
		}
	});
}

// ---------------------------------------------------------------------------
// restore

interface RestoreOptions {
	repository: string;
	snapshot: string;
	files: boolean;
	volumes: string[];
	/** remove files that are not in the snapshot */
	delete: boolean;
}

export async function restoreProject(name: string, options: RestoreOptions, user: string | null) {
	const project = await loadProject(name);
	if (project.isSelf) error(400, 'Hamn cannot restore its own project. Use restic directly.');
	if (!project.composeFile) error(400, 'Project has no compose file');
	if (!options.files && options.volumes.length === 0) error(400, 'Nothing selected to restore');
	const repo = knownRepository(options.repository);
	const [snapshots, running] = await Promise.all([
		listSnapshots(name, repo.name),
		isRunning(project)
	]);
	const snapshot = snapshots.find(
		(s) => s.id === options.snapshot || s.shortId === options.snapshot
	);
	if (!snapshot) error(404, 'Snapshot not found');
	const volumePaths = options.volumes.map(volumePath);
	const paths = options.files ? [project.dir, ...volumePaths] : volumePaths;
	const missing = paths.find((p) => !snapshot.paths.includes(p));
	if (missing) error(400, `The snapshot does not contain ${missing}`);

	const job = startJob(project.name, `Restore ${snapshot.shortId}`, user, async (ctx) => {
		const dc = (args: string[]) => ctx.exec('docker', ['compose', ...args], { cwd: project.dir });
		const restore = (mount: Mount, exclude: string[] = []) =>
			restic(
				ctx,
				repo,
				[
					'restore',
					...RETRY_LOCK,
					`${snapshot.id}:${mount.target}`,
					'--target',
					mount.target,
					...(options.delete ? ['--delete'] : []),
					...exclude.flatMap((e) => ['--exclude', e])
				],
				{ mounts: [mount] }
			);
		try {
			await exclusive(ctx, async () => {
				await dc(['down']);
				// the files first: the restored compose file decides which volumes exist
				if (options.files) {
					// inside the restored folder `/` is the project folder, like in the settings:
					// excluded files are neither restored nor deleted
					await restore(
						{ source: project.dir, target: project.dir },
						projectSettings(project)?.exclude ?? []
					);
				}
				if (options.volumes.length) {
					// creates missing volumes (with the compose labels) without starting anything
					await dc(['up', '--no-start']);
					for (const v of options.volumes) await restore({ source: v, target: volumePath(v) });
				}
			});
			ctx.log(done('Restore finished'));
			await logActivity({
				project: project.name,
				type: 'restore',
				level: 'success',
				message: `Restored snapshot ${snapshot.shortId}${user ? ` by ${user}` : ''}`
			});
		} catch (e) {
			await notifyJobFailed(ctx, 'action_failed', 'Restore', e);
			throw e;
		}
	});
	// it was running before: start it again once the restore succeeded
	if (running) {
		void waitForJob(job).then(async (finished) => {
			if (finished.status === 'success') await runProjectAction(name, 'up', user).catch(() => {});
		});
	}
	return job;
}
