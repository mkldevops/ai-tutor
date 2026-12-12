import { describe, expect, it } from "vitest";
import { activeTime, IDLE_GAP_CAP_MS, spentBeforeLastEvent, timeBox, WALL_TIME_FACTOR } from "./time-box";

const START = new Date("2026-12-12T09:00:00.000Z");
const MIN = 60_000;
const at = (minutes: number) => new Date(START.getTime() + minutes * MIN).toISOString();
const every = (from: number, to: number, step: number) =>
	Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => at(from + i * step));
const now = (minutes: number) => new Date(START.getTime() + minutes * MIN);

describe("timeBox", () => {
	it("is open with no activity today", () => {
		expect(timeBox([], START, 15)).toEqual({
			limitMinutes: 15,
			activeMs: 0,
			wallMs: 0,
			startedAt: null,
			spent: false,
			reason: null,
		});
	});

	it("counts steady work as active time and closes at the limit", () => {
		expect(timeBox(every(0, 14, 1), now(14), 15)).toMatchObject({ activeMs: 14 * MIN, spent: false });
		expect(timeBox(every(0, 15, 1), now(15), 15)).toMatchObject({ activeMs: 15 * MIN, spent: true, reason: "active" });
	});

	it("caps each pause so idle gaps do not count as work", () => {
		const events = [at(0), at(1), at(8), at(9), at(19), at(20)];
		expect(activeTime(events.map(Date.parse))).toBe(MIN + IDLE_GAP_CAP_MS + MIN + IDLE_GAP_CAP_MS + MIN);
		expect(timeBox(events, now(20), 15)).toMatchObject({ activeMs: 7 * MIN, spent: false });
	});

	it("closes on wall time once twice the limit has passed since the first session of the day", () => {
		const events = [at(0), at(1), at(12), at(13), at(25), at(26)];
		expect(WALL_TIME_FACTOR).toBe(2);
		expect(timeBox(events, now(29), 15)).toMatchObject({ spent: false });
		expect(timeBox([...events, at(30)], now(30), 15)).toMatchObject({ spent: true, reason: "wall", wallMs: 30 * MIN });
	});

	it("closes a later sitting on the same day (12 Dec: seven sessions, last one at 12:13)", () => {
		const morning = every(0, 10, 1);
		const lunchtime = new Date("2026-12-12T12:13:00.000Z");
		expect(timeBox([...morning, lunchtime.toISOString()], lunchtime, 15)).toMatchObject({
			spent: true,
			reason: "wall",
		});
	});

	it("starts again on a new UTC day and ignores events after now", () => {
		const yesterday = every(-24 * 60, -24 * 60 + 30, 1);
		expect(timeBox(yesterday, now(0), 15)).toMatchObject({ activeMs: 0, spent: false, startedAt: null });
		expect(timeBox([at(0), at(40)], now(5), 15)).toMatchObject({ wallMs: 5 * MIN, spent: false });
	});

	it("follows the learner's own limit", () => {
		const events = every(0, 10, 1);
		expect(timeBox(events, now(10), 10).spent).toBe(true);
		expect(timeBox(events, now(10), 20).spent).toBe(false);
	});
});

describe("spentBeforeLastEvent", () => {
	it("lets the current item finish, then refuses the one after", () => {
		const working = every(0, 14, 1);
		expect(spentBeforeLastEvent(working, now(16), 15)).toBe(false);
		const finished = [...working, at(15)];
		expect(timeBox(finished, now(15), 15).spent).toBe(true);
		expect(spentBeforeLastEvent(finished, now(16), 15)).toBe(true);
	});

	it("still accepts the answer to an item started before the wall limit passed", () => {
		const events = [at(0), at(1), at(20)];
		expect(spentBeforeLastEvent(events, now(31), 15)).toBe(false);
		expect(timeBox(events, now(31), 15)).toMatchObject({ spent: true, reason: "wall" });
	});
});
