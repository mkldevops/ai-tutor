import { describe, expect, it } from "vitest";
import { attemptMistake } from "./misconception-feedback";
import { median, SESSION_REPORT_THRESHOLDS, type SessionDay, sessionReport } from "./session-report";
import {
	buildDay,
	DIGIT_VALUE,
	december11,
	december12,
	december13,
	december13Rounding,
	KEPT_TAIL,
	POWERS,
	PROD_ROUNDING_SLIPS,
	ROUND,
	WRONG_WAY,
} from "./session-report-fixtures";

const empty = (day: string): SessionDay => ({
	day,
	sessions: [],
	attempts: [],
	events: [],
	statusChanges: [],
	feeling: null,
	quietMode: null,
	limitMinutes: 15,
});

describe("attemptMistake", () => {
	const attempt = (objectiveCode: string, a: { prompt: string; expected: string; response: string }) => ({
		objectiveCode,
		itemType: "numeric" as const,
		correct: false,
		...a,
	});

	it("names the patterns the guided feedback recognises", () => {
		expect(attemptMistake(attempt(ROUND, KEPT_TAIL))).toBe("rounding.kept_tail");
		expect(attemptMistake(attempt(ROUND, { ...KEPT_TAIL, response: "541,516" }))).toBe("rounding.kept_number");
		expect(attemptMistake(attempt(POWERS, WRONG_WAY))).toBe("powers10.wrong_direction");
		expect(attemptMistake(attempt(POWERS, { ...WRONG_WAY, response: "4,330" }))).toBe("powers10.too_far");
		expect(attemptMistake({ ...attempt(POWERS, { ...WRONG_WAY, response: "43.3" }), itemType: "digit_slide" })).toBe(
			"powers10.not_moved",
		);
		expect(
			attemptMistake(attempt("MA-Y4-FR-DIV10-100", { prompt: "7 ÷ 10 = ?", expected: "0.7", response: "7" })),
		).toBe("powers10.decimal_point");
	});

	it("names the missed carry and the wrong place in the rounding answers seen in prod", () => {
		for (const slip of PROD_ROUNDING_SLIPS.noCarry)
			expect(attemptMistake(attempt(ROUND, slip))).toBe("rounding.no_carry");
		for (const slip of PROD_ROUNDING_SLIPS.wrongPlace)
			expect(attemptMistake(attempt(ROUND, slip))).toBe("rounding.wrong_place");
	});

	it("reads the generated ×/÷ word problems as equations", () => {
		const box = {
			objectiveCode: POWERS,
			itemType: "word_problem" as const,
			prompt: "One box holds 43.3 kg of rice. How many kg do 10 boxes hold?",
			expected: "433",
			response: "4.33",
			correct: false,
		};
		expect(attemptMistake(box)).toBe("powers10.wrong_direction");
		const juice = {
			...box,
			prompt: "7.5 litres of juice are shared equally into 100 bottles. How many litres in each bottle?",
			expected: "0.075",
			response: "750",
		};
		expect(attemptMistake(juice)).toBe("powers10.wrong_direction");
		expect(attemptMistake({ ...box, prompt: "A box holds rice." })).toBeNull();
	});

	it("ignores right answers, unrelated objectives and answers with no recognisable pattern", () => {
		expect(attemptMistake({ ...attempt(ROUND, KEPT_TAIL), correct: true })).toBeNull();
		expect(attemptMistake(attempt(DIGIT_VALUE, KEPT_TAIL))).toBeNull();
		expect(attemptMistake(attempt(POWERS, { ...WRONG_WAY, response: "500" }))).toBeNull();
	});
});

