/**
 * Calendar expressions of backup and prune schedules: the part of systemd's `OnCalendar`
 * syntax that older versions passed to resticprofile, in local time (TZ of the app).
 *
 *   daily · hourly · weekly · monthly · yearly
 *   [weekdays] [[year-]month-day] [hour:minute[:second]]
 *
 *   Sun 04:00 · Mon..Fri 22:30 · *-*-01 03:00 · *-*-* 00,12:00 · *:0/15
 *
 * Each component is `*`, a number, a range `a..b`, a step `a/n` or `*\/n`, or a comma list
 * of those. Weekdays are names (`Mon`, `Monday`) or ranges of names. The resolution is a
 * minute: seconds must be 0.
 */
export interface Calendar {
	/** `null` = any */
	weekdays: Set<number> | null;
	years: Set<number> | null;
	months: Set<number> | null;
	days: Set<number> | null;
	hours: Set<number> | null;
	minutes: Set<number> | null;
}

export const KEYWORDS: Record<string, string> = {
	minutely: '*-*-* *:*:00',
	hourly: '*-*-* *:00:00',
	daily: '*-*-* 00:00:00',
	weekly: 'Mon *-*-* 00:00:00',
	monthly: '*-*-01 00:00:00',
	quarterly: '*-01,04,07,10-01 00:00:00',
	yearly: '*-01-01 00:00:00',
	annually: '*-01-01 00:00:00'
};

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const WEEKDAY_NAMES = [
	'sunday',
	'monday',
	'tuesday',
	'wednesday',
	'thursday',
	'friday',
	'saturday'
];

function weekday(name: string) {
	const n = name.toLowerCase();
	const i = WEEKDAYS.indexOf(n) >= 0 ? WEEKDAYS.indexOf(n) : WEEKDAY_NAMES.indexOf(n);
	if (i < 0) throw new Error(`Unknown weekday ${name}`);
	return i;
}

function weekdays(text: string) {
	const set = new Set<number>();
	for (const part of text.split(',')) {
		const [a, b] = part.split('..');
		if (b === undefined) {
			set.add(weekday(a));
			continue;
		}
		// ranges wrap around the week: Sat..Mon
		const from = weekday(a);
		const to = weekday(b);
		for (let d = from; ; d = (d + 1) % 7) {
			set.add(d);
			if (d === to) break;
		}
	}
	return set;
}

function number(text: string, min: number, max: number, what: string) {
	if (!/^\d+$/.test(text)) throw new Error(`Invalid ${what}: ${text}`);
	const n = Number(text);
	if (n < min || n > max) throw new Error(`The ${what} ${n} is not between ${min} and ${max}`);
	return n;
}

/** One component (`*`, `5`, `1..5`, `0/15`, `*\/2`, lists), `null` = any. */
function component(text: string, min: number, max: number, what: string): Set<number> | null {
	if (text === '*') return null;
	const set = new Set<number>();
	for (const part of text.split(',')) {
		const [range, stepText] = part.split('/');
		const step = stepText === undefined ? 1 : number(stepText, 1, max, `step of the ${what}`);
		let from: number;
		let to: number;
		if (range === '*') [from, to] = [min, max];
		else if (range.includes('..')) {
			const [a, b] = range.split('..');
			[from, to] = [number(a, min, max, what), number(b, min, max, what)];
			if (from > to) throw new Error(`Invalid range of the ${what}: ${range}`);
		} else {
			from = number(range, min, max, what);
			to = stepText === undefined ? from : max;
		}
		for (let n = from; n <= to; n += step) set.add(n);
	}
	return set;
}

/** Parses a calendar expression, throws with a readable message. */
export function parseCalendar(expression: string): Calendar {
	const text = expression.trim();
	if (!text) throw new Error('The schedule is empty');
	const tokens = (KEYWORDS[text.toLowerCase()] ?? text).split(/\s+/);
	const calendar: Calendar = {
		weekdays: null,
		years: null,
		months: null,
		days: null,
		hours: new Set([0]),
		minutes: new Set([0])
	};
	let i = 0;
	if (/^[a-z]/i.test(tokens[i] ?? '')) calendar.weekdays = weekdays(tokens[i++]);
	if (tokens[i]?.includes('-')) {
		const parts = tokens[i++].split('-');
		if (parts.length < 2 || parts.length > 3) throw new Error(`Invalid date: ${tokens[i - 1]}`);
		const [year, month, day] = parts.length === 3 ? parts : ['*', ...parts];
		calendar.years = component(year, 1970, 2199, 'year');
		calendar.months = component(month, 1, 12, 'month');
		calendar.days = component(day, 1, 31, 'day');
	}
	if (tokens[i]?.includes(':')) {
		const parts = tokens[i++].split(':');
		if (parts.length < 2 || parts.length > 3) throw new Error(`Invalid time: ${tokens[i - 1]}`);
		const [hour, minute, second = '00'] = parts;
		if (!/^0+$/.test(second)) throw new Error('Seconds are not supported, use :00');
		calendar.hours = component(hour, 0, 23, 'hour');
		calendar.minutes = component(minute, 0, 59, 'minute');
	}
	if (i < tokens.length) throw new Error(`Invalid schedule near "${tokens[i]}"`);
	if (i === 0) throw new Error('Invalid schedule');
	return calendar;
}

/** Problem with a calendar expression, `null` = fine. */
export function scheduleProblem(expression: string): string | null {
	try {
		parseCalendar(expression);
		return null;
	} catch (e) {
		return e instanceof Error ? e.message : String(e);
	}
}

const has = (set: Set<number> | null, n: number) => set === null || set.has(n);

const sorted = (set: Set<number> | null, min: number, max: number) =>
	set ? [...set].sort((a, b) => a - b) : Array.from({ length: max - min + 1 }, (_, i) => min + i);

/** how far ahead a run is searched (e.g. Feb 29 on a Monday) */
const SEARCH_DAYS = 366 * 8;

/** The first run strictly after `after` (local time, minute resolution), `null` = never. */
export function nextRun(calendar: Calendar, after: Date): Date | null {
	const start = new Date(after);
	start.setSeconds(0, 0);
	start.setMinutes(start.getMinutes() + 1);
	const hours = sorted(calendar.hours, 0, 23);
	const minutes = sorted(calendar.minutes, 0, 59);
	const day = new Date(start.getFullYear(), start.getMonth(), start.getDate());
	for (let n = 0; n < SEARCH_DAYS; n++, day.setDate(day.getDate() + 1)) {
		if (
			!has(calendar.years, day.getFullYear()) ||
			!has(calendar.months, day.getMonth() + 1) ||
			!has(calendar.days, day.getDate()) ||
			!has(calendar.weekdays, day.getDay())
		) {
			continue;
		}
		for (const h of hours) {
			for (const m of minutes) {
				const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m);
				// a time skipped by a DST change lands in another hour: skip it
				if (at.getHours() !== h || at.getMinutes() !== m) continue;
				if (at >= start) return at;
			}
		}
	}
	return null;
}

/** The first run of a calendar expression after `after`, `null` = never or invalid. */
export function nextRunOf(expression: string, after = new Date()): Date | null {
	try {
		return nextRun(parseCalendar(expression), after);
	} catch {
		return null;
	}
}
