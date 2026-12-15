import { redirect } from '@sveltejs/kit';
import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { building } from '$app/env';
import { ensureDb } from '#lib/server/db/index.js';
import { SESSION_COOKIE, userCount, validateSession } from '#lib/server/auth.js';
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
};

/** Pages for signed-out visitors only; signed-in users are sent home. */
const GUEST_ONLY = ['/login', '/setup'];
/** Pages anyone may open. */
const PUBLIC = ['/login/link'];
const matches = (list: string[], path: string) =>
	list.some((p) => path === p || path.startsWith(`${p}/`));

export const handle: Handle = async ({ event, resolve }) => {
	await ensureDb();
	// unauthenticated liveness probe (Docker HEALTHCHECK, k8s, uptime monitors, ...)
	if (event.url.pathname === '/health') return resolve(event);

	const token = event.cookies.get(SESSION_COOKIE);
	event.locals.user = token ? await validateSession(token) : null;

	// page guards (remote functions check auth themselves)
	if (!event.isRemoteRequest && !event.url.pathname.startsWith('/_app')) {
		const path = event.url.pathname;
		const isPublic = matches(PUBLIC, path);
		const isGuestOnly = !isPublic && matches(GUEST_ONLY, path);
		if (!event.locals.user) {
			const needsSetup = (await userCount()) === 0;
			if (needsSetup && path !== '/setup') redirect(303, '/setup');
			if (!needsSetup && path === '/setup') redirect(303, '/login');
			if (!isGuestOnly && !isPublic) {
				// come back here after signing in
				const back = path + event.url.search;
				redirect(303, back === '/' ? '/login' : `/login?to=${encodeURIComponent(back)}`);
			}
		} else if (isGuestOnly) {
			redirect(303, '/');
		} else if (path.startsWith('/settings') && event.locals.user.role !== 'admin') {
			redirect(303, '/');
		}
	}

	return resolve(event);
};
