import { describe, expect, it } from "vitest";
import type { Item, ItemType } from "#/domain/types";
import { gradeResponse, isAmericanSpelling, normaliseText } from "#/learning-engine/grading";
import { continueToPractice, currentItem, startLesson, submitAnswer } from "#/learning-engine/lesson";
import { evaluateMastery } from "#/learning-engine/mastery";
import { getPrerequisiteCodes, LESSON_OBJECTIVES_BY_YEAR } from "./england-nc";
import { ENGLISH_OBJECTIVES, ENGLISH_PREREQUISITES } from "./england-nc-english";
import {
	CERTAIN_WORDS,
	PERFECT_VERBS,
	POSSIBLE_WORDS,
	RELATIVE_SENTENCES,
	Y3_PREFIX_WORDS,
	Y5_PREFIX_WORDS,
} from "./english-bank";
import { usSpellingVariants } from "./english-helpers";
import { createRng, generateItem, supportedTypes } from "./generators";

const sample = (code: string, type: ItemType): Item[] =>
	Array.from({ length: 120 }, (_, seed) =>
		([1, 2, 3] as const).map((difficulty) => generateItem(code, { rng: createRng(seed), difficulty, type, id: "x" })),
	).flat();

describe("English curriculum", () => {
	it("cites the DfE English programme of study for every objective", () => {
		for (const o of ENGLISH_OBJECTIVES) {
			expect(o.subject).toBe("english");
			expect(o.source.publisher).toBe("Department for Education");
			expect(o.source.verification).toBe("verbatim_checked");
			expect(o.source.url).toMatch(/^https:\/\/(www\.gov\.uk|assets\.publishing\.service\.gov\.uk)\//);
			expect(o.explanation.length).toBeGreaterThanOrEqual(2);
		}
	});

	it("offers seven English lessons per year next to Maths", () => {
		for (const year of [3, 5] as const) {
			const english = LESSON_OBJECTIVES_BY_YEAR[year].filter((c) => c.startsWith("EN-"));
			expect(english).toHaveLength(7);
			for (const code of english) expect(code).toContain(`-Y${year}-`);
		}
	});

	it("links prerequisites to objectives that exist and come from an earlier year", () => {
		const byCode = new Map(ENGLISH_OBJECTIVES.map((o) => [o.code, o]));
		for (const e of ENGLISH_PREREQUISITES) {
			const target = byCode.get(e.objectiveCode);
			const prereq = byCode.get(e.prerequisiteCode);
			expect(prereq?.yearGroup).toBeLessThan(target?.yearGroup ?? 0);
		}
		expect(getPrerequisiteCodes("EN-Y3-GR-PRESENT-PERFECT")).toEqual(["EN-Y2-GR-TENSE"]);
	});
});

describe("English generators", () => {
	for (const o of ENGLISH_OBJECTIVES) {
		it(`${o.code}: two item types, unique choices, answer fits the 64 character limit`, () => {
			expect(supportedTypes(o.code)).toEqual(["multiple_choice", "written"]);
			for (const type of supportedTypes(o.code)) {
				for (const item of sample(o.code, type)) {
					expect(item.type).toBe(type);
					expect(item.answer.length).toBeLessThanOrEqual(64);
					expect(item.prompt.length).toBeLessThanOrEqual(500);
					if (type === "multiple_choice") {
						expect(item.choices?.length).toBeGreaterThanOrEqual(3);
						expect(new Set(item.choices).size).toBe(item.choices?.length);
						expect(item.choices).toContain(item.answer);
					} else {
						expect(item.choices).toBeUndefined();
					}
				}
			}
		});
	}

	it("is deterministic for a given seed", () => {
		for (const o of ENGLISH_OBJECTIVES) {
			const a = generateItem(o.code, { rng: createRng(7), difficulty: 2, type: "written", id: "a" });
			const b = generateItem(o.code, { rng: createRng(7), difficulty: 2, type: "written", id: "a" });
			expect(a).toEqual(b);
		}
	});

	it("EN-Y3-SP-PREFIXES: the answer is prefix + root, distractors are not", () => {
		for (const item of sample("EN-Y3-SP-PREFIXES", "multiple_choice")) {
			const w = Y3_PREFIX_WORDS.find((x) => x.word === item.answer);
			expect(w && `${w.prefix}${w.root}`).toBe(item.answer);
			expect(item.choices?.filter((c) => Y3_PREFIX_WORDS.some((x) => x.word === c))).toEqual([item.answer]);
		}
	});

	it("EN-Y5-SP-VERB-PREFIXES: only uses dis–, de–, mis–, over– and re–", () => {
		for (const item of sample("EN-Y5-SP-VERB-PREFIXES", "written")) {
			const w = Y5_PREFIX_WORDS.find((x) => x.word === item.answer);
			expect(["dis", "de", "mis", "over", "re"]).toContain(w?.prefix);
			expect(item.prompt).toContain(`"${w?.root}"`);
		}
	});

	it("EN-Y3-GR-PRESENT-PERFECT: has with one subject, have with many", () => {
		for (const item of sample("EN-Y3-GR-PRESENT-PERFECT", "written")) {
			const [aux, participle] = item.answer.split(" ");
			expect(PERFECT_VERBS.map((v) => v.participle)).toContain(participle);
			const plural = /: (We|They|The children|My friends) /.test(item.prompt);
			expect(aux).toBe(plural ? "have" : "has");
		}
	});

	it("EN-Y3-PU-INVERTED-COMMAS: the end mark sits inside the inverted commas", () => {
		for (const item of sample("EN-Y3-PU-INVERTED-COMMAS", "multiple_choice")) {
			expect(item.answer).toMatch(/^"[^"]+[?!,]" [a-z]+ [A-Z][a-z]+\.$/);
		}
		for (const item of sample("EN-Y3-PU-INVERTED-COMMAS", "written")) {
			expect(item.prompt).not.toContain('"');
		}
	});

	it("EN-Y5-GR-RELATIVE-CLAUSES: the pronoun matches the sentence and the clause starts with it", () => {
		for (const item of sample("EN-Y5-GR-RELATIVE-CLAUSES", "written")) {
			const s = RELATIVE_SENTENCES.find((x) => item.prompt.includes(x.before) && item.prompt.includes(x.after));
			expect(s).toBeDefined();
			if (item.difficulty === 3) expect(item.answer.startsWith(`${s?.pronoun} `)).toBe(true);
			else expect(item.answer).toBe(s?.pronoun);
		}
	});

	it("EN-Y5-GR-POSSIBILITY: exactly one choice belongs to the asked group", () => {
		for (const item of sample("EN-Y5-GR-POSSIBILITY", "multiple_choice")) {
			const group: readonly string[] = item.prompt.includes("certain to happen") ? CERTAIN_WORDS : POSSIBLE_WORDS;
			expect(item.choices?.filter((c) => group.includes(c))).toEqual([item.answer]);
		}
	});
});

describe("written answers", () => {
	const item = (answer: string): Item => ({
		id: "x",
		objectiveCode: "EN-Y3-PU-INVERTED-COMMAS",
		type: "written",
		difficulty: 2,
		prompt: "p",
		answer,
		hint: "",
		workedSolution: "",
	});

	it("ignores case, spacing, curly quotes and a final full stop", () => {
		expect(normaliseText("  “Can we go now?”   asked ELLA.  ")).toBe('"can we go now?" asked ella');
		expect(gradeResponse(item('"Can we go now?" asked Ella.'), "“Can we go now?” asked Ella").correct).toBe(true);
		expect(gradeResponse(item("has finished"), "Has  finished.").correct).toBe(true);
	});

	it("ignores stray typing noise around a written answer", () => {
		expect(gradeResponse(item("playful"), "playful\\").correct).toBe(true);
		expect(gradeResponse(item("playful"), "`playful;").correct).toBe(true);
		expect(gradeResponse(item("playful"), " /playful' ").correct).toBe(true);
		expect(gradeResponse(item("playful"), "\\").correct).toBe(false);
	});

	it("still rejects real misspellings hidden behind typing noise", () => {
		expect(gradeResponse(item("playful"), "playfull\\").correct).toBe(false);
		expect(gradeResponse(item("playful"), "play-ful").correct).toBe(false);
		expect(gradeResponse(item("Who's"), "Whos'").correct).toBe(false);
		expect(gradeResponse(item("Who's"), "Who's\\").correct).toBe(true);
	});

	it("keeps punctuation that is part of the expected answer", () => {
		expect(gradeResponse(item('"I am hungry," said Tom.'), "I am hungry, said Tom").correct).toBe(false);
	});

	it("keeps British –ise spelling required but recognises the American form", () => {
		expect(gradeResponse(item("realise"), "realize").correct).toBe(false);
		expect(isAmericanSpelling(item("realise"), "Realize.")).toBe(true);
		expect(isAmericanSpelling(item("realise"), "realise")).toBe(false);
		expect(isAmericanSpelling(item("realise"), "relize")).toBe(false);
	});

	it("accepts the US spelling only where the strand is not about spelling", () => {
		const speech = { ...item('"Can we go now?" asked Mum.'), accept: ['"Can we go now?" asked Mom.'] };
		expect(gradeResponse(speech, '"Can we go now?" asked Mom').correct).toBe(true);
		expect(usSpellingVariants("our neighbour, Mr Lee")).toEqual({ accept: ["our neighbor, Mr Lee"] });
		expect(usSpellingVariants("Mum said")).toEqual({ accept: ["Mom said"] });
		expect(usSpellingVariants("realise")).toEqual({});
	});

	it("still marks wrong spelling and missing punctuation as wrong", () => {
		expect(gradeResponse(item("impossible"), "inpossible").correct).toBe(false);
		expect(gradeResponse(item('"I am hungry," said Tom.'), '"I am hungry" said Tom.').correct).toBe(false);
		expect(gradeResponse(item("who"), "   ")).toEqual({ correct: false, parsed: false });
	});
});

describe("English lesson", () => {
	for (const code of [...LESSON_OBJECTIVES_BY_YEAR[3], ...LESSON_OBJECTIVES_BY_YEAR[5]].filter((c) =>
		c.startsWith("EN-"),
	)) {
		it(`${code}: a correct independent set reaches secure under the shared mastery policy`, () => {
			let s = startLesson({
				kind: "lesson",
				objectiveCode: code,
				prerequisiteCodes: getPrerequisiteCodes(code),
				seed: code,
			});
			while (s.phase !== "complete") {
				if (s.phase === "instruction") {
					s = continueToPractice(s);
					continue;
				}
				const current = currentItem(s);
				if (!current) throw new Error("no item");
				s = submitAnswer(s, current.answer).state;
			}
			const attempts = s.log
				.filter((e) => e.objectiveCode === code)
				.map((e) => ({ ...e, sessionId: "s1", createdAt: "2026-11-18T10:00:00.000Z" }));
			expect(evaluateMastery(attempts).status).toBe("secure");
		});
	}
});

describe("thin delayed review on EN-Y5-SP-VERB-PREFIXES", () => {
	const find = (type: ItemType, answer: string): Item => {
		for (let seed = 0; seed < 5000; seed++) {
			const item = generateItem("EN-Y5-SP-VERB-PREFIXES", { rng: createRng(seed), difficulty: 2, type, id: "x" });
			if (item.answer === answer) return item;
		}
		throw new Error(`no ${type} item for ${answer}`);
	};

	it("does not master on a review where the same word comes back through two question templates", () => {
		const decodeMc = find("multiple_choice", "decode");
		const decodeWritten = find("written", "decode");
		const other = find("written", "defrost");
		const at = (day: string) => `2026-12-${day}T10:00:00.000Z`;
		const independent = ["decode", "dislike", "defrost", "disallow", "dethrone", "disconnect"].map((word, i) => ({
			sessionId: "s1",
			mode: "independent" as const,
			itemType: (i % 2 ? "written" : "multiple_choice") as ItemType,
			correct: true,
			hintsUsed: 0,
			createdAt: at("01"),
			prompt: `Which word means ${word}?`,
			expected: word,
		}));
		const review = [decodeMc, decodeWritten, decodeMc, other].map((item) => ({
			sessionId: "s2",
			mode: "review" as const,
			itemType: item.type,
			correct: true,
			hintsUsed: 0,
			createdAt: at("10"),
			prompt: item.prompt,
			expected: item.answer,
		}));
		const d = evaluateMastery([...independent, ...review]);
		expect(d.status).toBe("secure");
		expect(d.reviews.at(-1)?.result).toBe("too_thin");
	});
});
