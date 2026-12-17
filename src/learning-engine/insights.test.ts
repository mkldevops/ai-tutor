import { describe, expect, it } from "vitest";
import {
	buildInsights,
	type InsightAttempt,
	type InsightInput,
	type InsightSession,
	median,
	UNKNOWN_TEMPLATE,
} from "./insights";

const NOW = new Date("2026-12-17T12:00:00.000Z");

let seq = 0;
function attempts(
	templateKey: string | null,
	n: number,
	opts: { correct?: number; wrong?: (i: number) => string; ms?: (i: number) => number | null; objective?: string } = {},
): InsightAttempt[] {
	const objectiveCode = opts.objective ?? templateKey?.split(":")[0] ?? "OBJ-X";
	const correct = opts.correct ?? n;
	return Array.from({ length: n }, (_, i) => {
		seq += 1;
		const ok = i < correct;
		return {
			studentId: "learner-1",
			sessionId: `s-${objectiveCode}`,
			objectiveCode,
			mode: "guided",
			itemType: "numeric",
			templateKey,
			prompt: `Q${seq}`,
			expected: `a${seq}`,
			response: ok ? `a${seq}` : (opts.wrong?.(i) ?? `w${seq}`),
			correct: ok,
			hintsUsed: ok ? 0 : 1,
			responseMs: opts.ms ? opts.ms(i) : 4000,
			createdAt: new Date(Date.UTC(2026, 11, 10, 0, 0, seq)).toISOString(),
		};
	});
}

function lessons(objectiveCode: string, phases: string[]): InsightSession[] {
	return phases.map((phase, i) => ({
		id: `${objectiveCode}-lesson-${i}`,
		objectiveCode,
		kind: "lesson",
		phase,
		completedAt: phase === "complete" ? "2026-12-10T10:00:00.000Z" : null,
	}));
}

const input = (over: Partial<InsightInput>): InsightInput => ({
	attempts: [],
	sessions: [],
	attemptSessions: [],
	events: [],
	pendingReviews: [],
	now: NOW,
	...over,
});

const rulesOf = (report: ReturnType<typeof buildInsights>) =>
	report.candidates.flatMap((c) => c.rules.map((r) => r.rule));

describe("buildInsights ranking", () => {
	it("ranks the fixture candidates in a known order with the rule that fired", () => {
		const report = buildInsights(
			input({
				attempts: [
					...attempts("OBJ-A:numeric", 20, { correct: 6, wrong: (i) => (i < 13 ? "7" : `x${i}`) }),
					...attempts("OBJ-A:multiple_choice", 20, { correct: 11 }),
					...attempts("OBJ-B:numeric.slow", 10, { ms: () => 30_000 }),
					...attempts("OBJ-B:numeric", 30, { ms: () => 5_000 }),
					...attempts(null, 30, { correct: 0, objective: "OBJ-A", wrong: () => "0" }),
				],
				sessions: lessons("OBJ-C", [
					...Array(5).fill("instruction"),
					...Array(3).fill("guided"),
					...Array(2).fill("complete"),
				]),
			}),
		);

		expect(
			report.candidates.map((c) => ({
				target: c.target.kind === "template" ? c.target.templateKey : c.target.objectiveCode,
				rules: c.rules.map((r) => r.rule),
				severity: Number(c.severity.toFixed(3)),
			})),
		).toEqual([
			{ target: "OBJ-B:numeric.slow", rules: ["slow"], severity: 2 },
			{ target: "OBJ-A:numeric", rules: ["low_accuracy", "repeated_wrong"], severity: 1 },
			{ target: "OBJ-C", rules: ["drop_off"], severity: 0.667 },
			{ target: "OBJ-A:multiple_choice", rules: ["low_accuracy"], severity: 0.083 },
		]);
		const dropOff = report.candidates[2]?.rules[0];
		expect(dropOff).toMatchObject({ rule: "drop_off", from: "instruction", to: "guided", rate: 0.5, entered: 10 });
	});

	it("never ranks the unknown template bucket but still reports it", () => {
		const report = buildInsights(input({ attempts: attempts(null, 30, { correct: 0, objective: "OBJ-A" }) }));
		expect(report.candidates).toEqual([]);
		expect(report.templates.map((t) => t.templateKey)).toEqual([UNKNOWN_TEMPLATE]);
	});

	it("breaks severity ties by volume, then by key", () => {
		const report = buildInsights(
			input({
				attempts: [
					...attempts("OBJ-B:x", 20, { correct: 6 }),
					...attempts("OBJ-A:x", 20, { correct: 6 }),
					...attempts("OBJ-C:x", 40, { correct: 12 }),
				],
			}),
		);
		expect(report.candidates.map((c) => (c.target.kind === "template" ? c.target.templateKey : ""))).toEqual([
			"OBJ-C:x",
			"OBJ-A:x",
			"OBJ-B:x",
		]);
	});
});

