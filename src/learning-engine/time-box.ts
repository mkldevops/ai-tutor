export { DEFAULT_MISSION_MINUTES, MISSION_MINUTES_OPTIONS } from "#/domain/types";

export const IDLE_GAP_CAP_MS = 2 * 60_000;
export const WALL_TIME_FACTOR = 2;
export const SITTING_GAP_MS = 30 * 60_000;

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

export const utcDay = (at: Date) => at.toISOString().slice(0, 10);

function todaysEvents(events: readonly string[], now: Date): number[] {
	const day = utcDay(now);
	return events
		.map((e) => new Date(e))
		.filter((d) => !Number.isNaN(d.getTime()) && d.getTime() <= now.getTime() && utcDay(d) === day)
		.map((d) => d.getTime())
		.sort((a, b) => a - b);
}

export function activeTime(events: readonly number[]): number {
	let total = 0;
	for (let i = 1; i < events.length; i += 1) {
		const gap = (events[i] as number) - (events[i - 1] as number);
		if (gap < SITTING_GAP_MS) total += Math.min(gap, IDLE_GAP_CAP_MS);
	}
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

export function timeBox(events: readonly string[], now: Date, limitMinutes: number): TimeBox {
	const times = todaysEvents(events, now);
	const first = times[0];
	if (first === undefined) {
		return { limitMinutes, activeMs: 0, wallMs: 0, startedAt: null, spent: false, reason: null };
	}
	const activeMs = activeTime(times);
	const sitting = sittingStart(times, now.getTime());
	const wallMs = sitting === null ? 0 : now.getTime() - sitting;
	const limitMs = limitMinutes * MINUTE_MS;
	const reason: TimeBoxReason | null =
		activeMs >= limitMs ? "active" : wallMs >= limitMs * WALL_TIME_FACTOR ? "wall" : null;
	return {
		limitMinutes,
		activeMs,
		wallMs,
		startedAt: sitting === null ? null : new Date(sitting).toISOString(),
		spent: reason !== null,
		reason,
	};
}

export function spentBeforeLastEvent(events: readonly string[], now: Date, limitMinutes: number): boolean {
	const times = todaysEvents(events, now);
	const last = times.at(-1);
	if (last === undefined) return false;
	return timeBox(events, new Date(last), limitMinutes).spent;
}
