import { describe, expect, it } from "vitest";
import type { Item } from "#/domain/types";
import { startLesson, submitAnswer } from "./lesson";
import { attemptMistake, keptRoundingTail, missedRoundingCarry, roundedToWrongPlace } from "./misconception-feedback";

const rounding: Item = {
	id: "round",
	objectiveCode: "MA-Y5-PV-ROUND",
	type: "numeric",
	difficulty: 2,
	prompt: "Round 55,933 to the nearest 100.",
	answer: "55,900",
	hint: "Look at the tens digit.",
	workedSolution: "55,933 rounded to the nearest 100 is 55,900.",
};

function answer(item: Item, response: string, phase: "guided" | "independent" | "diagnostic" | "review" = "guided") {
	const state = startLesson({
		kind: "extra",
		objectiveCode: item.objectiveCode,
		prerequisiteCodes: [],
		seed: "support",
	});
	return submitAnswer({ ...state, phase, items: [item] }, response);
}

function powers(prompt: string, expected: string, equation: string): Item {
	return {
		...rounding,
		id: "powers",
		objectiveCode: "MA-Y5-MD-POWERS10",
		prompt,
		answer: expected,
		workedSolution: equation,
	};
}

describe("guided misconception feedback through answer submission", () => {
	it("explains missing higher place values without claiming to know the child's reasoning", () => {
		const result = answer(rounding, "900");
		expect(result.feedback?.message).toContain("whole number, including the thousands");
		expect(result.feedback?.workedSolution).toContain("33 away from 55,900 and 67 away from 56,000");
		expect(result.feedback?.correctAnswer).toBe("55,900");
		expect(result.entry.correct).toBe(false);
	});

	it("points out retained low-order digits and explains the two neighbours", () => {
		const item = { ...rounding, prompt: "Round 385,915 to the nearest 1,000.", answer: "386,000" };
		const kept = answer(item, "386915").feedback;
		expect(kept?.message).toBe(
			"You rounded the right digit. Now every digit after the thousands digit becomes 0, so 386,915 becomes 386,000.",
		);
		expect(kept?.workedSolution).toContain("915 away from 385,000 and 85 away from 386,000");
		const other = answer(item, "386500").feedback;
		expect(other?.message).toContain("3 zeros");
		expect(other?.keptTail).toBeUndefined();
	});

	it("explains halfway rounding and accepts formatted correct answers as before", () => {
		const item = { ...rounding, prompt: "Round 1,250 to the nearest 100.", answer: "1,300" };
		expect(answer(item, "1200").feedback?.workedSolution).toContain("halfway, so round up");
		expect(answer(item, " 1,300 ").entry.correct).toBe(true);
	});

	it("makes the decimal point significant when an answer loses it", () => {
		const item = powers("23.7 ÷ 100 = ?", "0.237", "23.7 ÷ 100 = 0.237.");
		const { feedback } = answer(item, "237");
		expect(feedback?.message).toContain("237 and 0.237 are different numbers");
		expect(feedback?.workedSolution).toContain("2 places to the right");
	});

	it("distinguishes wrong direction from the wrong number of places", () => {
		const item = powers(
			"75.2 × 100 = ?",
			"7,520",
			"75.2 × 100 = 7,520. The digits move 2 places; the decimal point stays still.",
		);
		expect(answer(item, "0.752").feedback?.message).toContain("makes this positive number bigger");
		expect(answer(item, "752").feedback?.message).toContain("2 places to the left");
		const division = powers("92.5 ÷ 10 = ?", "9.25", "92.5 ÷ 10 = 9.25.");
		expect(answer(division, "0.925").feedback?.message).toContain("one place to the right");
	});

	it("also supports word problems using their verified solution equation", () => {
		const item = powers(
			"One box holds 48.2 kg of rice. How many kg do 1,000 boxes hold?",
			"48,200",
			"48.2 × 1,000 = 48,200. The digits move 3 places; the decimal point stays still.",
		);
		expect(answer(item, "0.482").feedback?.message).toContain("makes this positive number bigger");
	});

	it("does not confuse a missing factor with the final result", () => {
		const item = { ...powers("75.2 × ☐ = 7,520", "100", "75.2 × 100 = 7,520."), type: "missing_number" as const };
		expect(answer(item, "10").feedback?.workedSolution).toBe(item.workedSolution);
	});

	it.each([
		["18,653", "1,000", "19,000", "19,653"],
		["934,582", "100", "934,600", "934,682"],
		["358,205", "10,000", "360,000", "368,205"],
		["38,755", "100", "38,800", "38855"],
		["311,177", "100", "311,200", "311277"],
		["541,516", "1,000", "542,000", "542516"],
		["786,605", "1,000", "787,000", "787605"],
		["290,652", "10,000", "290,000", "290652"],
	])("praises the rounded digit when %s to the nearest %s keeps its tail (%s, answered %s)", (value, unit, expected, given) => {
		const item = { ...rounding, prompt: `Round ${value} to the nearest ${unit}.`, answer: expected };
		const { feedback, entry } = answer(item, given);
		expect(entry.correct).toBe(false);
		expect(feedback?.message).toMatch(
			/^You rounded the right digit\. Now every digit after the .+ digit becomes 0, so /,
		);
		expect(feedback?.message).toContain(`becomes ${expected}.`);
		expect(feedback?.keptTail).toMatchObject({ higherRight: true, expected: Number(expected.replace(/,/g, "")) });
	});

	it("names an unrounded number without praising a digit that did not change", () => {
		const item = { ...rounding, prompt: "Round 18,653 to the nearest 1,000.", answer: "19,000" };
		const { feedback } = answer(item, "18,653");
		expect(feedback?.message).toBe(
			"You kept the number as it was. To round to the nearest 1,000, every digit after the thousands digit becomes 0.",
		);
		expect(feedback?.keptTail).toMatchObject({ higherRight: false, given: 18653 });
	});

	it("detects the kept tail only for rounding attempts with a remainder", () => {
		const base = { objectiveCode: "MA-Y5-PV-ROUND", prompt: "Round 39,953 to the nearest 100.", expected: "40,000" };
		expect(keptRoundingTail({ ...base, response: "40,053" })).toMatchObject({ higherRight: true, unit: 100 });
		expect(keptRoundingTail({ ...base, response: "40,000" })).toBeNull();
		expect(keptRoundingTail({ ...base, response: "39,900" })).toBeNull();
		expect(keptRoundingTail({ ...base, response: "40,050" })).toBeNull();
		expect(keptRoundingTail({ ...base, objectiveCode: "MA-Y5-MD-POWERS10", response: "40,053" })).toBeNull();
		expect(
			keptRoundingTail({ ...base, prompt: "Round 39,900 to the nearest 100.", expected: "39,900", response: "39,900" }),
		).toBeNull();
	});

	it.each([
		["43.3 × 10 = ?", "433", "43.3 × 10 = 433.", "4.33", "makes this positive number bigger"],
		["98.2 × 10 = ?", "982", "98.2 × 10 = 982.", "9.82", "makes this positive number bigger"],
		["89.3 ÷ 1,000 = ?", "0.0893", "89.3 ÷ 1,000 = 0.0893.", "893", "893 and 0.0893 are different numbers"],
	])("names what went wrong for %s answered %s", (prompt, expected, equation, given, message) => {
		expect(answer(powers(prompt, expected, equation), given).feedback?.message).toContain(message);
	});

	it.each(["diagnostic", "independent", "review"] as const)("keeps %s feedback hidden", (phase) => {
		const result = answer(rounding, "900", phase);
		expect(result.feedback).toBeNull();
		expect(result.entry.correct).toBe(false);
	});
});

