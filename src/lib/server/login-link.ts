/**
 * Sign-in links ("magic links"). The link carries a random token; only its
 * hash is stored. A link works once and expires after 15 minutes.
 *
 * Without an SMTP server (or for placeholder addresses) the link is written to
 * the server log, so an admin can always get in.
 */
import { and, eq, gt, lt } from 'drizzle-orm';
import { getRequestEvent } from '$app/server';
import { db } from './db';
import { loginToken, user } from './db/schema';
import { endSessions, hashToken, newToken } from './auth';
import { deliveryFor, mailEmailChanged, mailSecret } from './mail';
import { Throttle } from './throttle';

const TTL = 15 * 60_000;

/** 5 links per address in a row block it for 15 minutes (no mail bombing). */
const requestThrottle = new Throttle(5, 15 * 60_000);

export const linkWaitMinutes = (email: string) => requestThrottle.blockedMinutes(email);

/**
 * Sends a sign-in link to the user with this email address.
 * Does nothing visible when there is no such user, so nobody can probe for
 * accounts. Returns how the link was delivered.
 */
export async function sendLoginLink(email: string, next: string): Promise<'email' | 'log'> {
	requestThrottle.hit(email);
	const via = deliveryFor(email);

	const [found] = await db.select().from(user).where(eq(user.email, email));
	if (!found) return via;

	await db.delete(loginToken).where(lt(loginToken.expiresAt, new Date()));
	const token = newToken();
	await db.insert(loginToken).values({
		id: hashToken(token),
		userId: found.id,
		next,
		expiresAt: new Date(Date.now() + TTL)
	});
	const link = `${getRequestEvent().url.origin}/login/link?token=${token}`;

	// not awaited: a slow mail server would tell which addresses have an account
	void mailSecret(
		found,
		'Your sign-in link',
		`open this link to sign in to Hamn:\n\n${link}\n\nIt works once and expires in 15 minutes. If you did not ask for it, ignore this email.`,
		`Sign-in link for ${found.username} (valid 15 min): ${link}`
	);
	return via;
}

/** Invalidates all unused links of a user. */
export async function revokeLoginLinks(userId: string) {
	await db.delete(loginToken).where(eq(loginToken.userId, userId));
}

/** Ends all access of a user: their sessions (except `keepSessionId`) and unused links. */
export async function signOutEverywhere(userId: string, keepSessionId = '') {
	await Promise.all([endSessions(userId, keepSessionId), revokeLoginLinks(userId)]);
}

/**
 * Points a user's sign-in links to a new address: signs them out everywhere
 * (except `keepSessionId`) and tells the old address.
 */
export async function setUserEmail(
	old: { id: string; username: string; email: string },
	email: string,
	keepSessionId = ''
) {
	await db.update(user).set({ email }).where(eq(user.id, old.id));
	await signOutEverywhere(old.id, keepSessionId);
	void mailEmailChanged(old, email);
}

/** Uses up a sign-in link. Returns the user and where to go, or null. */
export async function redeemLoginLink(token: string) {
	const id = hashToken(token);
	const [row] = await db
		.delete(loginToken)
		.where(and(eq(loginToken.id, id), gt(loginToken.expiresAt, new Date())))
		.returning();
	return row ? { userId: row.userId, next: row.next } : null;
}
