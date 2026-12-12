import { describe, expect, it } from "vitest";
import { hasGenerator } from "#/curriculum/generators";
import { programmeSteps } from "#/curriculum/programme";
import type { CompetencyStatus } from "#/domain/types";
import { focusStreak } from "./focus-streak";
import { evaluateMastery, questionKey } from "./mastery";
import {
	acceptsAnswer,
	evidenceAttempts,
	isSprintOver,
	SPRINT_GRACE_MS,
	SPRINT_MS,
	sprintItem,
	sprintRemainingMs,
	sprintScore,
	sprintSteps,
} from "./sprint";

const steps = programmeSteps(5);
const codes = steps.map((s) => s.objectiveCode);
const statuses = (entries: [string, CompetencyStatus][]) => new Map(entries);
const START = "2026-12-12T09:00:00.000Z";
const run = { startedAt: START };
const at = (ms: number) => new Date(Date.parse(START) + ms);

describe("sprintSteps", () => {
	it("serves only steps already Secure or Lasting", () => {
		const [a, b, c, d] = codes as [string, string, string, string];
		const picked = sprintSteps(
			steps,
			statuses([
				[a, "secure"],
				[b, "mastered"],
				[c, "developing"],
				[d, "needs_review"],
			]),
			hasGenerator,
		);
		expect(picked).toEqual([a, b]);
	});

	it("is empty before any step is secure, and skips steps without a generator", () => {
		expect(sprintSteps(steps, new Map(), hasGenerator)).toEqual([]);
		const [a] = codes as [string];
		expect(sprintSteps(steps, statuses([[a, "secure"]]), () => false)).toEqual([]);
	});
});

describe("sprintItem", () => {
	const ready = codes.slice(0, 4).filter(hasGenerator);

	it("is deterministic for a seed and position, and only uses ready steps", () => {
		for (let i = 0; i < 40; i++) {
			const item = sprintItem("seed-1", i, ready);
			expect(sprintItem("seed-1", i, ready)).toEqual(item);
			expect(ready).toContain(item.objectiveCode);
			expect(item.type).not.toBe("digit_slide");
		}
	});

	it("avoids questions already served in the run", () => {
		const first = sprintItem("seed-2", 3, ready);
		const next = sprintItem("seed-2", 3, ready, new Set([questionKey(first.prompt, first.answer)]));
		expect(questionKey(next.prompt, next.answer)).not.toBe(questionKey(first.prompt, first.answer));
	});

	it("refuses to build a sprint with no ready step", () => {
		expect(() => sprintItem("seed", 0, [])).toThrow();
	});
});

describe("sprint clock", () => {
	it("counts down 60 seconds from the server start", () => {
		expect(sprintRemainingMs(run, at(0))).toBe(SPRINT_MS);
		expect(sprintRemainingMs(run, at(45_000))).toBe(15_000);
		expect(sprintRemainingMs(run, at(SPRINT_MS + 5_000))).toBe(0);
		expect(isSprintOver(run, at(SPRINT_MS - 1))).toBe(false);
		expect(isSprintOver(run, at(SPRINT_MS))).toBe(true);
	});

	it("accepts answers up to the grace after 60 seconds, never later", () => {
		expect(acceptsAnswer(run, at(SPRINT_MS))).toBe(true);
		expect(acceptsAnswer(run, at(SPRINT_MS + SPRINT_GRACE_MS))).toBe(true);
		expect(acceptsAnswer(run, at(SPRINT_MS + SPRINT_GRACE_MS + 1))).toBe(false);
	});
});

describe("sprint scoring", () => {
	it("scores the number right out of the number answered", () => {
		expect(sprintScore([])).toEqual({ right: 0, answered: 0 });
		expect(sprintScore([{ correct: true }, { correct: false }, { correct: true }])).toEqual({ right: 2, answered: 3 });
	});
});

describe("evidenceAttempts", () => {
	const attempt = (mode: "independent" | "sprint", correct = true) => ({
		sessionId: mode === "sprint" ? "run" : "lesson",
		mode,
		itemType: "numeric" as const,
		correct,
		hintsUsed: 0,
		createdAt: START,
		prompt: `${mode}-${Math.random()}`,
		expected: "1",
	});

	it("keeps sprint answers out of mastery and the focus streak", () => {
		const sprint = Array.from({ length: 12 }, () => attempt("sprint"));
		expect(evidenceAttempts(sprint)).toEqual([]);
		expect(evaluateMastery(evidenceAttempts(sprint)).status).toBe("not_started");
		expect(focusStreak(evidenceAttempts(sprint)).best).toBe(0);
		const mixed = [attempt("independent"), ...sprint];
		expect(evidenceAttempts(mixed).map((a) => a.mode)).toEqual(["independent"]);
	});
});