describe("digit slide feedback", () => {
	const slide = (prompt: string, expected: string, equation: string): Item => ({
		...powers(prompt, expected, equation),
		type: "digit_slide",
	});
	const times10 = slide(
		"82.3 × 10 = ?",
		"823",
		"82.3 × 10 = 823. The digits move 1 place; the decimal point stays still.",
	);
	const div100 = slide(
		"85 ÷ 100 = ?",
		"0.85",
		"85 ÷ 100 = 0.85. The digits move 2 places; the decimal point stays still.",
	);

	it.each([
		[times10, "8.23", "The number got smaller. × 10 makes it bigger: slide the digits left."],
		[times10, "82.3", "Nothing has moved yet. × 10 moves every digit one column left."],
		[times10, "8,230", "Too far: 2 columns left is × 100. × 10 moves every digit one column left."],
		[div100, "8,500", "The number got bigger. ÷ 100 makes it smaller: slide the digits right."],
		[div100, "8.5", "Not far enough: one column right is ÷ 10. ÷ 100 moves every digit 2 columns right."],
		[div100, "0.085", "Too far: 3 columns right is ÷ 1,000. ÷ 100 moves every digit 2 columns right."],
	])("%#: names the slide error for %s", (item, response, message) => {
		const result = answer(item, response);
		expect(result.entry).toMatchObject({ correct: false, itemType: "digit_slide" });
		expect(result.feedback?.message).toBe(message);
		expect(result.feedback?.workedSolution).toContain("the decimal point stays fixed");
		expect(result.feedback?.correctAnswer).toBe(item.answer);
	});

	it("grades the slid number and falls back for a response that is not the same digits", () => {
		expect(answer(times10, "823").feedback?.correct).toBe(true);
		expect(answer(times10, "824").feedback?.message).toBe("Not quite. Let's look at it together.");
	});
});

