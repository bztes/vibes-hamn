import * as v from 'valibot';
import { error, invalid, redirect } from '@sveltejs/kit';
import { command, form, getRequestEvent, query } from '$app/server';
import { db } from '#lib/server/db/index.js';
import { user } from '#lib/server/db/schema.js';
import {
	currentSessionId,
	destroySession,
	emailFree,
	isRecentlyVerified,
	markVerified,
	requireUser,
	requireUserCommand,
	safeNext,
	startLogin,
	userCount
} from '#lib/server/auth.js';
import {
	linkWaitMinutes,
	redeemLoginLink,
	sendLoginLink,
	setUserEmail
} from '#lib/server/login-link.js';
import { penalty } from '#lib/server/throttle.js';
import { checkConfirmCode, mailConfirmCode } from '#lib/server/confirm-code.js';
import { email, username } from '#lib/schemas.js';

export const getMe = query(async () => {
	return getRequestEvent().locals.user;
});

export const setup = form(v.object({ username, email }), async (data) => {
	if ((await userCount()) > 0) error(403, 'Signup is closed');
	const [created] = await db
		.insert(user)
		.values({ username: data.username, email: data.email, role: 'admin' })
		.returning();
	// straight to the account page to add a passkey
	await startLogin(created.id);
	redirect(303, '/account');
});

/** Sends a sign-in link to an email address. */
export const requestLoginLink = form(
	v.object({
		email,
		to: v.optional(v.string())
	}),
	async (data) => {
		const wait = linkWaitMinutes(data.email);
		if (wait > 0) invalid(`Too many sign-in links. Try again in ${wait} min.`);
		const via = await sendLoginLink(data.email, safeNext(data.to));
		return { via };
	}
);

/** Second step of a sign-in link: the button on /login/link (mail scanners only GET it). */
export const useLoginLink = form(v.object({ token: v.string() }), async ({ token }) => {
	const found = await redeemLoginLink(token);
	if (!found) {
		await penalty();
		invalid('This link is used up or expired. Ask for a new one.');
	}
	await startLogin(found.userId);
	redirect(303, safeNext(found.next));
});

export const logout = form(async () => {
	await destroySession();
	redirect(303, '/login');
});

/** "Confirm it's you" by email: sends a 6-digit code. */
export const sendConfirmCode = command(async () => {
	const { wait, via } = await mailConfirmCode(requireUserCommand());
	if (wait > 0) error(429, `Too many codes. Try again in ${wait} min.`);
	return { via };
});

export const confirmWithCode = command(v.string(), async (code) => {
	requireUserCommand();
	if (!(await checkConfirmCode(code))) error(400, 'Wrong or expired code');
	await markVerified();
});

/**
 * Needs a recent sign-in or confirmation (code to the old address or a
 * passkey), so a stolen session can't redirect the sign-in links.
 */
export const changeEmail = form(v.object({ email }), async (data, issue) => {
	const me = requireUser();
	if (!(await emailFree(data.email, me.id))) invalid(issue.email('Already used by another user'));
	if (data.email === me.email) return { success: true };
	if (!(await isRecentlyVerified())) return { confirm: true };
	await setUserEmail(me, data.email, currentSessionId() ?? '');
	void getMe().refresh();
	return { success: true };
});
