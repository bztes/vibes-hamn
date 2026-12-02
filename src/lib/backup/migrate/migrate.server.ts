import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { logActivity } from '#lib/server/db/index.js';
import { parseImageRef } from '#lib/server/docker.js';
import { run } from '#lib/server/exec.js';
import { listProjects, readSources, saveSources, type ProjectInfo } from '#lib/server/projects.js';
import { parseDotenv } from '#lib/env.js';
import { getSection, setSection } from '#lib/project-config.js';
import { ENV_NAME, resticSection } from '../restic';
import { convertSettings, HOOKS_SECTION, legacyCalendar } from './legacy';
import { readProfiles } from './profiles';
import {
	hasStore,
	listSchedules,
	saveRepositories,
	saveSchedules,
	type StoredRepository
} from '../repositories.server';

/**
 * Older versions ran resticprofile with crond in a restic project (a template): its
 * `conf/profiles.yaml` held the repositories, `conf/password*` their passwords and `.env`
 * the credentials of remote repositories. On the first start without `backups.json`, the
 * repositories are imported and the restic project is stopped, so its crond doesn't run the
 * backups a second time. The project itself stays (it can be removed by hand).
 */
const CONF_DIR = 'conf';
const MAIN_FILE = 'profiles.yaml';
/** where the restic container saw `conf/` */
const CONTAINER_CONF = '/resticprofile';
/** variables of the old `.env` that were not meant for restic */
const NOT_RESTIC = new Set(['TZ', 'DOCKER_SOCKET']);

/** A restic project of an older version: resticprofile and a `conf/profiles.yaml`. */
function isResticProject(project: ProjectInfo) {
	return (
		project.services.some(
			(s) => !!s.image && parseImageRef(s.image).repository === 'creativeprojects/resticprofile'
		) && existsSync(path.join(project.dir, CONF_DIR, MAIN_FILE))
	);
}

/** Host path of a password file of the old profiles. */
function passwordPath(conf: string, file: string) {
	if (file.startsWith(`${CONTAINER_CONF}/`))
		return path.join(conf, file.slice(CONTAINER_CONF.length));
	return path.isAbsolute(file) ? null : path.join(conf, file);
}

async function importProject(project: ProjectInfo) {
	const conf = path.join(project.dir, CONF_DIR);
	const profiles = readProfiles(await readFile(path.join(conf, MAIN_FILE), 'utf8'));
	const dotenv = parseDotenv(
		await readFile(path.join(project.dir, '.env'), 'utf8').catch(() => '')
	);
	const shared = Object.fromEntries(
		Object.entries(dotenv).filter(([k]) => ENV_NAME.test(k) && !NOT_RESTIC.has(k))
	);
	const imported: StoredRepository[] = [];
	const skipped: string[] = [];
	for (const p of profiles) {
		const file = p.passwordFile ? passwordPath(conf, p.passwordFile) : null;
		const password = file ? (await readFile(file, 'utf8').catch(() => '')).trim() : '';
		if (!password) {
			skipped.push(p.name);
			continue;
		}
		imported.push({
			name: p.name,
			repository: p.repository,
			password,
			// credentials of the .env applied to every profile
			env: { ...shared, ...p.env },
			retention: p.retention,
			pruneSchedule: p.pruneSchedule
		});
	}
	await saveRepositories(() => imported);
	// its crond would run the backups too
	const stop = await run('docker', ['compose', 'stop'], { cwd: project.dir, timeout: 120_000 });
	const names = imported.map((r) => r.name).join(', ') || 'none';
	await logActivity({
		project: project.name,
		type: 'backup',
		level: skipped.length || stop.code !== 0 ? 'warning' : 'info',
		message:
			`Backups now run in Hamn. Imported the repositories ${names} into the settings` +
			(skipped.length ? `, skipped ${skipped.join(', ')} (no password file)` : '') +
			(stop.code === 0
				? `. ${project.name} was stopped and can be removed.`
				: `. Stop ${project.name}, otherwise it backs up too: ${stop.stderr.trim()}`)
	});
	console.log(`backups: imported the repositories ${names} from ${project.name}`);
}

/** Imports the repositories of an older restic project, until `backups.json` exists. */
async function migrateResticProject() {
	if (hasStore()) return;
	const project = (await listProjects()).find(isResticProject);
	if (project) {
		try {
			await importProject(project);
			return;
		} catch (e) {
			// tried again with the next start
			console.error(`backups: could not import the restic project ${project.name}`, e);
			return;
		}
	}
	// nothing to import
	await saveRepositories((r) => r);
}

/**
 * Converts the backup settings of all projects of older versions (see `legacy.ts`), at every
 * start: a project restored from an older backup may bring them back.
 */
async function migrateProjects() {
	const projects = (await listProjects()).sort((a, b) => a.name.localeCompare(b.name));
	const existing = listSchedules();
	const schedules = [...existing];
	const converted = projects.flatMap((project) => {
		const settings = convertSettings(project, schedules);
		return settings === undefined ? [] : [{ project, settings }];
	});
	if (schedules.length > existing.length) {
		// before the projects join them
		await saveSchedules(() => schedules);
		const added = schedules.slice(existing.length);
		console.log(`backups: created the schedules ${added.map((s) => s.name).join(', ')}`);
	}

	const failed: string[] = [];
	for (const { project, settings } of converted) {
		try {
			const sources = await readSources(project);
			const config = setSection(
				setSection(sources.config, 'restic', resticSection(settings)),
				HOOKS_SECTION,
				null
			);
			await saveSources(project, sources, { config });
		} catch (e) {
			// tried again with the next start
			console.error(`backups: could not convert the settings of ${project.name}`, e);
			failed.push(project.name);
		}
	}
	const done = converted.filter((c) => !failed.includes(c.project.name));
	if (!done.length) return;
	const used = schedules.filter((s) => done.some((c) => c.settings?.schedule === s.name));
	// an invalid calendar
	const manual = done
		.filter((c) => legacyCalendar(getSection(c.project.config, 'restic')) && !c.settings?.schedule)
		.map((c) => c.project.name);
	const hooked = done
		.filter((c) => getSection(c.project.config, HOOKS_SECTION))
		.map((c) => c.project.name);
	await logActivity({
		project: null,
		type: 'backup',
		level: manual.length || hooked.length ? 'warning' : 'info',
		message:
			`Converted the backup settings of ${done.map((c) => c.project.name).join(', ')}` +
			(used.length
				? `. They joined the shared schedules ${used.map((s) => `${s.name} (${s.calendar})`).join(', ')}`
				: '') +
			(manual.length
				? `. ${manual.join(', ')} ${manual.length === 1 ? 'has' : 'have'} no schedule and ${manual.length === 1 ? 'is' : 'are'} backed up manually.`
				: '') +
			(hooked.length
				? `. The backup hooks of ${hooked.join(', ')} were removed: the projects are stopped during backups instead. Older snapshots hold database dumps in .backup/, load them by hand after a restore.`
				: '')
	});
}

/** Converts what older versions left (repositories, project settings), at every start. */
export async function migrateBackups() {
	await migrateResticProject().catch((e) => console.error('backups: migration failed', e));
	await migrateProjects().catch((e) => console.error('backups: migration failed', e));
}
