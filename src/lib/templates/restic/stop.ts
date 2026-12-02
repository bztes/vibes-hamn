/**
 * A project can be stopped during backups, so its volumes are backed up in a consistent
 * state (e.g. a database). The backup then runs twice:
 *
 * 1. a warm-up backup while the project runs: it reads and uploads almost all data,
 * 2. the project is stopped (`docker compose stop`) and the real backup runs. It only reads
 *    what changed since the warm-up, so the project is down for a short time,
 * 3. the project is started again (`docker compose up -d`, like a deploy) and the (possibly
 *    inconsistent) warm-up snapshot is forgotten.
 *
 * The restic container sees the project folders at the same paths, and has the compose CLI.
 */

/** tag of the warm-up snapshots, forgotten after the backup and hidden in the app */
export const WARMUP_TAG = 'hamn-warmup';

/** Images that keep their data in files that must not change while they are backed up. */
const DATABASES =
	/^(postgres|postgis|timescaledb.*|mysql|mariadb|percona.*|mongo|redis|valkey|keydb|influxdb|couchdb|clickhouse.*|cassandra|neo4j|elasticsearch|opensearch|meilisearch|qdrant|etcd|rabbitmq|nats)$/;

/** The image name without registry, namespace, tag and digest: `ghcr.io/x/postgres:17` → `postgres`. */
const imageName = (image: string) =>
	(image.split('@')[0].split('/').pop() ?? '').replace(/:.*$/, '').toLowerCase();

/** Projects with a database are stopped during backups by default. */
export const isDatabaseImage = (image: string | null) =>
	!!image && DATABASES.test(imageName(image));

/** A shell word. */
const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

const compose = (dir: string, args: string) =>
	`docker-compose --project-directory ${quote(dir)} ${args}`;

export const stopScript = (dir: string) => compose(dir, 'stop');

export const startScript = (dir: string) => compose(dir, 'up -d --remove-orphans');
