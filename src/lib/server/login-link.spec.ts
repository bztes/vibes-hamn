import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const smtp = vi.hoisted(() => ({
	settings: null as object | null,
	sent: [] as { to: string; text: string }[]
}));

vi.mock('$app/server', () => ({
	getRequestEvent: () => ({ url: new URL('http://hamn.test'), cookies: { get: () => undefined } })
}));
vi.mock('./config', () => ({ getConfig: () => ({ smtp: smtp.settings }) }));
vi.mock('./notify', () => ({
	sendMail: async (to: string, _subject: string, text: string) => void smtp.sent.push({ to, text })
}));
vi.mock('./db', async () => {
	const { createClient } = await import('@libsql/client');
	const { drizzle } = await import('drizzle-orm/libsql');
	const { migrate } = await import('drizzle-orm/libsql/migrator');
	const schema = await import('./db/schema');
	const db = drizzle(createClient({ url: ':memory:' }), { schema });
	await migrate(db, { migrationsFolder: 'drizzle' });
	return { db };
});

const { db } = await import('./db');
const { user } = await import('./db/schema');
const { redeemLoginLink, revokeLoginLinks, sendLoginLink } = await import('./login-link');

const tokenOf = (text: string) => new URL(text.match(/http\S+/)![0]).searchParams.get('token')!;
/** waits for the mail that is sent in the background */
const nextMail = () => vi.waitFor(() => smtp.sent.shift() ?? Promise.reject(new Error('no mail')));

let userId: string;
beforeAll(async () => {
	const [u] = await db
		.insert(user)
		.values([
			{ username: 'ann', email: 'ann@example.com' },
			{ username: 'old', email: 'old@localhost' }
		])
		.returning();
	userId = u.id;
});
beforeEach(() => {
	smtp.settings = { from: 'hamn@example.com' };
	smtp.sent.length = 0;
});

describe('sign-in links', () => {
	it('works once and goes to the requested page', async () => {
		expect(await sendLoginLink('ann@example.com', '/projects')).toBe('email');
		const token = tokenOf((await nextMail()).text);
		expect(await redeemLoginLink(token)).toEqual({ userId, next: '/projects' });
		expect(await redeemLoginLink(token)).toBeNull();
		expect(await redeemLoginLink('made-up')).toBeNull();
	});

	it('answers the same for unknown addresses', async () => {
		expect(await sendLoginLink('nobody@example.com', '/')).toBe('email');
		expect(smtp.sent).toHaveLength(0);
		smtp.settings = null;
		expect(await sendLoginLink('nobody@example.com', '/')).toBe('log');
	});

	it('logs the link for placeholder addresses instead of mailing it', async () => {
		const log = vi.spyOn(console, 'log').mockImplementation(() => {});
		expect(await sendLoginLink('old@localhost', '/')).toBe('log');
		const line = await vi.waitFor(() => log.mock.calls[0]?.[0] ?? Promise.reject(new Error()));
		expect(line).toMatch(/Sign-in link for old/);
		expect(smtp.sent).toHaveLength(0);
		log.mockRestore();
	});

	it('stops working once revoked', async () => {
		await sendLoginLink('ann@example.com', '/');
		const token = tokenOf((await nextMail()).text);
		await revokeLoginLinks(userId);
		expect(await redeemLoginLink(token)).toBeNull();
	});
});
