import { describe, expect, it } from "vitest";
import { ITEM_GRACE_MS } from "#/learning-engine/time-box";
import { missionClock } from "./mission-clock";

const MIN = 60_000;

describe("missionClock", () => {
	it("stays quiet with no limit in sight", () => {
		expect(missionClock({ timeUp: false, timeLeftMs: null, answerLeftMs: null }, 10 * MIN)).toEqual({
			limitPassed: false,
			graceOver: false,
			nextChangeMs: null,
		});
	});

	it("notices the limit without a submit, then the end of the grace", () => {
		const input = { timeUp: false, timeLeftMs: MIN, answerLeftMs: null };
		expect(missionClock(input, 0)).toEqual({ limitPassed: false, graceOver: false, nextChangeMs: MIN });
		expect(missionClock(input, MIN)).toEqual({ limitPassed: true, graceOver: false, nextChangeMs: ITEM_GRACE_MS });
		expect(missionClock(input, MIN + ITEM_GRACE_MS)).toMatchObject({ limitPassed: true, graceOver: true });
	});

	it("follows the grace the server reports once the time is up", () => {
		const input = { timeUp: true, timeLeftMs: 0, answerLeftMs: 30_000 };
		expect(missionClock(input, 0)).toEqual({ limitPassed: true, graceOver: false, nextChangeMs: 30_000 });
		expect(missionClock(input, 30_000).graceOver).toBe(true);
		expect(missionClock({ ...input, answerLeftMs: null }, 0).graceOver).toBe(true);
	});
});
