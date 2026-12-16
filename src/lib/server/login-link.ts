import { eq } from 'drizzle-orm';
import { db } from './db';
import { user } from './db/schema';
import { auth } from './auth';
import { mailEmailChanged } from './mail';

/**
 * Points a user's sign-in links to a new address: signs them out everywhere
 * (except `keepSessionId`) and tells the old address.
 */
export async function setUserEmail(
	old: { id: string; username: string; email: string },
	email: string,
	keepSessionId?: string
) {
	await db.update(user).set({ email }).where(eq(user.id, old.id));
	await auth.signOutEverywhere(old.id, keepSessionId);
	void mailEmailChanged(old, email);
}
