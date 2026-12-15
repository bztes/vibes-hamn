import { createHash, randomBytes } from 'node:crypto';
import { error, redirect } from '@sveltejs/kit';
import { and, count, eq, lt, ne } from 'drizzle-orm';
import { getRequestEvent } from '$app/server';
import { db } from './db';
import { session, user } from './db/schema';

export const SESSION_COOKIE = 'hamn_session';
const SESSION_TTL = 30 * 864e5;
/** security changes (adding a passkey) need a sign-in or confirmation this recent */
const VERIFIED_MS = 10 * 60_000;

export interface SessionUser {
	id: string;
	username: string;
	email: string;
	role: 'admin' | 'user';
}

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');

export async function userCount() {
	const [row] = await db.select({ n: count() }).from(user);
	return row?.n ?? 0;
}

/** True when no other user has this address. */
export async function emailFree(address: string, exceptUserId = '') {
	const [taken] = await db
		.select({ id: user.id })
		.from(user)
		.where(and(eq(user.email, address), ne(user.id, exceptUserId)));
	return !taken;
}

/** Only paths of this app, so `?to=` can't send anyone elsewhere. */
export const safeNext = (to: string | null | undefined) =>
	to && to.startsWith('/') && !to.startsWith('//') && !to.startsWith('/\\') ? to : '/';

// --- sessions ---------------------------------------------------------------

function setCookie(token: string, expiresAt: Date) {
	const { cookies, url } = getRequestEvent();
	cookies.set(SESSION_COOKIE, token, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: url.protocol === 'https:',
		expires: expiresAt
	});
}

export const currentSessionId = () => {
	const token = getRequestEvent().cookies.get(SESSION_COOKIE);
	return token ? hashToken(token) : null;
};

/**
 * Every login method (sign-in link, passkey) ends here once the user is
 * identified.
 */
export async function startLogin(userId: string) {
	await db.delete(session).where(lt(session.expiresAt, new Date()));
	const token = newToken();
	const expiresAt = new Date(Date.now() + SESSION_TTL);
	await db
		.insert(session)
		.values({ id: hashToken(token), userId, expiresAt, verifiedAt: new Date() });
	setCookie(token, expiresAt);
}

export async function validateSession(token: string): Promise<SessionUser | null> {
	const id = hashToken(token);
	const [row] = await db
		.select({
			id: user.id,
			username: user.username,
			email: user.email,
			role: user.role,
			expiresAt: session.expiresAt
		})
		.from(session)
		.innerJoin(user, eq(session.userId, user.id))
		.where(eq(session.id, id));
	if (!row) return null;
	if (row.expiresAt.getTime() < Date.now()) {
		await db.delete(session).where(eq(session.id, id));
		return null;
	}
	// sliding expiration (the cookie too, or it still ends after the first ttl)
	if (row.expiresAt.getTime() - Date.now() < SESSION_TTL / 2) {
		const expiresAt = new Date(Date.now() + SESSION_TTL);
		await db.update(session).set({ expiresAt }).where(eq(session.id, id));
		setCookie(token, expiresAt);
	}
	return { id: row.id, username: row.username, email: row.email, role: row.role };
}

export async function destroySession() {
	const id = currentSessionId();
	if (id) await db.delete(session).where(eq(session.id, id));
	getRequestEvent().cookies.delete(SESSION_COOKIE, { path: '/' });
}

/** Logs the user out on every device, except the session `keepId`. */
export async function endSessions(userId: string, keepId = '') {
	await db.delete(session).where(and(eq(session.userId, userId), ne(session.id, keepId)));
}

/** True when the user signed in or confirmed it's them within the last few minutes. */
export async function isRecentlyVerified() {
	const id = currentSessionId();
	if (!id) return false;
	const [row] = await db
		.select({ verifiedAt: session.verifiedAt })
		.from(session)
		.where(eq(session.id, id));
	return !!row?.verifiedAt && Date.now() - row.verifiedAt.getTime() < VERIFIED_MS;
}

/** After "confirm it's you" (passkey or emailed code). */
export async function markVerified() {
	const id = currentSessionId();
	if (id) await db.update(session).set({ verifiedAt: new Date() }).where(eq(session.id, id));
}

/** Use inside remote functions. Queries/forms redirect, commands get a 401. */
export function requireUser(): SessionUser {
	const { locals } = getRequestEvent();
	if (!locals.user) redirect(303, '/login');
	return locals.user;
}

export function requireUserCommand(): SessionUser {
	const { locals } = getRequestEvent();
	if (!locals.user) error(401, 'Not logged in');
	return locals.user;
}

export function requireAdmin(): SessionUser {
	const { locals } = getRequestEvent();
	if (!locals.user) error(401, 'Not logged in');
	if (locals.user.role !== 'admin') error(403, 'Only admins can do this');
	return locals.user;
}
