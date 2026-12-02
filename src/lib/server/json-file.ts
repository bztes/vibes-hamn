import { existsSync, readFileSync } from 'node:fs';
import { chmod, rename, writeFile } from 'node:fs/promises';

/**
 * A json settings file in the data folder, cached in memory. Writes are atomic (temp file +
 * rename), one at a time, with mode 600: the files hold passwords.
 */
export function jsonFile<T>(file: string, parse: (raw: Record<string, unknown>) => T) {
	let cache: T | undefined;
	let writing = Promise.resolve();

	function get(): T {
		if (cache) return cache;
		let raw: Record<string, unknown> = {};
		try {
			raw = JSON.parse(readFileSync(file, 'utf8')) ?? {};
		} catch {
			// missing or broken: the defaults
		}
		return (cache = parse(raw));
	}

	function update(fn: (value: T) => void) {
		const next = structuredClone(get());
		fn(next);
		cache = next;
		const written = writing.then(async () => {
			const tmp = `${file}.tmp`;
			await writeFile(tmp, JSON.stringify(next, null, '\t'), { mode: 0o600 });
			await rename(tmp, file);
			await chmod(file, 0o600).catch(() => {});
		});
		// a failed write must not block the next ones
		writing = written.catch((e) => console.error(`could not write ${file}`, e));
		return written;
	}

	return { get, update, exists: () => cache !== undefined || existsSync(file) };
}
