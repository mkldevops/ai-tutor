export { DEFAULT_MISSION_MINUTES, MISSION_MINUTES_OPTIONS } from "#/domain/types";

export const IDLE_GAP_CAP_MS = 2 * 60_000;
export const WALL_TIME_FACTOR = 2;
export const SITTING_GAP_MS = 30 * 60_000;
export const ITEM_GRACE_MS = IDLE_GAP_CAP_MS;

const MINUTE_MS = 60_000;

export type TimeBoxReason = "active" | "wall";

export type TimeBox = {
	limitMinutes: number;
	activeMs: number;
	wallMs: number;
	startedAt: string | null;
	spent: boolean;
	reason: TimeBoxReason | null;
};

export type LimitReached = { at: number; reason: TimeBoxReason };

export type AnswerWindow = {
	timeUp: boolean;
	open: boolean;
	timeLeftMs: number | null;
	answerLeftMs: number | null;
};

export const utcDay = (at: Date) => at.toISOString().slice(0, 10);

function todaysEvents(events: readonly string[], now: Date): number[] {
	const day = utcDay(now);
	return events
		.map((e) => new Date(e))
		.filter((d) => !Number.isNaN(d.getTime()) && d.getTime() <= now.getTime() && utcDay(d) === day)
		.map((d) => d.getTime())
		.sort((a, b) => a - b);
}

const pauseCredit = (gap: number) => (gap < SITTING_GAP_MS ? Math.min(gap, IDLE_GAP_CAP_MS) : 0);

export function activeTime(events: readonly number[]): number {
	let total = 0;
	for (let i = 1; i < events.length; i += 1) total += pauseCredit((events[i] as number) - (events[i - 1] as number));
	return total;
}

export function sittingStart(events: readonly number[], now: number): number | null {
	const last = events.at(-1);
	if (last === undefined || now - last >= SITTING_GAP_MS) return null;
	let start = last;
	for (let i = events.length - 1; i > 0; i -= 1) {
		if ((events[i] as number) - (events[i - 1] as number) >= SITTING_GAP_MS) break;
		start = events[i - 1] as number;
	}
	return start;
}

function firstHit(from: number, until: number, active: number, sitting: number, limitMs: number): LimitReached | null {
	const hits: LimitReached[] = [];
	const need = limitMs - active;
	if (need <= IDLE_GAP_CAP_MS) hits.push({ at: from + Math.max(0, need), reason: "active" });
	hits.push({ at: Math.max(from, sitting + limitMs * WALL_TIME_FACTOR), reason: "wall" });
	const valid = hits.filter((h) => h.at <= until && h.at < from + SITTING_GAP_MS).sort((a, b) => a.at - b.at);
	return valid[0] ?? null;
}

function reachedIn(times: readonly number[], now: number, limitMs: number): LimitReached | null {
	let active = 0;
	let sitting = times[0] as number;
	let reached: LimitReached | null = null;
	for (let i = 0; i < times.length; i += 1) {
		const from = times[i] as number;
		const next = times[i + 1];
		reached ??= firstHit(from, next ?? Number.POSITIVE_INFINITY, active, sitting, limitMs);
		const gap = (next ?? now) - from;
		if (gap >= SITTING_GAP_MS) {
			if (active < limitMs) reached = null;
			if (next !== undefined) sitting = next;
		} else if (next !== undefined) active += pauseCredit(gap);
	}
	return reached;
}

export function limitReachedAt(events: readonly string[], now: Date, limitMinutes: number): LimitReached | null {
	const times = todaysEvents(events, now);
	if (times.length === 0) return null;
	return reachedIn(times, now.getTime(), limitMinutes * MINUTE_MS);
}

export function timeBox(events: readonly string[], now: Date, limitMinutes: number): TimeBox {
	const times = todaysEvents(events, now);
	const last = times.at(-1);
	if (last === undefined) {
		return { limitMinutes, activeMs: 0, wallMs: 0, startedAt: null, spent: false, reason: null };
	}
	const activeMs = activeTime(times);
	const sitting = sittingStart(times, now.getTime());
	const wallMs = sitting === null ? 0 : now.getTime() - sitting;
	const reached = reachedIn(times, now.getTime(), limitMinutes * MINUTE_MS);
	const spent = reached !== null && reached.at <= now.getTime();
	return {
		limitMinutes,
		activeMs,
		wallMs,
		startedAt: sitting === null ? null : new Date(sitting).toISOString(),
		spent,
		reason: spent && reached ? reached.reason : null,
	};
}

export function answerWindow(
	events: readonly string[],
	answers: readonly string[],
	now: Date,
	limitMinutes: number,
): AnswerWindow {
	const reached = limitReachedAt(events, now, limitMinutes);
	const at = now.getTime();
	if (reached === null) return { timeUp: false, open: true, timeLeftMs: null, answerLeftMs: null };
	if (reached.at > at) return { timeUp: false, open: true, timeLeftMs: reached.at - at, answerLeftMs: null };
	const answeredSince = answers.some((a) => Date.parse(a) >= reached.at);
	const graceLeft = reached.at + ITEM_GRACE_MS - at;
	const open = !answeredSince && graceLeft >= 0;
	return { timeUp: true, open, timeLeftMs: 0, answerLeftMs: open ? graceLeft : null };
}
