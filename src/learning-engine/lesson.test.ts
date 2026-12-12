import { describe, expect, it } from "vitest";
import { getPrerequisiteCodes, OBJECTIVES } from "#/curriculum/england-nc";
import { createRng, generateItem, hasGenerator, supportedTypes } from "#/curriculum/generators";
import { gradeResponse, normaliseNumeric } from "./grading";
import {
	continueToPractice,
	currentItem,
	LESSON_SIZES,
	LessonError,
	type LessonState,
	requestHint,
	startLesson,
	submitAnswer,
	viewLesson,
} from "./lesson";
import { evaluateMastery, questionKey } from "./mastery";

function answerAll(state: LessonState, correct: (s: LessonState) => boolean) {
	let s = state;
	while (s.phase !== "complete") {
		if (s.phase === "instruction") {
			s = continueToPractice(s);
			continue;
		}
		const item = currentItem(s);
		if (!item) throw new Error("no item");
		s = submitAnswer(s, correct(s) ? item.answer : "-1").state;
	}
	return s;
}

describe("generators", () => {
	for (const o of OBJECTIVES) {
		it(`${o.code}: every item type grades its own answer as correct`, () => {
			expect(hasGenerator(o.code)).toBe(true);
			for (let seed = 0; seed < 200; seed++) {
				for (const type of supportedTypes(o.code)) {
					for (const difficulty of [1, 2, 3] as const) {
						const item = generateItem(o.code, { rng: createRng(seed), difficulty, type, id: "x" });
						expect(gradeResponse(item, item.answer).correct, item.prompt).toBe(true);
						if (item.choices) expect(item.choices).toContain(item.answer);
						if (o.code === "MA-Y3-AS-MENTAL" && type === "numeric") {
							const n = Number(item.answer);
							expect(n).toBeGreaterThanOrEqual(0);
							expect(n).toBeLessThanOrEqual(999);
						}
					}
				}
			}
		});
	}

	it("is deterministic for a given seed", () => {
		const a = generateItem("MA-Y5-MD-POWERS10", { rng: createRng(42), difficulty: 2, id: "a" });
		const b = generateItem("MA-Y5-MD-POWERS10", { rng: createRng(42), difficulty: 2, id: "a" });
		expect(a).toEqual(b);
	});

	const sample = (code: string, type: "numeric" | "multiple_choice" | "missing_number" | "word_problem") =>
		Array.from({ length: 100 }, (_, seed) =>
			([1, 2, 3] as const).map((difficulty) => generateItem(code, { rng: createRng(seed), difficulty, type, id: "x" })),
		).flat();

	it("MA-Y3-PV-MORE-LESS: answers are 10 or 100 away and stay three-digit", () => {
		for (const item of sample("MA-Y3-PV-MORE-LESS", "numeric")) {
			const [, step, word, a] = item.prompt.match(/^What is (\d+) (more|less) than (\d+)\?$/) ?? [];
			expect(Number(item.answer)).toBe(Number(a) + (word === "more" ? 1 : -1) * Number(step));
			expect(Number(item.answer)).toBeGreaterThanOrEqual(0);
			expect(Number(item.answer)).toBeLessThanOrEqual(999);
		}
	});

	it("MA-Y3-MD-TABLES-348: only uses the 3, 4 and 8 tables", () => {
		for (const item of sample("MA-Y3-MD-TABLES-348", "missing_number")) {
			const [, t, p] = item.prompt.match(/^(\d+) × ☐ = (\d+)$/) ?? [];
			expect([3, 4, 8]).toContain(Number(t));
			expect(Number(t) * Number(item.answer)).toBe(Number(p));
		}
	});

	it("MA-Y5-PV-ROUND: rounds to the requested place", () => {
		for (const item of sample("MA-Y5-PV-ROUND", "numeric")) {
			const [, n, to] = item.prompt.match(/^Round ([\d,]+) to the nearest ([\d,]+)\.$/) ?? [];
			const num = normaliseNumeric(n ?? "") ?? Number.NaN;
			const place = normaliseNumeric(to ?? "") ?? Number.NaN;
			const answer = normaliseNumeric(item.answer) ?? Number.NaN;
			expect(answer % place).toBe(0);
			expect(Math.abs(answer - num)).toBeLessThanOrEqual(place / 2);
			expect(answer).toBeLessThanOrEqual(1_000_000);
		}
	});

	it("MA-Y5-MD-FACTORS: only one choice divides the number", () => {
		for (const item of sample("MA-Y5-MD-FACTORS", "multiple_choice")) {
			const n = Number(item.prompt.match(/factor of (\d+)/)?.[1]);
			const dividing = (item.choices ?? []).filter((c) => n % Number(c) === 0);
			expect(dividing).toEqual([item.answer]);
		}
	});
});

