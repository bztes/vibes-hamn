/**
 * Slows down and blocks guessing of secrets (password, PIN, second factor). Single process:
 * keeping the counters in memory is enough.
 */

/** Every wrong guess waits this long before it is answered. */
export const penalty = (ms = 500) => new Promise((r) => setTimeout(r, ms));

export class Throttle {
	#entries = new Map<string, { failures: number; blockedUntil: number }>();

	/** `max` wrong guesses in a row for one key block it for `blockMs`. */
	constructor(
		private readonly max: number,
		private readonly blockMs: number,
		private readonly delayMs = 500
	) {}

	/** ms until the key may guess again, 0 when it is not blocked. */
	blockedMs(key = '') {
		return Math.max(0, (this.#entries.get(key)?.blockedUntil ?? 0) - Date.now());
	}

	succeed(key = '') {
		this.#entries.delete(key);
	}

	async fail(key = '') {
		await penalty(this.delayMs);
		const entry = this.#entries.get(key) ?? { failures: 0, blockedUntil: 0 };
		if (++entry.failures >= this.max) {
			entry.failures = 0;
			entry.blockedUntil = Date.now() + this.blockMs;
		}
		this.#entries.set(key, entry);
	}
}
