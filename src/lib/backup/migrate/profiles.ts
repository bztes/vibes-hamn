import { isMap, isScalar, parseDocument } from 'yaml';
import { DEFAULT_REPOSITORY, type Retention } from '../restic';

/** `conf/profiles.yaml` of the restic project of older versions (see `migrate.server.ts`). */

const keep = (value: unknown) =>
	typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0;

const plain = (value: unknown) =>
	isMap(value) ? (value.toJSON() as Record<string, unknown>) : null;

/** The repositories of a `profiles.yaml`: the profiles with a `repository`, `default` first. */
export function readProfiles(text: string) {
	const doc = parseDocument(text);
	if (doc.errors.length) throw new Error(`profiles.yaml is invalid: ${doc.errors[0].message}`);
	if (!isMap(doc.contents)) throw new Error('profiles.yaml is empty');
	const result: {
		name: string;
		repository: string;
		passwordFile: string;
		env: Record<string, string>;
		retention: Retention | null;
		pruneSchedule: string;
	}[] = [];
	for (const item of doc.contents.items) {
		const key = isScalar(item.key) ? item.key.value : item.key;
		// generated profiles: project-<name>[@<repo>], warmup-…, prune[@<repo>]
		if (typeof key !== 'string' || key.includes('@') || key === 'prune') continue;
		if (key.startsWith('project-') || key.startsWith('warmup-')) continue;
		const profile = plain(item.value);
		if (!profile || typeof profile.repository !== 'string') continue;
		const retention = profile.retention as Record<string, unknown> | undefined;
		const prune = key === DEFAULT_REPOSITORY ? 'prune' : `prune@${key}`;
		const schedule = doc.getIn([prune, 'prune', 'schedule']);
		const env = profile.env && typeof profile.env === 'object' ? profile.env : {};
		result.push({
			name: key,
			repository: profile.repository,
			passwordFile: typeof profile['password-file'] === 'string' ? profile['password-file'] : '',
			env: Object.fromEntries(Object.entries(env).map(([k, v]) => [k.toUpperCase(), String(v)])),
			retention:
				retention && typeof retention === 'object'
					? {
							keepDaily: keep(retention['keep-daily']),
							keepWeekly: keep(retention['keep-weekly']),
							keepMonthly: keep(retention['keep-monthly'])
						}
					: null,
			pruneSchedule: typeof schedule === 'string' ? schedule : ''
		});
	}
	return result.sort(
		(a, b) => Number(b.name === DEFAULT_REPOSITORY) - Number(a.name === DEFAULT_REPOSITORY)
	);
}
