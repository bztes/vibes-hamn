import * as v from 'valibot';
import { error, invalid } from '@sveltejs/kit';
import { asc, count, eq } from 'drizzle-orm';
import { command, form, query } from '$app/server';
import { db } from '#lib/server/db/index.js';
import { user } from '#lib/server/db/schema.js';
import { emailFree, requireAdmin } from '#lib/server/auth.js';
import { passkeyCounts, removeAllPasskeys } from '#lib/server/passkey.js';
import { email, username } from '#lib/schemas.js';
import { setUserEmail, signOutEverywhere } from '#lib/server/login-link.js';

export const listUsers = query(async () => {
	requireAdmin();
	const [users, passkeys] = await Promise.all([
		db
			.select({
				id: user.id,
				username: user.username,
				email: user.email,
				role: user.role,
				createdAt: user.createdAt
			})
			.from(user)
			.orderBy(asc(user.createdAt)),
		passkeyCounts()
	]);
	return users.map((u) => ({ ...u, passkeys: passkeys.get(u.id) ?? 0 }));
});

export const createUser = form(
	v.object({ username, email, role: v.picklist(['admin', 'user']) }),
	async (data, issue) => {
		requireAdmin();
		const [[exists], free] = await Promise.all([
			db.select({ id: user.id }).from(user).where(eq(user.username, data.username)),
			emailFree(data.email)
		]);
		if (exists) invalid(issue.username('Username already taken'));
		if (!free) invalid(issue.email('Already used by another user'));
		await db.insert(user).values(data);
		void listUsers().refresh();
		return { created: data.username };
	}
);

async function adminCount() {
	const [row] = await db.select({ n: count() }).from(user).where(eq(user.role, 'admin'));
	return row.n;
}

export const deleteUser = command(v.string(), async (id) => {
	const me = requireAdmin();
	if (id === me.id) error(400, 'You cannot delete yourself');
	await db.delete(user).where(eq(user.id, id));
	void listUsers().refresh();
});

export const setRole = command(
	v.object({ id: v.string(), role: v.picklist(['admin', 'user']) }),
	async ({ id, role }) => {
		const me = requireAdmin();
		if (id === me.id && role !== 'admin' && (await adminCount()) <= 1) {
			error(400, 'There has to be at least one admin');
		}
		await db.update(user).set({ role }).where(eq(user.id, id));
		void listUsers().refresh();
	}
);

/** Where a user's sign-in links go. Signs them out everywhere. */
export const setEmail = command(v.object({ id: v.string(), email }), async ({ id, email }) => {
	requireAdmin();
	const [free, [old]] = await Promise.all([
		emailFree(email, id),
		db
			.select({ id: user.id, username: user.username, email: user.email })
			.from(user)
			.where(eq(user.id, id))
	]);
	if (!free) error(400, 'Already used by another user');
	if (!old) error(404, 'No such user');
	if (old.email === email) return;
	await setUserEmail(old, email);
	void listUsers().refresh();
});

/** For users who lost their devices: removes all their passkeys and signs them out. */
export const resetPasskeys = command(v.string(), async (id) => {
	requireAdmin();
	await Promise.all([removeAllPasskeys(id), signOutEverywhere(id)]);
	void listUsers().refresh();
});
