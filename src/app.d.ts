// See https://svelte.dev/docs/kit/types#app.d.ts
import type { AuthLocals } from '@bztes/vibes-pwdless/server';
import type { SessionUser } from '#lib/server/auth.js';

declare global {
	/** The app's version from package.json, injected at build time. */
	const __APP_VERSION__: string;

	namespace App {
		// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- the lib's locals
		interface Locals extends AuthLocals<SessionUser> {}
	}
}

export {};
