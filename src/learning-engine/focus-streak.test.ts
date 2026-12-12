import { describe, expect, it } from "vitest";
import { bestStreakOn, type DatedStreakAnswer, focusStreak, type StreakAnswer, streakSegments } from "./focus-streak";

const right = (mode: StreakAnswer["mode"] = "guided"): StreakAnswer => ({ mode, correct: true, hintsUsed: 0 });
const wrong = (mode: StreakAnswer["mode"] = "guided"): StreakAnswer => ({ mode, correct: false, hintsUsed: 0 });
const hinted = (): StreakAnswer => ({ mode: "guided", correct: true, hintsUsed: 1 });

describe("focus streak", () => {
	it("counts correct answers in a row without a hint", () => {
		expect(focusStreak([right(), right(), right("independent")])).toEqual({ current: 3, best: 3 });
	});

	it("resets on a wrong answer and keeps the best run", () => {
		expect(focusStreak([right(), right(), right(), wrong(), right()])).toEqual({ current: 1, best: 3 });
	});

	it("resets on an answer reached with a hint", () => {
		expect(focusStreak([right(), right(), hinted()])).toEqual({ current: 0, best: 2 });
	});

	it("drops to zero as soon as a hint is shown on the current question", () => {
		expect(focusStreak([right(), right()], 1)).toEqual({ current: 0, best: 2 });
	});

	it("ignores the warm-up and review checks", () => {
		const log: StreakAnswer[] = [
			{ mode: "diagnostic", correct: false, hintsUsed: 0 },
			right(),
			{ mode: "review", correct: false, hintsUsed: 0 },
			right("independent"),
		];
		expect(focusStreak(log)).toEqual({ current: 2, best: 2 });
	});

	it("starts at zero", () => {
		expect(focusStreak([])).toEqual({ current: 0, best: 0 });
	});

	it("fills at most five segments", () => {
		expect(streakSegments(3)).toBe(3);
		expect(streakSegments(8)).toBe(5);
	});
});

describe("best streak of the day", () => {
	const now = new Date("2026-12-12T15:00:00.000Z");
	const at = (sessionId: string, minute: number, answer: StreakAnswer, day = "2026-12-12"): DatedStreakAnswer => ({
		...answer,
		sessionId,
		createdAt: `${day}T14:${String(minute).padStart(2, "0")}:00.000Z`,
	});

	it("takes the best run of any session today, in answer order", () => {
		const answers = [
			at("a", 3, right()),
			at("a", 1, right()),
			at("a", 2, wrong()),
			at("b", 5, right()),
			at("b", 6, right()),
			at("b", 7, right("independent")),
		];
		expect(bestStreakOn(answers, now)).toBe(3);
	});

	it("does not join runs across sessions", () => {
		expect(bestStreakOn([at("a", 1, right()), at("b", 2, right())], now)).toBe(1);
	});

	it("ignores other days and unreadable dates", () => {
		const answers = [
			at("a", 1, right(), "2026-12-11"),
			at("a", 2, right(), "2026-12-11"),
			{ ...right(), sessionId: "c", createdAt: "not a date" },
		];
		expect(bestStreakOn(answers, now)).toBe(0);
	});
});