describe("buildInsights rule boundaries", () => {
	it("low accuracy needs at least 20 attempts and strictly under 60%", () => {
		expect(rulesOf(buildInsights(input({ attempts: attempts("A:t", 19, { correct: 0 }) })))).toEqual([]);
		expect(rulesOf(buildInsights(input({ attempts: attempts("A:t", 20, { correct: 12 }) })))).toEqual([]);
		expect(rulesOf(buildInsights(input({ attempts: attempts("A:t", 20, { correct: 11 }) })))).toEqual(["low_accuracy"]);
	});

	it("slow needs 10 timed attempts and strictly more than twice the objective median", () => {
		const base = attempts("A:base", 30, { ms: () => 5_000 });
		const at = (n: number, ms: number) =>
			rulesOf(buildInsights(input({ attempts: [...base, ...attempts("A:slow", n, { ms: () => ms })] })));
		expect(at(10, 10_000)).toEqual([]);
		expect(at(9, 60_000)).toEqual([]);
		expect(at(10, 10_001)).toEqual(["slow"]);
	});

	it("drop-off needs 10 sessions entering a stage and strictly more than 30% leaving", () => {
		const run = (phases: string[]) => rulesOf(buildInsights(input({ sessions: lessons("A", phases) })));
		expect(run([...Array(3).fill("diagnostic"), ...Array(7).fill("complete")])).toEqual([]);
		expect(run([...Array(9).fill("diagnostic")])).toEqual([]);
		expect(run([...Array(4).fill("diagnostic"), ...Array(6).fill("complete")])).toEqual(["drop_off"]);
	});

	it("repeated wrong answer needs 8 errors and fires at exactly 25%", () => {
		const wrong = (top: number) => (i: number) => (i < top ? "7" : `other-${i}`);
		expect(rulesOf(buildInsights(input({ attempts: attempts("A:t", 8, { correct: 0, wrong: wrong(2) }) })))).toEqual([
			"repeated_wrong",
		]);
		expect(rulesOf(buildInsights(input({ attempts: attempts("A:t", 8, { correct: 0, wrong: wrong(1) }) })))).toEqual(
			[],
		);
		expect(rulesOf(buildInsights(input({ attempts: attempts("A:t", 7, { correct: 0, wrong: () => "7" }) })))).toEqual(
			[],
		);
	});
});

