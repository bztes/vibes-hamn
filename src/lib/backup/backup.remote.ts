import * as v from 'valibot';
import { command, query } from '$app/server';
import { requireAdmin, requireUser, requireUserCommand } from '#lib/server/auth.js';
import { and, eq, inArray, max, or } from 'drizzle-orm';
import { db, logActivity } from '#lib/server/db/index.js';
import { activity } from '#lib/server/db/schema.js';
import { failedTitle } from '#lib/server/notify.js';
import { listProjects, NAME_RE } from '#lib/server/projects.js';
import { getFiles } from '#lib/remote/projects.remote.js';
import {
	backupProject,
	checkProjectExclude,
	errorMessage,
	forgetSnapshot,
	maintainRepository,
	schedulesWithNext,
	projectSettings,
	projectsInSchedule,
	projectSnapshots,
	readProjectBackup,
	restoreProject,
	saveProjectBackup
} from './backup.server';
import {
	getRepository,
	getSchedule,
	listRepositories,
	listSchedules,
	publicRepository,
	repositoryNames,
	saveRepositories,
	saveSchedules
} from './repositories.server';
import { nextRunOf, scheduleProblem } from './schedule';
import {
	BACKUP_ACTION,
	ENV_NAME,
	MAINTENANCE_KINDS,
	parseRepository,
	REPOSITORY_NAME,
	repositoryNameProblem,
	repositoryProblem,
	type RepositorySettings
} from './restic';

const projectName = v.pipe(v.string(), v.regex(NAME_RE, 'Invalid project name'));
const keep = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(1000));
const repositoryName = v.pipe(v.string(), v.regex(REPOSITORY_NAME, 'Invalid repository'));
const lines = v.array(v.pipe(v.string(), v.trim(), v.nonEmpty()));
const schedule = v.pipe(v.string(), v.trim(), v.maxLength(200));

export const getBackup = query(projectName, async (name) => {
	requireUser();
	return readProjectBackup(name);
});

export const getSnapshots = query(projectName, async (name) => {
	requireUser();
	try {
		return { repositories: await projectSnapshots(name), error: null };
	} catch (e) {
		return { repositories: [], error: errorMessage(e) };
	}
});

/** The backup plans of all projects, for the Backups page. */
export const getBackupPlans = query(async () => {
	requireUser();
	const projects = await listProjects();
	// the latest successful or failed (logged by `notifyJobFailed`) backup of each project
	const latest = db
		.select({ id: max(activity.id) })
		.from(activity)
		.where(
			or(
				and(eq(activity.type, 'backup'), eq(activity.level, 'success')),
				and(
					eq(activity.type, 'action_failed'),
					inArray(
						activity.message,
						projects.map((p) => failedTitle(BACKUP_ACTION, p.name))
					)
				)
			)
		)
		.groupBy(activity.project);
	const rows = await db.select().from(activity).where(inArray(activity.id, latest));
	const last = new Map(
		rows.flatMap((r) =>
			r.project
				? [
						[
							r.project,
							{ ok: r.type === 'backup', at: r.createdAt.toISOString(), message: r.message }
						] as const
					]
				: []
		)
	);
	const known = new Set(repositoryNames());
	return {
		schedules: schedulesWithNext(),
		/** by name: the order the projects of a schedule are backed up in */
		plans: projects
			.map((p) => {
				const settings = projectSettings(p);
				return {
					name: p.name,
					settings,
					/** repositories of the settings that were removed */
					missing: settings?.repositories.filter((r) => !known.has(r)) ?? [],
					/** the latest backup still in the activity log */
					last: last.get(p.name) ?? null
				};
			})
			.sort((a, b) => a.name.localeCompare(b.name))
	};
});

export const checkExclude = query(
	v.object({ name: projectName, patterns: v.pipe(lines, v.maxLength(200)) }),
	async ({ name, patterns }) => {
		requireUser();
		return checkProjectExclude(name, patterns);
	}
);

/** The next run of a schedule, or what is wrong with it (as the user types). */
export const checkSchedule = query(schedule, async (expression) => {
	requireUser();
	const problem = scheduleProblem(expression);
	return { problem, next: problem ? null : (nextRunOf(expression)?.toISOString() ?? null) };
});

