import { describe, expect, it } from "vitest";
import { secondsLeft, sprintAnnouncement, sprintVerdict } from "./bonus-sprint-text";

describe("sprint countdown text", () => {
	it("rounds the remaining time up to whole seconds", () => {
		expect(secondsLeft(60_000)).toBe(60);
		expect(secondsLeft(9_001)).toBe(10);
		expect(secondsLeft(0)).toBe(0);
		expect(secondsLeft(-5)).toBe(0);
	});

	it("announces once at 10 seconds left and when time is up", () => {
		expect(sprintAnnouncement(11, false)).toBe("");
		expect(sprintAnnouncement(10, false)).toBe("10 seconds left.");
		expect(sprintAnnouncement(3, false)).toBe("10 seconds left.");
		expect(sprintAnnouncement(0, true)).toBe("Time is up.");
	});

	it("compares the result with the best sprint before this one", () => {
		expect(sprintVerdict(7, 7, 5)).toBe("A new best sprint.");
		expect(sprintVerdict(5, 5, 5)).toBe("Level with your best sprint.");
		expect(sprintVerdict(3, 8, 8)).toBe("Your best is 8.");
		expect(sprintVerdict(0, 4, 4)).toContain("do not count against you");
	});
});