describe("sessionReport on the 12 December pattern", () => {
	const report = sessionReport(december12(), december11());

	it("reports each step and kind with phase scores, hints, median time and status change", () => {
		expect(report.steps.map((s) => [s.code, s.kind, s.sessions])).toEqual([
			[ROUND, "lesson", 1],
			[DIGIT_VALUE, "review", 1],
			[POWERS, "lesson", 1],
			[ROUND, "extra", 6],
			[POWERS, "extra", 9],
		]);
		const round = report.steps[0];
		expect(round?.phases).toEqual({
			diagnostic: { right: 3, total: 4 },
			guided: { right: 5, total: 5 },
			independent: { right: 5, total: 6 },
			review: null,
		});
		expect(round?.medianResponseMs).toBe(8000);
		expect(round?.status).toEqual({ from: "emerging", to: "developing" });
		expect(report.steps[1]?.phases.review).toEqual({ right: 1, total: 4 });
		expect(report.steps[4]).toMatchObject({ hints: 18, medianResponseMs: 21000, status: null });
		expect(report.steps[4]?.phases.guided).toEqual({ right: 27, total: 45 });
	});

	it("flags kept-tail rounding as persisting and wrong-direction ×10 as new", () => {
		expect(report.mistakes).toEqual([
			{
				pattern: "rounding.kept_tail",
				today: 6,
				previous: 2,
				trend: "persisting",
				example: { prompt: KEPT_TAIL.prompt, response: KEPT_TAIL.response },
			},
			{
				pattern: "powers10.wrong_direction",
				today: 3,
				previous: 0,
				trend: "new",
				example: { prompt: WRONG_WAY.prompt, response: WRONG_WAY.response },
			},
		]);
	});

	it("flags accuracy falling and answers slowing in the last third of a session far past the limit", () => {
		const { fatigue } = report;
		expect(fatigue.answers).toBe(109);
		expect(fatigue.first?.score).toEqual({ right: 29, total: 36 });
		expect(fatigue.last?.score).toEqual({ right: 19, total: 36 });
		expect(fatigue.first?.medianResponseMs).toBe(8000);
		expect(fatigue.last?.medianResponseMs).toBe(21000);
		expect(fatigue).toMatchObject({ accuracyDropped: true, slowedDown: true, overLimit: true, limitMinutes: 15 });
		expect(Math.round(fatigue.activeMs / 60_000)).toBe(94);
	});

	it("flags a review rated 5 after 1 / 4 right", () => {
		expect(report.confidence).toEqual([
			expect.objectContaining({ code: DIGIT_VALUE, before: 1, after: 5, score: { right: 1, total: 4 }, gap: "over" }),
		]);
	});

	it("carries the feeling, Nova use, exits and both app versions", () => {
		expect(report.feeling).toBe(3);
		expect(report.nova).toEqual({ chatOpened: 2, quietMode: false });
		expect(report.lessonExits).toBe(1);
		expect(report.versions).toEqual(["f6e5d4c3b2a1"]);
		expect(report.sinceLast).toMatchObject({
			day: "2026-12-11",
			versions: ["a1b2c3d4e5f6"],
			versionChanged: true,
			accuracy: { today: { right: 80, total: 109 }, previous: { right: 23, total: 25 } },
		});
		expect(report.sinceLast?.worse).toEqual([]);
		expect(report.sinceLast?.improved).toEqual([]);
	});
});

describe("sessionReport since the last session", () => {
	it("reproduces the known report: kept-tail rounding persisting, wrong-direction ×10 gone", () => {
		const report = sessionReport(december13(), december12());
		expect(report.mistakes.map((m) => [m.pattern, m.trend, m.today, m.previous])).toEqual([
			["rounding.kept_tail", "persisting", 1, 6],
			["powers10.wrong_direction", "gone", 0, 3],
		]);
		expect(report.fatigue).toMatchObject({ accuracyDropped: false, slowedDown: false, overLimit: false });
		expect(report.sinceLast?.versionChanged).toBe(false);
		expect(report.sinceLast?.improved.map((s) => s.code)).toEqual([POWERS]);
		expect(report.confidence).toEqual([]);
	});

	it("does not call a pattern gone when its step was not practised", () => {
		const today = december13();
		const onlyRounding = {
			...today,
			sessions: today.sessions.filter((s) => s.objectiveCode === ROUND),
		};
		const report = sessionReport(onlyRounding, december12());
		expect(report.mistakes.map((m) => m.pattern)).toEqual(["rounding.kept_tail"]);
	});
});

