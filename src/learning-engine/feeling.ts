import { utcDay } from "./time-box";

export function feelingDue(lastAt: string | null | undefined, now: Date): boolean {
	if (!lastAt) return true;
	const last = new Date(lastAt);
	return Number.isNaN(last.getTime()) || utcDay(last) !== utcDay(now);
}