describe("buildInsights aggregates", () => {
	it("reports accuracy, mean hints, timed median and the top 5 normalised wrong answers", () => {
		const wrong = ["7 ", "7", "8", "+8", "9", "10", "11", "1,2"];
		const report = buildInsights(
			input({
				attempts: attempts("A:t", 10, {
					correct: 2,
					wrong: (i) => wrong[i - 2] as string,
					ms: (i) => (i < 4 ? null : i * 1000),
				}),
			}),
		);
		const [t] = report.templates;
		expect(t).toMatchObject({ attempts: 10, correct: 2, accuracy: 0.2, meanHints: 0.8, timed: 6, errors: 8 });
		expect(t?.medianResponseMs).toBe(6500);
		expect(t?.topWrongAnswers).toEqual([
			{ answer: "7", count: 2 },
			{ answer: "8", count: 2 },
			{ answer: "10", count: 1 },
			{ answer: "11", count: 1 },
			{ answer: "12", count: 1 },
		]);
	});

	it("reports untimed attempts as no median, not zero", () => {
		const [t] = buildInsights(input({ attempts: attempts("A:t", 3, { ms: () => null }) })).templates;
		expect(t?.medianResponseMs).toBeNull();
		expect(t?.timed).toBe(0);
	});

	it("builds the lesson funnel from lesson sessions only and counts exits by phase", () => {
		const report = buildInsights(
			input({
				sessions: [
					...lessons("A", ["diagnostic", "instruction", "guided", "independent", "complete"]),
					{ id: "r", objectiveCode: "A", kind: "review", phase: "review", completedAt: null },
					{ id: "e", objectiveCode: "A", kind: "extra", phase: "guided", completedAt: null },
				],
				events: [
					{ name: "lesson_exit", sessionId: null, objectiveCode: "A", templateKey: null, phase: "guided" },
					{ name: "lesson_exit", sessionId: null, objectiveCode: "A", templateKey: null, phase: "guided" },
					{ name: "lesson_exit", sessionId: null, objectiveCode: "A", templateKey: null, phase: "instruction" },
					{ name: "chat_opened", sessionId: null, objectiveCode: "A", templateKey: "A:t", phase: "guided" },
				],
			}),
		);
		const [o] = report.objectives;
		expect(o?.funnel).toEqual([
			{ stage: "started", sessions: 5 },
			{ stage: "instruction", sessions: 4 },
			{ stage: "guided", sessions: 3 },
			{ stage: "independent", sessions: 2 },
			{ stage: "completed", sessions: 1 },
		]);
		expect(o?.exits).toEqual([
			{ phase: "guided", count: 2 },
			{ phase: "instruction", count: 1 },
		]);
		expect(o?.chatOpens).toBe(1);
	});

	it("counts chat opens per template", () => {
		const report = buildInsights(
			input({
				attempts: attempts("A:t", 2),
				events: [
					{ name: "chat_opened", sessionId: null, objectiveCode: "A", templateKey: "A:t", phase: "guided" },
					{ name: "chat_opened", sessionId: null, objectiveCode: "A", templateKey: "A:t", phase: "independent" },
				],
			}),
		);
		expect(report.templates[0]?.chatOpens).toBe(2);
	});

	it("counts learners stuck after two failed independent checks on completed sessions", () => {
		const independent = (studentId: string, sessionId: string, correct: number): InsightAttempt[] =>
			attempts("A:t", 5, { correct }).map((a, i) => ({
				...a,
				studentId,
				sessionId,
				mode: "independent",
				itemType: i % 2 === 0 ? "numeric" : "multiple_choice",
			}));
		const done = (id: string): InsightSession => ({
			id,
			objectiveCode: "A",
			kind: "lesson",
			phase: "complete",
			completedAt: "2026-12-10T10:00:00.000Z",
		});
		const report = buildInsights(
			input({
				attempts: [
					...independent("stuck", "s1", 1),
					...independent("stuck", "s2", 1),
					...independent("recovered", "s3", 1),
					...independent("recovered", "s4", 1),
					...independent("recovered", "s5", 5),
					...independent("open", "s6", 1),
					...independent("open", "s7", 1),
				],
				sessions: [done("s1"), done("s3"), done("s4"), done("s5"), done("s6")],
				attemptSessions: [done("s2")],
			}),
		);
		expect(report.objectives[0]?.stuckLearners).toBe(1);
	});

	it("counts pending and due reviews as of now", () => {
		const report = buildInsights(
			input({
				pendingReviews: [
					{ objectiveCode: "A", dueAt: "2026-12-01T00:00:00.000Z" },
					{ objectiveCode: "A", dueAt: NOW.toISOString() },
					{ objectiveCode: "A", dueAt: "2026-12-30T00:00:00.000Z" },
				],
			}),
		);
		expect(report.objectives[0]?.reviewBacklog).toEqual({ pending: 3, due: 2 });
	});

	it("takes the median of an even sample as the mean of the middle pair", () => {
		expect(median([4, 1, 3, 2])).toBe(2.5);
		expect(median([])).toBeNull();
	});
});
