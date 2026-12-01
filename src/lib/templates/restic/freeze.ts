import { isObject } from '#lib/project-config.js';

/**
 * Services can be paused or stopped during backups, so their volumes are backed up in a
 * consistent state (e.g. a database). The backup then runs twice:
 *
 * 1. a warm-up backup while everything runs: it reads and uploads almost all data,
 * 2. the services are paused / stopped and the real backup runs. It only reads what
 *    changed since the warm-up, so the services are down for a short time,
 * 3. the services are resumed and the (possibly inconsistent) warm-up snapshot is forgotten.
 *
 * - pause: `docker pause`, the processes are frozen. The files are as after a power loss,
 *   databases recover from that by design. Resumes instantly.
 * - stop: `docker stop`, the services shut down cleanly.
 *
 * Only containers that were running are paused or stopped, and only those are resumed.
 */
const MODES = {
	pause: {
		state: 'paused',
		/** docker status of a container this mode froze */
		status: 'paused',
		verb: 'Pausing',
		resume: 'unpause',
		resuming: 'Unpausing the paused services'
	},
	stop: {
		state: 'stopped',
		status: 'exited',
		verb: 'Stopping',
		resume: 'start',
		resuming: 'Starting the stopped services'
	}
} as const;
export type ServiceMode = keyof typeof MODES;
export const SERVICE_MODES = Object.keys(MODES) as ServiceMode[];
/** the mode of each paused or stopped service, the others keep running */
export type ServiceModes = Record<string, ServiceMode>;

/** tag of the warm-up snapshots, forgotten after the backup and hidden in the app */
export const WARMUP_TAG = 'hamn-warmup';

export function readServiceModes(value: unknown): ServiceModes {
	if (!isObject(value)) return {};
	const modes: ServiceModes = {};
	for (const [service, mode] of Object.entries(value)) {
		if (SERVICE_MODES.includes(mode as ServiceMode)) modes[service] = mode as ServiceMode;
	}
	return modes;
}

/** Images that keep their data in files that must not change while they are backed up. */
const DATABASES =
	/^(postgres|postgis|timescaledb.*|mysql|mariadb|percona.*|mongo|redis|valkey|keydb|influxdb|couchdb|clickhouse.*|cassandra|neo4j|elasticsearch|opensearch|meilisearch|qdrant|etcd|rabbitmq|nats)$/;

/** The image name without registry, namespace, tag and digest: `ghcr.io/x/postgres:17` → `postgres`. */
const imageName = (image: string) =>
	(image.split('@')[0].split('/').pop() ?? '').replace(/:.*$/, '').toLowerCase();

export const isDatabaseImage = (image: string | null) =>
	!!image && DATABASES.test(imageName(image));

export interface ComposeService {
	name: string;
	image: string | null;
}

/** Database services are stopped by default. */
export const defaultModes = (services: ComposeService[]): ServiceModes =>
	Object.fromEntries(
		services.filter((s) => isDatabaseImage(s.image)).map((s) => [s.name, 'stop' as const])
	);

/** A shell word. */
const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** state files of a project in the restic container: the containers to resume */
const stateFile = (project: string, mode: ServiceMode) =>
	quote(`/tmp/hamn-${project}.${MODES[mode].state}`);

/** The running containers of a compose service (any number of replicas). */
const running = (composeName: string, service: string) =>
	`docker ps -q --filter status=running --filter ${quote(`label=com.docker.compose.project=${composeName}`)} --filter ${quote(`label=com.docker.compose.service=${service}`)}`;

/**
 * Pauses / stops the running containers of the services, with one docker call per mode.
 * The containers are added to the state file first, so a failure halfway still resumes them.
 * The state file is never emptied here: containers a failed resume left behind stay in it.
 */
export function freezeScript(project: string, composeName: string, modes: ServiceModes) {
	const lines = ['set -e', ...SERVICE_MODES.map((mode) => `${mode}=`)];
	for (const [service, mode] of Object.entries(modes).sort(([a], [b]) => a.localeCompare(b))) {
		lines.push(
			`ids=$(${running(composeName, service)})`,
			`if [ -n "$ids" ]; then`,
			`\techo ${quote(`${MODES[mode].verb} ${service}`)}`,
			`\t${mode}="$${mode} $ids"`,
			'fi'
		);
	}
	for (const mode of SERVICE_MODES) {
		lines.push(
			`if [ -n "$${mode}" ]; then`,
			`\techo $${mode} >>${stateFile(project, mode)}`,
			`\tdocker ${mode} $${mode} >/dev/null`,
			'fi'
		);
	}
	return lines.join('\n');
}

/**
 * Resumes what {@link freezeScript} paused / stopped. Runs after the backup (and again when
 * it failed): the state files are removed once everything was resumed, so it runs once.
 * Only containers that are still paused / stopped are resumed: the ones removed or started
 * since then don't make every later resume fail.
 * No `{{ }}` (e.g. `docker inspect -f`): resticprofile evaluates its config as a Go template.
 */
export function resumeScript(project: string) {
	const lines = ['failed='];
	for (const mode of SERVICE_MODES) {
		const file = stateFile(project, mode);
		lines.push(
			`if [ -s ${file} ]; then`,
			'\tids=',
			`\tfor id in $(sort -u ${file}); do`,
			`\t\t[ -z "$(docker ps -aq --filter "id=$id" --filter status=${MODES[mode].status})" ] || ids="$ids $id"`,
			'\tdone',
			`\tif [ -n "$ids" ]; then`,
			`\t\techo ${quote(MODES[mode].resuming)}`,
			`\t\tdocker ${MODES[mode].resume} $ids >/dev/null || failed=1`,
			'\tfi',
			'fi'
		);
	}
	lines.push(
		`[ -z "$failed" ] || { echo 'Could not resume all services'; exit 1; }`,
		`rm -f ${SERVICE_MODES.map((m) => stateFile(project, m)).join(' ')}`
	);
	return lines.join('\n');
}
