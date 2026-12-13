import { describe, expect, it } from "vitest";
import { stepProgress, todayConfidence, todayScore, wentWell } from "./landing";

const NOW = new Date("2026-11-21T12:00:00.000Z");
const TODAY = "2026-11-21T09:00:00.000Z";
const YESTERDAY = "2026-11-20T09:00:00.000Z";

const answer = (correct: boolean, createdAt = TODAY, mode: "guided" | "independent" | "diagnostic" = "guided") => ({
	mode,
	correct,
	createdAt,
});

describe("todayScore", () => {
	it("counts right over answered for today only", () => {
		const attempts = [answer(true), answer(false), answer(true), answer(true, YESTERDAY), answer(false, YESTERDAY)];
		expect(todayScore(attempts, NOW)).toEqual({ right: 2, answered: 3 });
	});

	it("has no score when nothing was answered today, never 0 / 0", () => {
		expect(todayScore([], NOW)).toBeNull();
		expect(todayScore([answer(true, YESTERDAY)], NOW)).toBeNull();
	});

	it("ignores rows with a broken date", () => {
		expect(todayScore([answer(true), answer(true, "not a date")], NOW)).toEqual({ right: 1, answered: 1 });
	});
});

describe("todayConfidence", () => {
	const session = (updatedAt: string, confidence: { before?: number; after?: number } | null) => ({
		updatedAt,
		confidence,
	});

	it("shows before and after from the latest session that has both", () => {
		expect(
			todayConfidence([
				session("2026-11-21T09:00:00.000Z", { before: 1, after: 3 }),
				session("2026-11-21T10:00:00.000Z", { before: 2, after: 4 }),
				session("2026-11-21T11:00:00.000Z", { before: 5 }),
			]),
		).toEqual({ before: 2, after: 4 });
	});

	it("hides the tile when either rating is missing", () => {
		expect(todayConfidence([session(TODAY, { before: 2 })])).toBeNull();
		expect(todayConfidence([session(TODAY, { after: 4 })])).toBeNull();
		expect(todayConfidence([session(TODAY, null), session(TODAY, {})])).toBeNull();
		expect(todayConfidence([])).toBeNull();
	});
});

describe("stepProgress", () => {
	const lesson = (phase: string) => ({ kind: "lesson", phase, index: 0, items: [] });

	it("counts the flight steps a lesson has passed", () => {
		expect(stepProgress(lesson("diagnostic"))).toEqual({ done: 1, total: 4 });
		expect(stepProgress(lesson("guided"))).toEqual({ done: 2, total: 4 });
		expect(stepProgress(lesson("independent"))).toEqual({ done: 3, total: 4 });
	});

	it("has no progress before the first step is passed or once complete", () => {
		expect(stepProgress(lesson("instruction"))).toBeNull();
		expect(stepProgress(lesson("complete"))).toBeNull();
		expect(stepProgress(null)).toBeNull();
	});

	it("counts the questions a review has answered", () => {
		expect(stepProgress({ kind: "review", phase: "review", index: 2, items: [1, 2, 3, 4] })).toEqual({
			done: 2,
			total: 4,
		});
		expect(stepProgress({ kind: "review", phase: "review", index: 0, items: [1, 2] })).toBeNull();
	});
});

describe("wentWell", () => {
	const ROUND = "MA-Y5-PV-ROUND";
	const round = (correct: boolean, at: string, response = correct ? "55,900" : "55,933") => ({
		...answer(correct, at),
		objectiveCode: ROUND,
		prompt: "Round 55,933 to the nearest 100.",
		expected: "55,900",
		response,
		hintsUsed: 0,
	});
	const other = (correct: boolean, at: string, mode: "guided" | "independent" = "independent") => ({
		...answer(correct, at, mode),
		objectiveCode: "MA-Y3-PV-ADD",
		prompt: "12 + 5",
		expected: "17",
		response: correct ? "17" : "18",
		hintsUsed: 0,
	});
	const titleOf = (code: string) => (code === ROUND ? "Rounding big numbers" : code);
	const at = (minute: number) => `2026-11-21T09:${String(minute).padStart(2, "0")}:00.000Z`;

	it("names a rounding slip that did not come back", () => {
		const attempts = [round(false, at(1)), round(true, at(2)), round(true, at(3)), round(false, at(4), "55,800")];
		expect(wentWell({ attempts, secured: [], titleOf, now: NOW })).toBe(
			"Keeping the digits after the rounding place did not come back: 2 of the next 3 rounding answers were right.",
		);
	});

	it("says nothing about the slip when it repeated or too few answers followed", () => {
		const repeated = [round(false, at(1)), round(true, at(2)), round(false, at(3))];
		expect(wentWell({ attempts: repeated, secured: [], titleOf, now: NOW })).toBeNull();
		const short = [round(false, at(1)), round(true, at(2))];
		expect(wentWell({ attempts: short, secured: [], titleOf, now: NOW })).toBeNull();
	});

	it("names a step the engine secured today", () => {
		const secured = [
			{
				objectiveCode: ROUND,
				fromStatus: "developing" as const,
				toStatus: "secure" as const,
				actor: "system" as const,
				createdAt: TODAY,
			},
			{
				objectiveCode: "X",
				fromStatus: "developing" as const,
				toStatus: "secure" as const,
				actor: "parent" as const,
				createdAt: at(30),
			},
			{
				objectiveCode: "Y",
				fromStatus: "developing" as const,
				toStatus: "secure" as const,
				actor: "system" as const,
				createdAt: YESTERDAY,
			},
		];
		expect(wentWell({ attempts: [], secured, titleOf, now: NOW })).toBe("Rounding big numbers is now Secure.");
		const lasting = [{ ...secured[0], fromStatus: "needs_review" as const, toStatus: "mastered" as const }];
		expect(wentWell({ attempts: [], secured: lasting, titleOf, now: NOW })).toBe(
			"Rounding big numbers is now Lasting.",
		);
	});

	it("falls back to a clean solo flight", () => {
		const attempts = [other(false, at(1), "guided"), other(true, at(2)), other(true, at(3)), other(true, at(4))];
		expect(wentWell({ attempts, secured: [], titleOf, now: NOW })).toBe("All 3 solo-flight answers were right.");
	});

	it("stays silent when the data has nothing to say", () => {
		const attempts = [other(true, at(1)), other(false, at(2)), other(true, at(3))];
		expect(wentWell({ attempts, secured: [], titleOf, now: NOW })).toBeNull();
		expect(wentWell({ attempts: [], secured: [], titleOf, now: NOW })).toBeNull();
	});
});
