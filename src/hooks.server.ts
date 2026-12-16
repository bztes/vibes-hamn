import { redirect } from '@sveltejs/kit';
import { sequence, type Handle, type ServerInit } from '@sveltejs/kit/hooks';
import { building } from '$app/env';
import { ensureDb } from '#lib/server/db/index.js';
import { auth, userCount } from '#lib/server/auth.js';
import { detectSelf } from '#lib/server/self.js';
import { startMonitor } from '#lib/server/monitor.js';
import { startScheduler } from '#lib/server/scheduler.js';
import { syncTemplates } from '#lib/server/templates.js';
import { startBackups } from '#lib/backup/scheduler.server.js';

export const init: ServerInit = async () => {
	if (building) return;
	await ensureDb();
	await detectSelf().catch((e) => console.error('self detection failed', e));
	startMonitor();
	startScheduler();
	syncTemplates();
	void startBackups();
	// expired sessions and sign-in links
	setInterval(() => void auth.cleanup().catch(console.error), 60 * 60_000).unref();
};

const authHandle = auth.handle({
	setup: { path: '/setup', needed: async () => (await userCount()) === 0 }
});

/** Settings are for admins (their remote functions check it too). */
const adminPages: Handle = ({ event, resolve }) => {
	const path = event.url.pathname;
	if ((path === '/settings' || path.startsWith('/settings/')) && event.locals.user?.role === 'user')
		redirect(303, '/');
	return resolve(event);
};

const app = sequence(authHandle, adminPages);

export const handle: Handle = async (input) => {
	await ensureDb();
	// unauthenticated liveness probe (Docker HEALTHCHECK, k8s, uptime monitors, ...)
	if (input.event.url.pathname === '/health') return input.resolve(input.event);
	return app(input);
};
