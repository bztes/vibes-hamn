import { waitForJob } from '#lib/server/jobs.js';
import { listProjects } from '#lib/server/projects.js';
import { backupProject, maintainRepository, projectsInSchedule } from './backup.server';
import { migrateBackups } from './migrate/migrate.server';
import {
	hasSchedules,
	lastCheck,
	listRepositories,
	listSchedules,
	saveSchedules,
	setLastCheck
} from './repositories.server';
import { DEFAULT_SCHEDULE } from './restic';
import { nextRunOf } from './schedule';

/**
 * Runs the scheduled backups and prunes. Every minute it starts what was due since the last
 * check, so runs missed while the app was down are caught up once (up to `CATCH_UP` back).
 * When a schedule is due, its projects are backed up one after the other, by name.
 */
const INTERVAL = 60_000;
const CATCH_UP = 7 * 24 * 3600_000;

/** Whether a calendar expression had a run in (`after`, `now`]; an invalid one never runs. */
function due(expression: string, after: Date, now: Date) {
	const next = nextRunOf(expression, after);
	return !!next && next <= now;
}

/** schedules whose backups are still running */
const running = new Set<string>();

/** Backs up the projects of a schedule one after the other. */
async function runSchedule(schedule: string, projects: string[]) {
	if (running.has(schedule)) {
		console.warn(`backups: ${schedule} is still running, skipping this run`);
		return;
	}
	running.add(schedule);
	try {
		for (const name of projects) {
			try {
				await waitForJob(await backupProject(name, null));
			} catch (e) {
				console.error(`scheduled backup of ${name} failed to start`, e);
			}
		}
	} finally {
		running.delete(schedule);
	}
}

async function tick() {
	const now = new Date();
	const stored = lastCheck();
	const after =
		stored && stored <= now ? new Date(Math.max(stored.getTime(), now.getTime() - CATCH_UP)) : now;
	await setLastCheck(now).catch(() => {}); // logged by the store

	const schedules = listSchedules().filter((s) => due(s.calendar, after, now));
	const prunes = listRepositories().filter(
		(r) => r.retention && r.pruneSchedule && due(r.pruneSchedule, after, now)
	);

	if (schedules.length) {
		const projects = await listProjects();
		for (const schedule of schedules) {
			const names = projectsInSchedule(projects, schedule.name);
			if (names.length) void runSchedule(schedule.name, names);
		}
	}
	for (const repo of prunes) {
		try {
			maintainRepository(repo.name, 'prune', null);
		} catch (e) {
			console.error(`scheduled prune of ${repo.name} failed to start`, e);
		}
	}
}

let started = false;
let timer: NodeJS.Timeout | undefined;

/** Converts the backups of older versions, then schedules the backups. */
export async function startBackups() {
	if (started) return;
	started = true;
	// nothing may read the settings of older versions
	await migrateBackups();
	if (!hasSchedules()) {
		await saveSchedules(() => [{ ...DEFAULT_SCHEDULE }]).catch(() => {}); // logged by the store
	}
	await tick().catch((e) => console.error('backup scheduler', e));
	timer = setInterval(
		() => void tick().catch((e) => console.error('backup scheduler', e)),
		INTERVAL
	);
	timer.unref();
}

// dev: a reloaded module must not keep scheduling with the old code next to the new one
import.meta.hot?.dispose(() => clearInterval(timer));