describe("sessionReport rounding slips", () => {
	it("flags the missed carry and the wrong place modelled on 13 Dec, with the kept tail gone", () => {
		const report = sessionReport(december13Rounding(), december12());
		expect(report.mistakes.map((m) => [m.pattern, m.trend, m.today, m.previous])).toEqual([
			["rounding.no_carry", "new", 3, 0],
			["rounding.wrong_place", "new", 2, 0],
			["rounding.kept_tail", "gone", 0, 6],
		]);
		expect(report.mistakes[0]?.example).toEqual({ prompt: "Round 341,986 to the nearest 100.", response: "341,900" });
	});
});

describe("sessionReport empty and partial states", () => {
	it("returns an empty report without inventing scores", () => {
		const report = sessionReport(empty("2026-12-12"), null);
		expect(report).toMatchObject({ answers: 0, steps: [], mistakes: [], confidence: [], sinceLast: null });
		expect(report.fatigue).toMatchObject({ first: null, last: null, accuracyDropped: false, overLimit: false });
	});

	it("marks patterns as seen on a first session and ignores a previous day with no answers", () => {
		const report = sessionReport(december12(), empty("2026-12-10"));
		expect(report.sinceLast).toBeNull();
		expect(report.mistakes.map((m) => m.trend)).toEqual(["seen", "seen"]);
	});

	it("leaves timing and confidence out when they were not recorded", () => {
		const day = december13();
		const untimed = { ...day, attempts: day.attempts.map((a) => ({ ...a, responseMs: null })) };
		const report = sessionReport(untimed, null);
		expect(report.steps.every((s) => s.medianResponseMs === null)).toBe(true);
		expect(report.fatigue.first?.medianResponseMs).toBeNull();
		expect(report.fatigue.slowedDown).toBe(false);
		expect(report.confidence).toEqual([]);
	});

	it("keeps only the requested day's answers", () => {
		const day = december12();
		const report = sessionReport({ ...day, day: "2026-12-13" }, null);
		expect(report.answers).toBe(0);
	});

	it("does not compare a rating with part of a session that crossed midnight", () => {
		const day = december12();
		const split = {
			...day,
			sessions: day.sessions.map((s) => (s.id === "s12-review" ? { ...s, updatedAt: "2026-12-13T00:05:00.000Z" } : s)),
		};
		expect(sessionReport(split, null).confidence).toEqual([]);
	});

	it("keeps a change of exactly the threshold", () => {
		const prev = buildDay(
			"2026-12-11",
			"2026-12-11T16:00:00.000Z",
			40_000,
			"v1",
			[{ id: "a", code: ROUND, kind: "extra" }],
			(i) => ({ answer: KEPT_TAIL, correct: i < 2, ms: 5000 }),
		);
		const today = buildDay(
			"2026-12-12",
			"2026-12-12T16:00:00.000Z",
			40_000,
			"v1",
			[{ id: "b", code: ROUND, kind: "extra" }],
			(i) => ({ answer: KEPT_TAIL, correct: i < 3, ms: 5000 }),
		);
		expect(sessionReport(today, prev).sinceLast?.improved.map((s) => s.code)).toEqual([ROUND]);
		expect(sessionReport(prev, today).sinceLast?.worse.map((s) => s.code)).toEqual([ROUND]);
	});

	it("uses a single threshold table", () => {
		expect(SESSION_REPORT_THRESHOLDS.fatigueMinAnswers).toBeGreaterThan(2);
		expect(median([3, 1, 2])).toBe(2);
		expect(median([1, 2, 3, 4])).toBe(2.5);
		expect(median([])).toBeNull();
	});
});
