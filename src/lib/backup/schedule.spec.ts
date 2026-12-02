import { describe, expect, it } from 'vitest';
import { nextRun, parseCalendar, scheduleProblem } from './schedule';

const next = (expression: string, after: string) =>
	nextRun(parseCalendar(expression), new Date(after))?.toString();
const local = (s: string) => new Date(s).toString();

describe('calendar', () => {
	it('runs keywords at midnight', () => {
		expect(next('daily', '2026-12-02T10:00')).toBe(local('2026-12-03T00:00'));
		expect(next('hourly', '2026-12-02T10:00')).toBe(local('2026-12-02T11:00'));
		// 2026-12-02 is a Wednesday
		expect(next('weekly', '2026-12-02T10:00')).toBe(local('2026-12-07T00:00'));
		expect(next('monthly', '2026-12-02T10:00')).toBe(local('2027-01-01T00:00'));
	});

	it('is strictly after the given time', () => {
		expect(next('daily', '2026-12-03T00:00')).toBe(local('2026-12-04T00:00'));
		expect(next('daily', '2026-12-02T23:59:30')).toBe(local('2026-12-03T00:00'));
	});

	it('supports weekdays, dates, times, ranges, lists and steps', () => {
		expect(next('Sun 04:00', '2026-12-02T10:00')).toBe(local('2026-12-06T04:00'));
		expect(next('Mon..Fri 22:30', '2026-12-04T23:00')).toBe(local('2026-12-07T22:30'));
		expect(next('Sat..Mon 01:00', '2026-12-07T02:00')).toBe(local('2026-12-12T01:00'));
		expect(next('*-*-01 03:00', '2026-12-02T10:00')).toBe(local('2027-01-01T03:00'));
		expect(next('*-*-* 00,12:00', '2026-12-02T10:00')).toBe(local('2026-12-02T12:00'));
		expect(next('*:0/15', '2026-12-02T10:01')).toBe(local('2026-12-02T10:15'));
		expect(next('03:30', '2026-12-02T10:00')).toBe(local('2026-12-03T03:30'));
		expect(next('2027-02-29', '2026-12-02T10:00')).toBeUndefined();
	});

	it('explains mistakes', () => {
		expect(scheduleProblem('daily')).toBeNull();
		expect(scheduleProblem('Sun 04:00')).toBeNull();
		expect(scheduleProblem('')).toMatch(/empty/);
		expect(scheduleProblem('Funday')).toMatch(/weekday/);
		expect(scheduleProblem('25:00')).toMatch(/hour/);
		expect(scheduleProblem('04:00:30')).toMatch(/Seconds/);
		expect(scheduleProblem('Sun 04:00 now')).toMatch(/Invalid/);
	});
});
