export { DEFAULT_MISSION_MINUTES, MISSION_MINUTES_OPTIONS } from "#/domain/types";

export const IDLE_GAP_CAP_MS = 2 * 60_000;
export const WALL_TIME_FACTOR = 2;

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
		total += Math.min((events[i] as number) - (events[i - 1] as number), IDLE_GAP_CAP_MS);
	}
	return total;
}

export function timeBox(events: readonly string[], now: Date, limitMinutes: number): TimeBox {
	const times = todaysEvents(events, now);
	const first = times[0];
	if (first === undefined) {
		return { limitMinutes, activeMs: 0, wallMs: 0, startedAt: null, spent: false, reason: null };
	}
	const activeMs = activeTime(times);
	const wallMs = now.getTime() - first;
	const limitMs = limitMinutes * MINUTE_MS;
	const reason: TimeBoxReason | null =
		activeMs >= limitMs ? "active" : wallMs >= limitMs * WALL_TIME_FACTOR ? "wall" : null;
	return {
		limitMinutes,
		activeMs,
		wallMs,
		startedAt: new Date(first).toISOString(),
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
