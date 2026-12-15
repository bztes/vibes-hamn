import { getConfig } from './config';
import { sendMail } from './notify';

type Recipient = { username: string; email: string };

/** Placeholder addresses from the passwordless migration; nobody reads them. */
const isPlaceholder = (address: string) => address.endsWith('@localhost');

/**
 * How a secret for this address is delivered. Depends only on the address and
 * the config, so the answer can't reveal whether an account exists.
 */
export const deliveryFor = (address: string): 'email' | 'log' =>
	getConfig().smtp && !isPlaceholder(address) ? 'email' : 'log';

/**
 * Emails a user a secret (sign-in link, confirmation code). Without an SMTP
 * server, for placeholder addresses, or when sending fails, `logLine` goes to
 * the server log instead, so an admin can always get in.
 */
export async function mailSecret(
	to: Recipient,
	subject: string,
	text: string,
	logLine: string
): Promise<'email' | 'log'> {
	if (deliveryFor(to.email) === 'email' && (await send(to, subject, text))) return 'email';
	console.log(logLine);
	return 'log';
}

/** Tells the old address that the account's email was changed (best effort). */
export async function mailEmailChanged(to: Recipient, newEmail: string) {
	if (deliveryFor(to.email) !== 'email') return;
	await send(
		to,
		'Your email address was changed',
		`the email address of your Hamn account was changed to ${newEmail}. Sign-in links now go there.\n\nIf this wasn't you, ask an admin to reset your account.`
	);
}

async function send(to: Recipient, subject: string, text: string) {
	try {
		await sendMail(to.email, subject, `Hi ${to.username},\n\n${text}`);
		return true;
	} catch (e) {
		console.error('could not send email', e);
		return false;
	}
}