export const saveBackup = command(
	v.object({
		name: projectName,
		settings: v.nullable(
			v.object({
				schedule,
				exclude: lines,
				excludeVolumes: lines,
				beforeUpdate: v.boolean(),
				repositories: v.pipe(v.array(repositoryName), v.minLength(1, 'Choose a repository')),
				stop: v.boolean()
			})
		)
	}),
	async ({ name, settings }) => {
		const me = requireUserCommand();
		const problem = await saveProjectBackup(name, settings);
		void getBackup(name).refresh();
		void getBackupPlans().refresh();
		if (problem) return { error: problem };
		await logActivity({
			project: name,
			type: 'edit',
			message: `Backups ${settings ? 'configured' : 'disabled'} by ${me.username}`
		});
		void getFiles(name).refresh();
		return { error: null };
	}
);

export const backupNow = command(projectName, async (name) => {
	const me = requireUserCommand();
	const job = await backupProject(name, me.username);
	return { jobId: job.id };
});

const snapshotId = v.pipe(v.string(), v.regex(/^[0-9a-f]{8,64}$/, 'Invalid snapshot id'));

export const deleteSnapshot = command(
	v.object({
		name: projectName,
		repository: repositoryName,
		snapshot: snapshotId,
		prune: v.boolean()
	}),
	async ({ name, repository, snapshot, prune }) => {
		const me = requireUserCommand();
		const job = await forgetSnapshot(name, repository, snapshot, prune, me.username);
		return { jobId: job.id };
	}
);

export const restoreSnapshot = command(
	v.object({
		name: projectName,
		repository: repositoryName,
		snapshot: snapshotId,
		files: v.boolean(),
		volumes: v.array(v.pipe(v.string(), v.regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/))),
		delete: v.boolean()
	}),
	async ({ name, ...options }) => {
		const me = requireUserCommand();
		const job = await restoreProject(name, options, me.username);
		void getFiles(name).refresh();
		return { jobId: job.id };
	}
);

// ---------------------------------------------------------------------------
// repositories (settings)

export const getRepositories = query(async () => {
	requireUser();
	const projects = await listProjects();
	const chosen = projects.map((p) => ({
		name: p.name,
		repositories: projectSettings(p)?.repositories ?? []
	}));
	return listRepositories().map((r) => ({
		...publicRepository(r),
		/** projects backed up to it */
		projects: chosen.filter((p) => p.repositories.includes(r.name)).map((p) => p.name)
	}));
});

const retention = v.nullable(v.object({ keepDaily: keep, keepWeekly: keep, keepMonthly: keep }));

/** Problem with the settings of a repository, `null` = fine. */
function settingsProblem(settings: RepositorySettings) {
	const problem =
		settings.retention && settings.pruneSchedule ? scheduleProblem(settings.pruneSchedule) : null;
	return problem && `Prune schedule: ${problem}`;
}

async function settingsChanged(message: string) {
	void getRepositories().refresh();
	void getBackupPlans().refresh();
	await logActivity({ project: null, type: 'edit', message });
}

export const saveRepositorySettings = command(
	v.object({ repository: repositoryName, retention, pruneSchedule: schedule }),
	async ({ repository, ...settings }) => {
		const me = requireAdmin();
		if (!getRepository(repository)) return { error: `There is no repository ${repository}` };
		const problem = settingsProblem(settings);
		if (problem) return { error: problem };
		await saveRepositories((repos) =>
			repos.map((r) => (r.name === repository ? { ...r, ...settings } : r))
		);
		await settingsChanged(`Repository ${repository} edited by ${me.username}`);
		return { error: null };
	}
);

const env = v.record(v.pipe(v.string(), v.regex(ENV_NAME)), v.string());

