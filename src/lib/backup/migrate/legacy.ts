import { getSection, isObject, type Json, type ProjectConfig } from '#lib/project-config.js';
import { readRestic, SCHEDULE_KEY, type ResticSettings } from '../restic';
import { KEYWORDS, scheduleProblem } from '../schedule';
import { isDatabaseImage } from '../stop';

/**
 * Backup settings of older versions, converted at startup (see `migrate.server.ts`):
 * - `schedule`: a calendar expression per project, now the project joins a shared schedule
 * - `services`: single services were paused or stopped, now the whole project is stopped
 * - the `restic-hooks` section: hooks dumped databases and excluded their volumes, now the
 *   project is stopped and the volumes are backed up again
 */
export const HOOKS_SECTION = 'restic-hooks';

/** A schedule as stored in `backups.json`. */
interface Schedule {
	name: string;
	calendar: string;
}

/** The calendar expression of a project of an older version, `null` = none. */
export function legacyCalendar(section: Json | null): string | null {
	if (!section || SCHEDULE_KEY in section || typeof section.schedule !== 'string') return null;
	return section.schedule.trim() || null;
}

/** Whether single services were paused or stopped during backups. */
const legacyServices = (section: Json | null) =>
	!!section && isObject(section.services) && Object.keys(section.services).length > 0;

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
 * excluded their volumes from the backup. The hooks don't run anymore: the project is stopped
 * instead and the volumes of the databases with hooks are backed up again.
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
		stop: true
	};
}

/**
 * The schedule for the calendar expression of an older version: the one named like its
 * keyword or with the same calendar, `''` = invalid (backed up manually), `null` = none yet.
 */
export function matchSchedule(expression: string, schedules: Schedule[]): string | null {
	const keyword = expression.toLowerCase();
	if (keyword in KEYWORDS) return schedules.find((s) => s.name === keyword)?.name ?? null;
	if (scheduleProblem(expression)) return '';
	return schedules.find((s) => s.calendar === expression)?.name ?? null;
}

/** Keywords of older versions ran at midnight, their schedules at 02:00. */
const keywordCalendar = (keyword: string) => KEYWORDS[keyword].replace(' 00:00:00', ' 02:00');

/** The schedule for a calendar expression of an older version, added to `schedules` if new. */
function scheduleFor(expression: string, schedules: Schedule[]) {
	const match = matchSchedule(expression, schedules);
	if (match !== null) return match;
	const keyword = expression.toLowerCase();
	let n = 1;
	while (schedules.some((s) => s.name === `schedule${n}`)) n++;
	const schedule =
		keyword in KEYWORDS
			? { name: keyword, calendar: keywordCalendar(keyword) }
			: { name: `schedule${n}`, calendar: expression };
	schedules.push(schedule);
	return schedule.name;
}

export interface LegacyProject {
	config: ProjectConfig;
	compose: Json | null;
	composeName: string;
}

/**
 * The backup settings of a project of an older version in the current format, `undefined` =
 * nothing to convert. Schedules it needs are added to `schedules`.
 */
export function convertSettings(
	project: LegacyProject,
	schedules: Schedule[]
): ResticSettings | null | undefined {
	const section = getSection(project.config, 'restic');
	const hooks = getSection(project.config, HOOKS_SECTION);
	const calendar = legacyCalendar(section);
	if (!calendar && !hooks && !legacyServices(section)) return undefined;
	let settings = readRestic(section);
	if (!settings) return null;
	if (calendar) settings = { ...settings, schedule: scheduleFor(calendar, schedules) };
	if (legacyServices(section)) settings = { ...settings, stop: true };
	if (hooks)
		settings = withoutLegacyHooks(
			settings,
			Object.keys(hooks),
			project.compose,
			project.composeName
		);
	return settings;
}
