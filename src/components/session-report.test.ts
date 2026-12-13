import { describe, expect, it } from "vitest";
import { type SessionDay, sessionReport } from "#/learning-engine/session-report";
import { december11, december12, december13, ordinaryDay } from "#/learning-engine/session-report-fixtures";
import {
	confidenceLine,
	durationText,
	fatigueLines,
	feelingLine,
	formatDay,
	kindLabel,
	mistakeLine,
	novaLine,
	phaseLines,
	scoreText,
	sinceLastLine,
	stepDetailLine,
	versionLine,
} from "./session-report";

const empty: SessionDay = {
	day: "2026-12-12",
	sessions: [],
	attempts: [],
	events: [],
	statusChanges: [],
	feeling: null,
	quietMode: null,
	limitMinutes: 15,
};

const allLines = (r: ReturnType<typeof sessionReport>) =>
	[
		...r.steps.flatMap((s) => [...phaseLines(s).map((p) => p.score), stepDetailLine(s)]),
		...r.mistakes.map((m) => mistakeLine(m, r.sinceLast?.day ?? null)),
		...fatigueLines(r.fatigue).map((l) => l.text),
		...r.confidence.map(confidenceLine),
		feelingLine(r),
		novaLine(r),
		versionLine(r.versions, r.sinceLast),
		sinceLastLine(r),
	].filter((l): l is string => l !== null);

describe("session report lines", () => {
	it("words the 12 December report and flags all four patterns", () => {
		const r = sessionReport(december12(), december11());
		expect(mistakeLine(r.mistakes[0] as never, "2026-12-11")).toBe(
			"6 times today (2 on Fri 11 Dec), e.g. Round 541,516 to the nearest 1,000 answered 542,516.",
		);
		expect(mistakeLine(r.mistakes[1] as never, "2026-12-11")).toBe(
			"3 times today (none on Fri 11 Dec), e.g. 43.3 × 10 answered 4.33.",
		);
		const fatigue = fatigueLines(r.fatigue);
		expect(fatigue.map((l) => [l.key, l.flagged])).toEqual([
			["time", true],
			["accuracy", true],
			["speed", true],
		]);
		expect(fatigue[0]?.text).toBe(
			"1 h 34 min of active practice, extra practice included, against a 15 min mission limit.",
		);
		expect(fatigue[1]?.text).toBe(
			"Accuracy fell in the last third of the answers: 19 of 36 right, against 29 of 36 right in the first third.",
		);
		expect(confidenceLine(r.confidence[0] as never)).toBe(
			"Rated 5 of 5 after the review (1 before); 1 of 4 right in the review. The rating is well above the result.",
		);
		expect(feelingLine(r)).toBe("Said the day felt: too hard.");
		expect(novaLine(r)).toBe(
			"Opened the chat with Nova 2 times · Coach mode on · left a lesson before the end 1 time.",
		);
		expect(versionLine(r.versions, r.sinceLast)).toBe("App version f6e5d4c3b2a1; on Fri 11 Dec it was a1b2c3d4e5f6.");
		expect(stepDetailLine(r.steps[0] as never)).toBe("No hints · typical answer 8 s · Emerging → Developing.");
	});

	it("flags nothing on an ordinary lesson", () => {
		const r = sessionReport(ordinaryDay(), null);
		expect(r.fatigue.first?.score).toEqual({ right: 5, total: 5 });
		expect(r.fatigue.last?.score).toEqual({ right: 3, total: 5 });
		expect(fatigueLines(r.fatigue).filter((l) => l.flagged)).toEqual([]);
		expect(r.confidence).toEqual([expect.objectContaining({ after: 3, score: { right: 4, total: 6 }, gap: null })]);
		expect(r.mistakes).toEqual([]);
	});

	it("labels extra practice rounds and repeated sessions", () => {
		const r = sessionReport(december12(), december11());
		expect(r.steps.map(kindLabel)).toEqual([
			"Lesson",
			"Review",
			"Lesson",
			"Extra practice, 6 rounds",
			"Extra practice, 9 rounds",
		]);
		expect(stepDetailLine(r.steps[4] as never)).toBe("18 hints · typical answer 21 s.");
	});

	it("words a gone pattern against the previous day", () => {
		const r = sessionReport(december13(), december12());
		const gone = r.mistakes.find((m) => m.trend === "gone");
		expect(mistakeLine(gone as never, r.sinceLast?.day ?? null)).toBe(
			"3 times on Sat 12 Dec, none today on the same step.",
		);
		expect(versionLine(r.versions, r.sinceLast)).toBe("Same app version as on Sat 12 Dec (f6e5d4c3b2a1).");
	});

	it("has no empty fractions or placeholders in empty and partial states", () => {
		const partial = sessionReport(
			{ ...december13(), attempts: december13().attempts.map((a) => ({ ...a, responseMs: null })) },
			null,
		);
		for (const r of [sessionReport(empty, null), partial]) {
			for (const line of allLines(r)) {
				expect(line).not.toMatch(/\b0 of 0\b|0 \/ 0|NaN|undefined|null|—/);
			}
		}
		const blank = sessionReport(empty, null);
		expect(fatigueLines(blank.fatigue)).toEqual([]);
		expect([feelingLine(blank), novaLine(blank), versionLine(blank.versions, null), sinceLastLine(blank)]).toEqual([
			null,
			null,
			null,
			null,
		]);
	});

	it("formats scores, durations and days", () => {
		expect(scoreText({ right: 0, total: 0 })).toBeNull();
		expect(scoreText(null)).toBeNull();
		expect(scoreText({ right: 0, total: 3 })).toBe("0 of 3 right");
		expect(durationText(0)).toBeNull();
		expect(durationText(null)).toBeNull();
		expect(durationText(8_400)).toBe("8 s");
		expect(durationText(300)).toBe("under 1 s");
		expect(durationText(15 * 60_000)).toBe("15 min");
		expect(formatDay("2026-12-12")).toBe("Sat 12 Dec");
	});
});
