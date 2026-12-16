import * as v from 'valibot';
import { error, invalid, redirect } from '@sveltejs/kit';
import { command, form, query } from '$app/server';
import { createRemotes } from '@bztes/vibes-pwdless/server';
import { db } from '#lib/server/db/index.js';
import { user } from '#lib/server/db/schema.js';
import { auth, emailFree, userCount } from '#lib/server/auth.js';
import { setUserEmail } from '#lib/server/login-link.js';
import { email, username } from '#lib/schemas.js';

export const {
	getMe,
	requestLoginLink,
	useLoginLink,
	logout,
	sendConfirmCode,
	confirmWithCode,
	startPasskeyConfirm,
	finishPasskeyConfirm,
	getPasskeys,
	startPasskeyRegistration,
	finishPasskeyRegistration,
	renamePasskey,
	deletePasskey,
	startPasskeyLogin,
	finishPasskeyLogin
} = createRemotes(auth, { command, form, query });

export const setup = form(v.object({ username, email }), async (data) => {
	if ((await userCount()) > 0) error(403, 'Signup is closed');
	const [created] = await db
		.insert(user)
		.values({ username: data.username, email: data.email, role: 'admin' })
		.returning();
	// straight to the account page to add a passkey
	await auth.startLogin(created);
	redirect(303, '/account');
});

/**
 * Needs a recent sign-in or confirmation (code to the old address or a
 * passkey), so a stolen session can't redirect the sign-in links.
 */
export const changeEmail = form(v.object({ email }), async (data, issue) => {
	const me = auth.requireUser();
	if (!(await emailFree(data.email, me.id))) invalid(issue.email('Already used by another user'));
	if (data.email === me.email) return { success: true };
	if (!auth.isRecentlyVerified()) return { confirm: true };
	await setUserEmail(me, data.email, auth.currentSessionId() ?? undefined);
	void getMe().refresh();
	return { success: true };
});