describe("rounding carry and place feedback", () => {
	const item = (prompt: string, expected: string): Item => ({ ...rounding, prompt, answer: expected });

	it("shows the carry when a 9 rounds up, for the prod answers", () => {
		expect(answer(item("Round 341,986 to the nearest 100.", "342,000"), "341,900").feedback?.message).toBe(
			"The 9 becomes 10, so carry 1 to the next column: 341,986 → 342,000.",
		);
		expect(answer(item("Round 298,854 to the nearest 10,000.", "300,000"), "290,000").feedback?.message).toBe(
			"The 9 becomes 10, so carry 1 to the next column: 298,854 → 300,000.",
		);
		expect(answer(item("Round 997,082 to the nearest 10,000.", "1,000,000"), "997,000").feedback?.message).toBe(
			"The 9 becomes 10, so carry 1 to the next column: 997,082 → 1,000,000.",
		);
	});

	it("explains rounding up without a 9", () => {
		const { feedback } = answer(item("Round 1,250 to the nearest 100.", "1,300"), "1,200");
		expect(feedback?.message).toBe(
			"The digit after the hundreds digit is 5 or more, so the hundreds digit goes up by 1: 1,250 → 1,300.",
		);
		expect(feedback?.workedSolution).toContain("halfway, so round up");
	});

	it("names the place asked and the place used, for the prod answers", () => {
		expect(answer(item("Round 644,976 to the nearest 10,000.", "640,000"), "600,000").feedback?.message).toBe(
			"The question asks for the nearest 10,000, so round at the ten thousands digit. 600,000 is 644,976 rounded to the nearest 100,000, at the hundred thousands digit.",
		);
		expect(answer(item("Round 56,456 to the nearest 10.", "56,460"), "56,500").feedback?.message).toBe(
			"The question asks for the nearest 10, so round at the tens digit. 56,500 is 56,456 rounded to the nearest 100, at the hundreds digit.",
		);
	});

	it("keeps the kept-tail cases ahead of the new patterns", () => {
		const kept = item("Round 39,953 to the nearest 100.", "40,000");
		expect(answer(kept, "40,053").feedback?.keptTail).toMatchObject({ higherRight: true });
		expect(answer(kept, "39,953").feedback?.keptTail).toMatchObject({ higherRight: false });
	});

	it("prefers the missed carry when the cut-off number is also the place above", () => {
		const base = { objectiveCode: "MA-Y5-PV-ROUND", prompt: "Round 12,060 to the nearest 100.", expected: "12,100" };
		expect(missedRoundingCarry({ ...base, response: "12,000" })).toMatchObject({ ripple: false });
		expect(roundedToWrongPlace({ ...base, response: "12,000" })).toMatchObject({ usedUnit: 1000 });
		expect(attemptMistake({ ...base, itemType: "numeric", correct: false, response: "12,000" })).toBe(
			"rounding.no_carry",
		);
	});

	it("ignores answers that round down, or rounding to a smaller place than tens", () => {
		const down = { objectiveCode: "MA-Y5-PV-ROUND", prompt: "Round 55,933 to the nearest 100.", expected: "55,900" };
		expect(missedRoundingCarry({ ...down, response: "55,800" })).toBeNull();
		const tens = { objectiveCode: "MA-Y5-PV-ROUND", prompt: "Round 56,456 to the nearest 10.", expected: "56,460" };
		expect(roundedToWrongPlace({ ...tens, response: "56,456" })).toBeNull();
	});
});
