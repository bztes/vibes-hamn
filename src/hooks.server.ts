import { redirect } from '@sveltejs/kit';
import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { building } from '$app/env';
import { ensureDb } from '#lib/server/db/index.js';
import {
	SESSION_COOKIE,
	STAGE_PATHS,
	stageRoute,
	userCount,
	validateSession
} from '#lib/server/auth.js';
import { detectSelf } from '#lib/server/self.js';
import { checkRoot } from '#lib/server/projects.js';
import { startMonitor } from '#lib/server/monitor.js';
import { startScheduler } from '#lib/server/scheduler.js';
import { syncTemplates } from '#lib/server/templates.js';
import { startBackups } from '#lib/backup/scheduler.server.js';

export const init: ServerInit = async () => {
	if (building) return;
	checkRoot();
	await ensureDb();
	await detectSelf().catch((e) => console.error('self detection failed', e));
	startMonitor();
	startScheduler();
	syncTemplates();
	void startBackups();
};

const PUBLIC = ['/login', '/setup'];

export const handle: Handle = async ({ event, resolve }) => {
	await ensureDb();
	// unauthenticated liveness probe (Docker HEALTHCHECK, k8s, uptime monitors, ...)
	if (event.url.pathname === '/health') return resolve(event);

	const token = event.cookies.get(SESSION_COOKIE);
	const current = token ? await validateSession(token) : null;
	event.locals.session = current;
	event.locals.user = current?.stage === 'full' ? current.user : null;

	// page guards (remote functions check auth themselves)
	if (!event.isRemoteRequest && !event.url.pathname.startsWith('/_app')) {
		const path = event.url.pathname;
		const isPublic = PUBLIC.some((p) => path === p || path.startsWith(`${p}/`));
		const pendingRoute = stageRoute(current?.stage);
		if (pendingRoute) {
			// unfinished login: only its own page
			if (path !== pendingRoute) redirect(303, pendingRoute);
		} else if (!event.locals.user) {
			const needsSetup = (await userCount()) === 0;
			if (needsSetup && path !== '/setup') redirect(303, '/setup');
			if (!needsSetup && path === '/setup') redirect(303, '/login');
			if (STAGE_PATHS.includes(path)) redirect(303, '/login');
			if (!isPublic) {
				// come back here after signing in
				const back = path + event.url.search;
				redirect(303, back === '/' ? '/login' : `/login?to=${encodeURIComponent(back)}`);
			}
		} else if (isPublic) {
			redirect(303, '/');
		} else if (path.startsWith('/settings') && event.locals.user.role !== 'admin') {
			redirect(303, '/');
		}
	}

	return resolve(event);
};
