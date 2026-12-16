import { error } from '@sveltejs/kit';
import { and, count, eq, ne } from 'drizzle-orm';
import { getRequestEvent } from '$app/server';
import { ORIGIN } from '$app/env/private';
import { createAuth, normalizeEmail } from '@bztes/vibes-pwdless/server';
import { drizzleStore } from '@bztes/vibes-pwdless/server/drizzle';
import { db } from './db';
import { credential, loginToken, session, user } from './db/schema';
import { getConfig } from './config';
import { mailSecret } from './mail';

export interface SessionUser {
	id: string;
	username: string;
	email: string;
	role: 'admin' | 'user';
}

const sessionUser = { id: user.id, username: user.username, email: user.email, role: user.role };

async function findUser(where: ReturnType<typeof eq>): Promise<SessionUser | null> {
	const [row] = await db.select(sessionUser).from(user).where(where);
	return row ?? null;
}

export const auth = createAuth<SessionUser>({
	appName: 'Hamn',
	getRequestEvent,
	// sign-in links and passkeys: never from the Host header
	origin: () => ORIGIN ?? getRequestEvent().url.origin,
	store: drizzleStore(db, { session, loginToken, credential }),
	// the name sessions had before the lib, so nobody is signed out
	cookie: { name: 'hamn_session' },
	users: {
		byId: (id) => findUser(eq(user.id, id)),
		find: (email) => findUser(eq(user.email, email)),
		normalize: normalizeEmail,
		passkeyName: (u) => ({ name: u.username, displayName: u.username })
	},
	sender: {
		channel: () => (getConfig().smtp ? 'email' : 'log'),
		// no sign-up: always a user
		send: (to, { subject, text, log }) => mailSecret(to as SessionUser, subject, text, log)
	}
});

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

/** Use inside remote functions. Queries/forms redirect, commands get a 401. */
export const requireUser = () => auth.requireUser();
export const requireUserCommand = () => auth.requireUserOr401();

export function requireAdmin(): SessionUser {
	const me = auth.requireUserOr401();
	if (me.role !== 'admin') error(403, 'Only admins can do this');
	return me;
}
