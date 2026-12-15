/**
 * Slows down and blocks guessing and mail bombing. Single process: keeping the
 * state in memory is enough.
 */

/** Every wrong guess waits this long before it is answered. */
export const penalty = (ms = 500) => new Promise((r) => setTimeout(r, ms));

export class Throttle {
	#entries = new Map<string, { hits: number; blockedUntil: number }>();

	/** `max` hits in a row for one key block it for `blockMs`. */
	constructor(
		private readonly max: number,
		private readonly blockMs: number
	) {}

	/** Whole minutes until the key may try again, 0 when it is not blocked. */
	blockedMinutes(key = '') {
		const ms = (this.#entries.get(key)?.blockedUntil ?? 0) - Date.now();
		return ms > 0 ? Math.ceil(ms / 60_000) : 0;
	}

	hit(key = '') {
		const entry = this.#entries.get(key) ?? { hits: 0, blockedUntil: 0 };
		if (++entry.hits >= this.max) {
			entry.hits = 0;
			entry.blockedUntil = Date.now() + this.blockMs;
		}
		this.#entries.set(key, entry);
	}
}

/** Values that expire after a while (one-time secrets). Expired ones are swept on `set`. */
export class ExpiringMap<T> {
	#entries = new Map<string, { value: T; expires: number }>();

	constructor(private readonly ttlMs: number) {}

	set(key: string, value: T) {
		const now = Date.now();
		for (const [k, e] of this.#entries) if (e.expires < now) this.#entries.delete(k);
		this.#entries.set(key, { value, expires: now + this.ttlMs });
	}

	get(key: string): T | undefined {
		const e = this.#entries.get(key);
		return e && e.expires >= Date.now() ? e.value : undefined;
	}

	delete(key: string) {
		this.#entries.delete(key);
	}

	/** Gets and removes: a secret that works once. */
	take(key: string): T | undefined {
		const value = this.get(key);
		this.delete(key);
		return value;
	}
}
