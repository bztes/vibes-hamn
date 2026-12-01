import { existsSync } from 'node:fs';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isMap, isScalar, parseDocument } from 'yaml';
import { CONFIG_FILE, isObject, type ProjectConfig } from '#lib/project-config.js';

/** Settings file of a project from before the rename. */
const LEGACY_CONFIG_FILE = 'dockit.json';

/** Renames the settings file of a project from before the rename. */
export async function renameLegacyConfig(dir: string) {
	const legacy = path.join(dir, LEGACY_CONFIG_FILE);
	if (existsSync(legacy) && !existsSync(path.join(dir, CONFIG_FILE))) {
		await rename(legacy, path.join(dir, CONFIG_FILE));
	}
}

/**
 * Generated files had another name before the rename: removes the old one and points the
 * user's main config file, which includes it, to the new name.
 */
export async function renameGeneratedFile(
	confDir: string,
	mainFile: string,
	from: string,
	to: string
) {
	const old = path.join(confDir, from);
	if (!existsSync(old)) return;
	const main = path.join(confDir, mainFile);
	const source = await readFile(main, 'utf8').catch(() => null);
	if (source !== null && source.includes(from)) await writeFile(main, source.replaceAll(from, to));
	await rm(old, { force: true });
}

/** Where projects from before `compose.meta.json` kept the app's settings. */
export const LEGACY_KEY = 'x-dockit';

import type { Json } from '#lib/project-config.js';

/** The settings from the `x-dockit` block of a compose file (older projects), `null` = none. */
export function legacyConfig(compose: Json | null): ProjectConfig | null {
	const x = compose?.[LEGACY_KEY];
	if (!isObject(x)) return null;
	const { domains, restic, ...meta } = x;
	const config: ProjectConfig = { ...meta };
	if (domains !== undefined) config.caddy = { domains };
	// `restic: true` (or an empty block) = backed up with the defaults
	if (restic !== undefined && restic !== null && restic !== false) {
		config.restic = isObject(restic) ? restic : {};
	}
	return config;
}

/** Removes the `x-dockit` block from a compose file, keeping comments and formatting. */
export function removeLegacyBlock(source: string): string {
	const doc = parseDocument(source);
	if (doc.errors.length || !isMap(doc.contents) || !doc.has(LEGACY_KEY)) return source;
	const items = doc.contents.items;
	const index = items.findIndex((p) => (isScalar(p.key) ? p.key.value : p.key) === LEGACY_KEY);
	// a comment on top of the file belongs to the first key: keep it on top
	const key = items[index]?.key;
	const comment = isScalar(key) ? key.commentBefore : undefined;
	doc.delete(LEGACY_KEY);
	if (comment && index === 0) {
		doc.commentBefore = doc.commentBefore ? `${doc.commentBefore}\n${comment}` : comment;
		const next = items[0]?.key;
		// the file comment is followed by a blank line already
		if (isScalar(next)) next.spaceBefore = false;
	}
	return doc.toString();
}
