import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { building, dev } from '$app/env';
import { defineEnvVars } from '@sveltejs/kit/env';

const optional = (value: string | undefined) => (value && value.trim() ? value.trim() : undefined);

export const variables = defineEnvVars({
	DATA_DIR: {
		description: 'Directory for config.json and the sqlite database (app.db).',
		schema: (value) => optional(value) ?? './data'
	},
	PROJECTS_ROOT: {
		description:
			'Required. Absolute path of the folder that contains the compose projects. In docker, mount it with the same path as on the host.',
		// the build loads this file too: only required when the app runs
		schema: (value) => {
			const root = optional(value);
			if (!root) {
				if (building) return undefined as unknown as string;
				throw new Error('PROJECTS_ROOT is required, e.g. PROJECTS_ROOT=/home/me/docker');
			}
			if (!path.isAbsolute(root))
				throw new Error(`PROJECTS_ROOT must be an absolute path: ${root}`);
			if (!building && !(existsSync(root) && statSync(root).isDirectory()))
				throw new Error(`PROJECTS_ROOT ${root} does not exist or is not a directory`);
			return path.resolve(root);
		}
	},
	ORIGIN: {
		description:
			'Required. URL the app is opened with, e.g. http://server:3000. Sign-in links point here and CSRF checks use it.',
		// sign-in links and passkeys use it: never take it from the Host header. Optional in dev and the build.
		schema: (value) => {
			const origin = optional(value);
			if (!origin) {
				if (building || dev) return undefined;
				throw new Error('ORIGIN is required: the URL Hamn is opened with, e.g. http://server:3000');
			}
			if (!URL.canParse(origin)) throw new Error(`ORIGIN must be a URL: ${origin}`);
			return new URL(origin).origin;
		}
	},
	SELF_PROJECT: {
		description: 'Folder name of the project the app itself runs in (auto-detected in docker).',
		schema: optional
	}
});
