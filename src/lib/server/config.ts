import path from 'node:path';
import { dataDir } from './db';
import { jsonFile } from './json-file';
import type { SmtpSettings } from '#lib/notifications.js';

/**
 * App settings live in a plain json file next to the (disposable) database so
 * that nothing important is lost when the db is deleted.
 */
export interface AppConfig {
	/** 0 = disabled */
	updateCheckIntervalHours: number;
	/** remove the previous, now unused image after a successful update */
	pruneImagesAfterUpdate: boolean;
	/** global mail server for all email channels; channels themselves are per user (db) */
	smtp: SmtpSettings | null;
}

const file = path.join(dataDir, 'config.json');

const defaults: AppConfig = {
	updateCheckIntervalHours: 6,
	pruneImagesAfterUpdate: false,
	smtp: null
};

const store = jsonFile<AppConfig>(file, (raw) => {
	delete raw.projectsRoot; // moved to the PROJECTS_ROOT env var
	delete raw.notifications; // channels are per user now and live in the db
	return { ...structuredClone(defaults), ...raw };
});

export const getConfig = store.get;

export const updateConfig = store.update;
