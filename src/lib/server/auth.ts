import { createHash, randomBytes, scrypt as _scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { error, invalid, redirect } from '@sveltejs/kit';
import { and, count, eq, lt, ne, sql } from 'drizzle-orm';
import { getRequestEvent } from '$app/server';
import { db } from './db';
import { session, user } from './db/schema';
import { Throttle, penalty } from './throttle';
import { hasTotp } from './totp';

const scrypt = promisify(_scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export const SESSION_COOKIE = 'hamn_session';
const SESSION_DAYS = 30;

export interface SessionUser {
	id: string;
	username: string;
	role: 'admin' | 'user';
}

export async function hashPassword(password: string) {
	const salt = randomBytes(16);
	const hash = await scrypt(password, salt, 64);
	return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string) {
	const [algo, salt, hash] = stored.split('$');
	if (algo !== 'scrypt' || !salt || !hash) return false;
	const expected = Buffer.from(hash, 'hex');
	const actual = await scrypt(password, Buffer.from(salt, 'hex'), expected.length);
	return timingSafeEqual(actual, expected);
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export async function userCount() {
	const [row] = await db.select({ n: count() }).from(user);
	return row?.n ?? 0;
}

/** Only paths of this app, so `?to=` can't send anyone elsewhere. */
export const safeNext = (to: string | null | undefined) =>
	to && to.startsWith('/') && !to.startsWith('//') && !to.startsWith('/\\') ? to : '/';

/** Re-authentication, e.g. before turning off two-factor auth. */
export async function checkUserPassword(userId: string, password: string) {
	const [found] = await db
		.select({ passwordHash: user.passwordHash })
		.from(user)
		.where(eq(user.id, userId));
	return !!found && (await verifyPassword(password, found.passwordHash));
}

// --- password guessing ------------------------------------------------------

/** 5 wrong passwords in a row block a login name for 5 minutes. */
const passwordThrottle = new Throttle(5, 5 * 60_000);
// compared against when the user does not exist, so both cases take the same time
let dummyHash: Promise<string> | undefined;

/**
 * The user for these credentials, or null. Blocks a login name after too many
 * wrong passwords. Use inside forms.
 */
export async function checkLogin(username: string, password: string) {
	const wait = Math.ceil(passwordThrottle.blockedMs(username) / 60_000);
	if (wait > 0) invalid(`Too many wrong passwords. Try again in ${wait} min.`);

	const [found] = await db.select().from(user).where(eq(user.username, username));
	dummyHash ??= hashPassword(randomBytes(16).toString('hex'));
	const ok = await verifyPassword(password, found?.passwordHash ?? (await dummyHash));
	if (found && ok) {
		passwordThrottle.succeed(username);
		return found;
	}
	await passwordThrottle.fail(username);
	return null;
}

// --- sessions ---------------------------------------------------------------

/**
 * A login runs through stages; only `full` sessions are logged in. Every other
 * stage is limited to its own page and expires quickly.
 */
const STAGES = {
	full: { ttl: SESSION_DAYS * 864e5, route: null },
	/** password ok, second factor missing */
	mfa: { ttl: 5 * 6e4, route: '/login/verify' }
} as const;
type SessionStage = keyof typeof STAGES;

export const stageRoute = (stage: SessionStage | undefined) => (stage ? STAGES[stage].route : null);
export const STAGE_PATHS: string[] = Object.values(STAGES).flatMap((s) => s.route ?? []);

/** wrong second-factor codes before the password has to be entered again */
const MFA_MAX_ATTEMPTS = 5;

function setCookie(token: string, stage: SessionStage, expiresAt: Date) {
	const { cookies, url } = getRequestEvent();
	cookies.set(SESSION_COOKIE, token, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: url.protocol === 'https:',
		// pending logins only live as long as the browser session
		expires: stage === 'full' ? expiresAt : undefined
	});
}

const currentSessionId = () => {
	const token = getRequestEvent().cookies.get(SESSION_COOKIE);
	return token ? hashToken(token) : null;
};

async function createSession(userId: string, stage: SessionStage) {
	await db.delete(session).where(lt(session.expiresAt, new Date()));
	const token = randomBytes(32).toString('base64url');
	const expiresAt = new Date(Date.now() + STAGES[stage].ttl);
	await db.insert(session).values({ id: hashToken(token), userId, expiresAt, stage });
	setCookie(token, stage, expiresAt);
}

/**
 * Every login method ends here once the user is identified: either a full
 * session, or a pending one when a second factor is still needed.
 * Returns where to go next.
 */
export async function startLogin(userId: string, next = '/') {
	const stage: SessionStage = (await hasTotp(userId)) ? 'mfa' : 'full';
	await createSession(userId, stage);
	const route = STAGES[stage].route;
	if (!route) return next;
	return next === '/' ? route : `${route}?to=${encodeURIComponent(next)}`;
}

/** Turns the pending session into a full one (with a new token). */
export async function upgradeSession() {
	const oldId = currentSessionId();
	if (!oldId) return;
	const token = randomBytes(32).toString('base64url');
	const expiresAt = new Date(Date.now() + STAGES.full.ttl);
	await db
		.update(session)
		.set({ id: hashToken(token), stage: 'full', expiresAt, mfaFailures: 0 })
		.where(eq(session.id, oldId));
	setCookie(token, 'full', expiresAt);
}

/** Counts a wrong second-factor code. Ends the pending login once the limit is reached. */
export async function recordMfaFailure() {
	await penalty();
	const id = currentSessionId();
	if (!id) return false;
	const [row] = await db
		.update(session)
		.set({ mfaFailures: sql`${session.mfaFailures} + 1` })
		.where(eq(session.id, id))
		.returning({ n: session.mfaFailures });
	if (row && row.n < MFA_MAX_ATTEMPTS) return true;
	await destroySession();
	return false;
}

export async function validateSession(
	token: string
): Promise<{ user: SessionUser; stage: SessionStage } | null> {
	const id = hashToken(token);
	const [row] = await db
		.select({
			id: user.id,
			username: user.username,
			role: user.role,
			expiresAt: session.expiresAt,
			stage: session.stage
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
	if (row.stage === 'full' && row.expiresAt.getTime() - Date.now() < STAGES.full.ttl / 2) {
		const expiresAt = new Date(Date.now() + STAGES.full.ttl);
		await db.update(session).set({ expiresAt }).where(eq(session.id, id));
		setCookie(token, 'full', expiresAt);
	}
	return { user: { id: row.id, username: row.username, role: row.role }, stage: row.stage };
}

export async function destroySession() {
	const id = currentSessionId();
	if (id) await db.delete(session).where(eq(session.id, id));
	getRequestEvent().cookies.delete(SESSION_COOKIE, { path: '/' });
}

/** Logs the user out on every device except this one (after a password change …). */
export async function endOtherSessions(userId: string) {
	await db
		.delete(session)
		.where(and(eq(session.userId, userId), ne(session.id, currentSessionId() ?? '')));
}

/** The user of a pending login in the given stage; otherwise back to the login page. */
export function requireStage(stage: Exclude<SessionStage, 'full'>): SessionUser {
	const current = getRequestEvent().locals.session;
	if (current?.stage !== stage) redirect(303, '/login');
	return current.user;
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