describe("grading", () => {
	it("normalises spaces, commas and plus signs", () => {
		expect(normaliseNumeric(" 1,000 ")).toBe(1000);
		expect(normaliseNumeric("+0.50")).toBe(0.5);
		expect(normaliseNumeric(".5")).toBe(0.5);
		expect(normaliseNumeric("abc")).toBeNull();
		expect(normaliseNumeric("1e3")).toBeNull();
	});
});

describe("lesson flow", () => {
	const base = {
		kind: "lesson" as const,
		objectiveCode: "MA-Y3-AS-MENTAL",
		prerequisiteCodes: ["MA-Y2-AS-MENTAL"],
		seed: "t",
	};

	it("runs diagnostic → instruction → guided → independent → complete", () => {
		let s = startLesson(base);
		expect(s.phase).toBe("diagnostic");
		expect(s.items).toHaveLength(LESSON_SIZES.diagnosticPrereq + LESSON_SIZES.diagnosticTarget);
		const phases = new Set<string>();
		while (s.phase !== "complete") {
			phases.add(s.phase);
			if (s.phase === "instruction") {
				expect(viewLesson(s).explanation?.length).toBeGreaterThan(0);
				s = continueToPractice(s);
				continue;
			}
			const item = currentItem(s);
			if (!item) throw new Error("no item");
			s = submitAnswer(s, item.answer).state;
		}
		expect([...phases]).toEqual(["diagnostic", "instruction", "guided", "independent"]);
		const modes = s.log.map((l) => l.mode);
		expect(modes.filter((m) => m === "guided")).toHaveLength(LESSON_SIZES.guided);
		expect(modes.filter((m) => m === "independent")).toHaveLength(LESSON_SIZES.independent);
	});

	it("never exposes the answer, hint or solution in the view", () => {
		const view = viewLesson(startLesson(base));
		expect(view.item).not.toHaveProperty("answer");
		expect(view.item).not.toHaveProperty("hint");
		expect(view.item).not.toHaveProperty("workedSolution");
	});

	it("refuses hints outside guided practice", () => {
		expect(() => requestHint(startLesson(base))).toThrow(LessonError);
	});

	it("flags weak prerequisites and includes a refresher in the explanation", () => {
		let s = startLesson(base);
		while (s.phase === "diagnostic") {
			const item = currentItem(s);
			if (!item) throw new Error("no item");
			s = submitAnswer(s, item.objectiveCode === "MA-Y2-AS-MENTAL" ? "-1" : item.answer).state;
		}
		expect(s.weakPrerequisites).toEqual(["MA-Y2-AS-MENTAL"]);
		expect(viewLesson(s).explanation?.[0]).toMatch(/reminder/);
	});

	it("gives worked solution on wrong guided answers and inserts prerequisite after two misses", () => {
		let s = startLesson(base);
		while (s.phase === "diagnostic") s = submitAnswer(s, currentItem(s)?.answer ?? "").state;
		s = continueToPractice(s);
		const r1 = submitAnswer(s, "-1");
		expect(r1.feedback?.correct).toBe(false);
		expect(r1.feedback?.workedSolution).toBeTruthy();
		expect(r1.feedback?.yourAnswer).toBe("-1");
		expect(r1.feedback?.correctAnswer).toBe(currentItem(s)?.answer);
		expect(r1.feedback?.question).toBe(currentItem(s)?.prompt);
		const r2 = submitAnswer(r1.state, "-1");
		expect(currentItem(r2.state)?.objectiveCode).toBe("MA-Y2-AS-MENTAL");
	});

	it("records hints used in guided evidence", () => {
		let s = startLesson(base);
		while (s.phase === "diagnostic") s = submitAnswer(s, currentItem(s)?.answer ?? "").state;
		s = continueToPractice(s);
		s = requestHint(s).state;
		const { entry } = submitAnswer(s, currentItem(s)?.answer ?? "");
		expect(entry.hintsUsed).toBe(1);
	});

	it("gives no feedback during independent assessment", () => {
		let s = startLesson(base);
		while (s.phase !== "independent") {
			if (s.phase === "instruction") s = continueToPractice(s);
			else s = submitAnswer(s, currentItem(s)?.answer ?? "").state;
		}
		expect(viewLesson(s).canHint).toBe(false);
		expect(submitAnswer(s, "0").feedback).toBeNull();
	});

	it("review sessions contain only review evidence", () => {
		const s = answerAll(startLesson({ ...base, kind: "review" }), () => true);
		expect(s.log.every((l) => l.mode === "review")).toBe(true);
		expect(s.log).toHaveLength(LESSON_SIZES.review);
	});

	it("rejects answers once complete", () => {
		const s = answerAll(startLesson(base), () => true);
		expect(() => submitAnswer(s, "1")).toThrow(LessonError);
	});
});

