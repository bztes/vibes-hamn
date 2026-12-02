import path from 'node:path';
import { dataDir } from '#lib/server/db/index.js';
import { jsonFile } from '#lib/server/json-file.js';
import type { RepositoryConfig } from './restic';

/**
 * The backup repositories and schedules are app settings: `backups.json` in the data folder
 * (mode 600, it holds the repository passwords), next to `config.json`. It also remembers when
 * the scheduler last looked for due backups, to catch up on runs missed while the app was down.
 */
export interface StoredRepository extends RepositoryConfig {
	/** encrypts the repository */
	password: string;
	/** environment of restic, e.g. credentials of the REST server or S3 */
	env: Record<string, string>;
}

/** Projects join a schedule; when it is due, they are backed up one after the other. */
export interface StoredSchedule {
	name: string;
	/** calendar expression, see `schedule.ts` */
	calendar: string;
}

interface BackupStore {
	repositories: StoredRepository[];
	/** `null` = the default schedule was not created yet (on the first start) */
	schedules: StoredSchedule[] | null;
	/** ISO time of the last scheduler check */
	checkedAt: string | null;
}

const file = path.join(dataDir, 'backups.json');

const store = jsonFile<BackupStore>(file, (raw) => ({
	repositories: Array.isArray(raw.repositories) ? raw.repositories : [],
	schedules: Array.isArray(raw.schedules) ? raw.schedules : null,
	checkedAt: typeof raw.checkedAt === 'string' ? raw.checkedAt : null
}));
const load = store.get;
const update = store.update;

/** Whether `backups.json` exists (it doesn't before the restic project was imported). */
export const hasStore = store.exists;

/** The repositories, in the order they were added. */
export const listRepositories = (): StoredRepository[] => load().repositories;

export const getRepository = (name: string) =>
	listRepositories().find((r) => r.name === name) ?? null;

export const repositoryNames = () => listRepositories().map((r) => r.name);

export function saveRepositories(fn: (repositories: StoredRepository[]) => StoredRepository[]) {
	return update((store) => {
		// only repositories with a retention are pruned
		store.repositories = fn(store.repositories).map((r) =>
			r.retention ? r : { ...r, pruneSchedule: '' }
		);
	});
}

/** The schedules, in the order they were added. */
export const listSchedules = (): StoredSchedule[] => load().schedules ?? [];

export const getSchedule = (name: string) => listSchedules().find((s) => s.name === name) ?? null;

/** Whether the schedules were created (the default one, on the first start). */
export const hasSchedules = () => load().schedules !== null;

export function saveSchedules(fn: (schedules: StoredSchedule[]) => StoredSchedule[]) {
	return update((store) => {
		store.schedules = fn(store.schedules ?? []);
	});
}

export const lastCheck = () => {
	const at = load().checkedAt;
	return at ? new Date(at) : null;
};

export function setLastCheck(at: Date) {
	return update((store) => {
		store.checkedAt = at.toISOString();
	});
}

/** The repositories as the client sees them: without password and credentials. */
export const publicRepository = ({
	name,
	repository,
	retention,
	pruneSchedule,
	env
}: StoredRepository) => ({
	name,
	repository,
	retention,
	pruneSchedule,
	/** names of the environment variables, their values stay on the server */
	envKeys: Object.keys(env)
});