export const addBackupRepository = command(
	v.object({
		name: v.pipe(v.string(), v.trim()),
		repository: v.pipe(v.string(), v.trim()),
		password: v.pipe(v.string(), v.trim(), v.nonEmpty('Enter a repository password')),
		env: v.optional(env, {}),
		retention,
		pruneSchedule: schedule
	}),
	async ({ name, repository, password, env, ...settings }) => {
		const me = requireAdmin();
		const problem =
			repositoryNameProblem(name, repositoryNames()) ??
			repositoryProblem(repository) ??
			settingsProblem(settings);
		if (problem) return { error: problem };
		await saveRepositories((repos) => [
			...repos,
			{
				name,
				repository,
				password,
				env: repositoryEnv(repository, env, {}),
				...settings
			}
		]);
		await settingsChanged(`Repository ${name} added by ${me.username}`);
		return { error: null };
	}
);

/**
 * The environment of a repository from the editor: empty values keep the stored ones (the
 * browser never gets them), variables left out are removed. A folder on this host needs none.
 */
function repositoryEnv(
	repository: string,
	edited: Record<string, string>,
	stored: Record<string, string>
) {
	if (parseRepository(repository)?.backend === 'local') return {};
	const env: Record<string, string> = {};
	for (const [key, value] of Object.entries(edited)) {
		const kept = value || stored[key];
		if (kept) env[key] = kept;
	}
	return env;
}

/**
 * Points a repository to a new location and/or changes its credentials. The encryption
 * password stays: the location has to hold the same repository.
 */
export const saveRepositoryConnection = command(
	v.object({
		repository: repositoryName,
		url: v.pipe(v.string(), v.trim()),
		env
	}),
	async ({ repository, url, env }) => {
		const me = requireAdmin();
		const current = getRepository(repository);
		if (!current) return { error: `There is no repository ${repository}` };
		const problem = repositoryProblem(url);
		if (problem) return { error: problem };
		const next = repositoryEnv(url, env, current.env);
		await saveRepositories((repos) =>
			repos.map((r) => (r.name === repository ? { ...r, repository: url, env: next } : r))
		);
		await settingsChanged(`Connection of repository ${repository} edited by ${me.username}`);
		return { error: null };
	}
);

export const removeBackupRepository = command(repositoryName, async (repository) => {
	const me = requireAdmin();
	await saveRepositories((repos) => repos.filter((r) => r.name !== repository));
	await settingsChanged(`Repository ${repository} removed by ${me.username}`);
	return { error: null };
});

export const repositoryMaintenance = command(
	v.object({
		repository: repositoryName,
		kind: v.picklist(MAINTENANCE_KINDS)
	}),
	async ({ repository, kind }) => {
		const me = requireAdmin();
		const job = maintainRepository(repository, kind, me.username);
		return { jobId: job.id };
	}
);

// ---------------------------------------------------------------------------
// schedules

const calendar = v.pipe(schedule, v.nonEmpty('Enter when the schedule runs'));

export const addSchedule = command(
	v.object({ name: v.pipe(v.string(), v.trim()), calendar }),
	async ({ name, calendar }) => {
		const me = requireAdmin();
		const problem =
			repositoryNameProblem(
				name,
				listSchedules().map((s) => s.name),
				{ what: 'schedule', example: 'nightly' }
			) ?? scheduleProblem(calendar);
		if (problem) return { error: problem };
		await saveSchedules((schedules) => [...schedules, { name, calendar }]);
		await settingsChanged(`Schedule ${name} (${calendar}) added by ${me.username}`);
		return { error: null };
	}
);

export const saveSchedule = command(
	v.object({ name: repositoryName, calendar }),
	async ({ name, calendar }) => {
		const me = requireAdmin();
		if (!getSchedule(name)) return { error: `There is no schedule ${name}` };
		const problem = scheduleProblem(calendar);
		if (problem) return { error: problem };
		await saveSchedules((schedules) =>
			schedules.map((s) => (s.name === name ? { ...s, calendar } : s))
		);
		await settingsChanged(`Schedule ${name} changed to ${calendar} by ${me.username}`);
		return { error: null };
	}
);

export const removeSchedule = command(repositoryName, async (name) => {
	const me = requireAdmin();
	const used = projectsInSchedule(await listProjects(), name);
	if (used.length)
		return { error: `${used.join(', ')} ${used.length === 1 ? 'uses' : 'use'} this schedule` };
	await saveSchedules((schedules) => schedules.filter((s) => s.name !== name));
	await settingsChanged(`Schedule ${name} removed by ${me.username}`);
	return { error: null };
});