describe("extra practice", () => {
	const start = (objectiveCode = "MA-Y3-AS-MENTAL") =>
		startLesson({ kind: "extra", objectiveCode, prerequisiteCodes: ["MA-Y2-AS-MENTAL"], seed: "extra" });

	it("is guided practice only: no diagnostic, no instruction, no independent phase", () => {
		const s = start();
		expect(s.phase).toBe("guided");
		const done = answerAll(s, () => true);
		expect(done.phase).toBe("complete");
		expect(done.log).toHaveLength(LESSON_SIZES.guided);
		expect(new Set(done.log.map((l) => l.mode))).toEqual(new Set(["guided"]));
	});

	it("stays on the target objective even after repeated wrong answers", () => {
		const done = answerAll(start(), () => false);
		expect(done.log.every((l) => l.objectiveCode === "MA-Y3-AS-MENTAL")).toBe(true);
	});

	it("offers hints like guided practice", () => {
		expect(requestHint(start()).hint).toBeTruthy();
	});
});

const POOL_LIMITED = new Set(["EN-Y3-SP-NOUN-PREFIXES", "EN-Y3-PU-INVERTED-COMMAS", "EN-Y5-GR-POSSIBILITY"]);

function runMixed(kind: "lesson" | "review", code: string, seed: string, missGuided: boolean) {
	let s = startLesson({ kind, objectiveCode: code, prerequisiteCodes: getPrerequisiteCodes(code), seed });
	let turn = 0;
	while (s.phase !== "complete") {
		if (s.phase === "instruction") {
			s = continueToPractice(s);
			continue;
		}
		const item = currentItem(s);
		if (!item) throw new Error("no item");
		turn += 1;
		s = submitAnswer(s, missGuided && s.phase === "guided" && turn % 2 === 0 ? "zzz" : item.answer).state;
	}
	return s;
}

const repeats = (s: LessonState) => {
	const keys = s.log.map((l) => questionKey(l.prompt, l.expected));
	return keys.length - new Set(keys).size;
};

