import { describe, expect, it } from "vitest";
import type { Item } from "#/domain/types";
import { gradeResponse } from "#/learning-engine/grading";
import { currentItem, startLesson } from "#/learning-engine/lesson";
import { buildPrintableItems } from "#/worksheets/printable";
import { fitsGrid, parseSlideNumber, slideCells, slideQuestion, slideValue } from "./digit-slide";
import { createRng, generateItem, supportedTypes } from "./generators";

const cells = (text: string, shift: number) =>
	slideCells(parseSlideNumber(text) as NonNullable<ReturnType<typeof parseSlideNumber>>, shift)
		.map((c) => (c.kind === "empty" ? "_" : c.kind === "placeholder" ? `(${c.digit})` : c.digit))
		.join(" ");

function slideItems(objectiveCode: string, count = 400): Item[] {
	return Array.from({ length: count }, (_, i) =>
		generateItem(objectiveCode, {
			rng: createRng(i + 1),
			difficulty: ((i % 3) + 1) as 1 | 2 | 3,
			type: "digit_slide",
			id: `slide-${i}`,
		}),
	);
}

describe("digit slide model", () => {
	it("keeps the significant digits and the place of the last one", () => {
		expect(parseSlideNumber("82.3")).toEqual({ digits: "823", low: -1 });
		expect(parseSlideNumber("8,500")).toEqual({ digits: "85", low: 2 });
		expect(parseSlideNumber("0.07")).toEqual({ digits: "7", low: -2 });
		expect(parseSlideNumber("40.5")).toEqual({ digits: "405", low: -1 });
		expect(parseSlideNumber("0")).toBeNull();
		expect(parseSlideNumber("1e3")).toBeNull();
	});

	it("shows placeholder zeros between the digits and the decimal point", () => {
		expect(cells("82.3", 0)).toBe("_ _ 8 2 3 _");
		expect(cells("82.3", 1)).toBe("_ 8 2 3 _ _");
		expect(cells("82.3", 2)).toBe("8 2 3 (0) _ _");
		expect(cells("82.3", -1)).toBe("_ _ _ 8 2 3");
		expect(cells("72", -2)).toBe("_ _ _ (0) 7 2");
		expect(cells("85", 2)).toBe("8 5 (0) (0) _ _");
	});

	it("writes the live number from the tiles, not from floating point", () => {
		const n = parseSlideNumber("82.3") as NonNullable<ReturnType<typeof parseSlideNumber>>;
		expect([2, 1, 0, -1].map((s) => slideValue(n, s))).toEqual(["8,230", "823", "82.3", "8.23"]);
		expect(slideValue({ digits: "7", low: 0 }, -2)).toBe("0.07");
		expect(slideValue({ digits: "29", low: -1 }, -1)).toBe("0.29");
	});

	it("stops the digits at the edge of the grid", () => {
		const n = parseSlideNumber("82.3") as NonNullable<ReturnType<typeof parseSlideNumber>>;
		expect(fitsGrid(n, 2)).toBe(true);
		expect(fitsGrid(n, 3)).toBe(false);
		expect(fitsGrid(n, -1)).toBe(true);
		expect(fitsGrid(n, -2)).toBe(false);
	});

	it("reads the operation from the prompt", () => {
		expect(slideQuestion("82.3 × 10 = ?")).toEqual({ start: { digits: "823", low: -1 }, multiply: true, places: 1 });
		expect(slideQuestion("4,560 ÷ 1,000 = ?")).toMatchObject({ multiply: false, places: 3 });
		expect(slideQuestion("82.3 × ☐ = 823")).toBeNull();
		expect(slideQuestion("12,345 × 10 = ?")).toBeNull();
	});
});

describe("digit slide generator", () => {
	it.each([
		"MA-Y5-MD-POWERS10",
		"MA-Y4-FR-DIV10-100",
	])("%s: every item fits the grid and is solved by sliding", (code) => {
		expect(supportedTypes(code)).toContain("digit_slide");
		for (const item of slideItems(code)) {
			expect(item.type).toBe("digit_slide");
			expect(item.choices).toBeUndefined();
			const q = slideQuestion(item.prompt);
			expect(q, item.prompt).not.toBeNull();
			if (!q) continue;
			const shift = q.multiply ? q.places : -q.places;
			expect(fitsGrid(q.start, shift), item.prompt).toBe(true);
			const slid = slideValue(q.start, shift);
			expect(slid, item.prompt).toBe(item.answer);
			expect(gradeResponse(item, slid).correct).toBe(true);
			expect(gradeResponse(item, slideValue(q.start, 0)).correct).toBe(false);
			expect(item.workedSolution.startsWith(`${slideValue(q.start, 0)} ${q.multiply ? "×" : "÷"} `)).toBe(true);
		}
	});

	it("covers × and ÷ by 10, 100 and 1,000 across difficulties", () => {
		const seen = new Set(slideItems("MA-Y5-MD-POWERS10").map((i) => i.prompt.match(/[×÷] [\d,]+/)?.[0]));
		expect([...seen].sort()).toEqual(["× 1,000", "× 10", "× 100", "÷ 1,000", "÷ 10", "÷ 100"]);
		const easy = slideItems("MA-Y5-MD-POWERS10").filter((i) => i.difficulty === 1);
		expect(easy.every((i) => !/\./.test(i.prompt.split(" ")[0] as string))).toBe(true);
	});

	it("keeps digit slides off printable worksheets", () => {
		for (const objectiveCode of ["MA-Y5-MD-POWERS10", "MA-Y4-FR-DIV10-100"]) {
			const items = buildPrintableItems({ objectiveCode, difficulty: 2, count: 12, seed: "paper" });
			expect(items.some((i) => i.type === "digit_slide")).toBe(false);
		}
	});

	it("the e2e seed opens extra practice on 82.3 × 10 as a digit slide", () => {
		const state = startLesson({
			kind: "extra",
			objectiveCode: "MA-Y5-MD-POWERS10",
			prerequisiteCodes: [],
			seed: "e2e-slide-9498",
		});
		expect(currentItem(state)).toMatchObject({ type: "digit_slide", prompt: "82.3 × 10 = ?", answer: "823" });
	});
});
