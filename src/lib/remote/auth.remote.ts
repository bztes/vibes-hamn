import * as v from 'valibot';
import { error, invalid, redirect } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { form, getRequestEvent, query } from '$app/server';
import { db } from '#lib/server/db/index.js';
import { user } from '#lib/server/db/schema.js';
import {
	checkLogin,
	checkUserPassword,
	destroySession,
	endOtherSessions,
	hashPassword,
	recordMfaFailure,
	requireStage,
	requireUser,
	safeNext,
	startLogin,
	upgradeSession,
	userCount
} from '#lib/server/auth.js';
import { verifySecondFactor } from '#lib/server/totp.js';

const username = v.pipe(
	v.string(),
	v.trim(),
	v.toLowerCase(),
	v.minLength(3, 'At least 3 characters'),
	v.maxLength(32, 'At most 32 characters'),
	v.regex(/^[a-z0-9._-]+$/, 'Only letters, numbers, . _ and -')
);
const password = v.pipe(v.string(), v.minLength(8, 'At least 8 characters'));

export const getMe = query(async () => {
	return getRequestEvent().locals.user;
});

export const setup = form(
	v.object({ username, _password: password, _confirm: v.string() }),
	async (data, issue) => {
		if ((await userCount()) > 0) error(403, 'Signup is closed');
		if (data._password !== data._confirm) invalid(issue._confirm('Passwords do not match'));
		const [created] = await db
			.insert(user)
			.values({
				username: data.username,
				passwordHash: await hashPassword(data._password),
				role: 'admin'
			})
			.returning();
		redirect(303, await startLogin(created.id));
	}
);

export const login = form(
	v.object({
		username: v.pipe(v.string(), v.trim(), v.toLowerCase()),
		_password: v.string(),
		to: v.optional(v.string())
	}),
	async (data) => {
		const found = await checkLogin(data.username, data._password);
		if (!found) invalid('Wrong username or password');
		redirect(303, await startLogin(found.id, safeNext(data.to)));
	}
);

/** Second login step: TOTP code or recovery code. */
export const verifyLogin = form(
	v.object({ _code: v.string(), to: v.optional(v.string()) }),
	async (data) => {
		const pending = requireStage('mfa');
		if (!(await verifySecondFactor(pending.id, data._code))) {
			if (!(await recordMfaFailure())) redirect(303, '/login');
			invalid('Wrong code');
		}
		await upgradeSession();
		redirect(303, safeNext(data.to));
	}
);

export const logout = form(async () => {
	await destroySession();
	redirect(303, '/login');
});

export const changePassword = form(
	v.object({ _current: v.string(), _new: password, _confirm: v.string() }),
	async (data, issue) => {
		const me = requireUser();
		if (!(await checkUserPassword(me.id, data._current))) {
			invalid(issue._current('Current password is wrong'));
		}
		if (data._new !== data._confirm) invalid(issue._confirm('Passwords do not match'));
		await db
			.update(user)
			.set({ passwordHash: await hashPassword(data._new) })
			.where(eq(user.id, me.id));
		await endOtherSessions(me.id);
		return { success: true };
	}
);