describe("no repeated questions within a session", () => {
	for (const o of OBJECTIVES) {
		it(`${o.code}: never repeats a question while the pool allows another, and a perfect run is secure`, () => {
			for (let seed = 0; seed < 10; seed++) {
				for (const kind of ["lesson", "review"] as const) {
					const s = runMixed(kind, o.code, `${o.code}-${seed}`, true);
					if (!POOL_LIMITED.has(o.code)) expect(repeats(s), `${kind} seed ${seed}`).toBe(0);
				}
				const perfect = runMixed("lesson", o.code, `${o.code}-${seed}`, false);
				const evidence = perfect.log
					.filter((e) => e.objectiveCode === o.code)
					.map((e) => ({ ...e, sessionId: "s1", createdAt: "2026-12-01T10:00:00.000Z" }));
				expect(evaluateMastery(evidence).status, `seed ${seed}`).toBe("secure");
			}
		});
	}

	it("a wrong guided answer is followed by a different question, not the same prompt", () => {
		for (let seed = 0; seed < 30; seed++) {
			let s = startLesson({
				kind: "extra",
				objectiveCode: "EN-Y5-SP-VERB-PREFIXES",
				prerequisiteCodes: [],
				seed: `${seed}`,
			});
			const first = currentItem(s);
			if (!first) throw new Error("no item");
			s = submitAnswer(s, "zzz").state;
			const next = currentItem(s);
			expect(next && questionKey(next.prompt, next.answer)).not.toBe(questionKey(first.prompt, first.answer));
		}
	});

	it("independent checks do not reuse a question already seen in guided practice", () => {
		for (let seed = 0; seed < 20; seed++) {
			const s = runMixed("lesson", "EN-Y5-SP-VERB-PREFIXES", `v-${seed}`, false);
			const guided = new Set(s.log.filter((l) => l.mode === "guided").map((l) => questionKey(l.prompt, l.expected)));
			for (const l of s.log.filter((e) => e.mode === "independent")) {
				expect(guided.has(questionKey(l.prompt, l.expected))).toBe(false);
			}
		}
	});

	it("still deduplicates a session saved before seenQuestions existed", () => {
		const started = startLesson({
			kind: "extra",
			objectiveCode: "MA-Y5-PV-ROUND",
			prerequisiteCodes: [],
			seed: "legacy",
		});
		const { seenQuestions: _dropped, ...legacy } = started;
		const first = currentItem(legacy as LessonState);
		const s = submitAnswer(legacy as LessonState, "zzz").state;
		const next = currentItem(s);
		expect(first && next && questionKey(next.prompt, next.answer)).not.toBe(
			first && questionKey(first.prompt, first.answer),
		);
		expect(s.seenQuestions).toHaveLength(2);
	});
});

describe("re-teaching after repeated failed checks", () => {
	const base = {
		kind: "lesson" as const,
		objectiveCode: "MA-Y5-MD-POWERS10",
		prerequisiteCodes: ["MA-Y4-FR-DIV10-100"],
		seed: "stuck",
	};

	function throughDiagnostic(s: LessonState) {
		let state = s;
		while (state.phase === "diagnostic") {
			const item = currentItem(state);
			if (!item) throw new Error("no item");
			state = submitAnswer(state, item.answer).state;
		}
		return state;
	}

	it("re-teaches the prerequisite even when the diagnostic was all correct", () => {
		const s = throughDiagnostic(startLesson({ ...base, reteachPrerequisites: ["MA-Y4-FR-DIV10-100"] }));
		expect(s.phase).toBe("instruction");
		expect(s.weakPrerequisites).toEqual(["MA-Y4-FR-DIV10-100"]);
		expect(viewLesson(s).explanationSteps?.some((step) => step.reminder)).toBe(true);
		const guided = continueToPractice(s);
		expect(currentItem(guided)?.objectiveCode).toBe("MA-Y4-FR-DIV10-100");
		expect(guided.difficulty).toBe(s.difficulty);
	});

	it("keeps the normal flow without the re-teach flag", () => {
		const s = throughDiagnostic(startLesson(base));
		expect(s.weakPrerequisites).toEqual([]);
		expect(currentItem(continueToPractice(s))?.objectiveCode).toBe("MA-Y5-MD-POWERS10");
	});

	it("ignores re-teach codes that are not prerequisites of the objective", () => {
		const s = startLesson({ ...base, reteachPrerequisites: ["MA-Y3-AS-MENTAL"] });
		expect(s.reteachPrerequisites).toEqual([]);
	});
});
