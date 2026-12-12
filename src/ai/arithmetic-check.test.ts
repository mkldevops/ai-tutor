import { describe, expect, it } from "vitest";
import { findArithmeticErrors, parseOperation } from "./arithmetic-check";

describe("findArithmeticErrors", () => {
	it("accepts correct calculations", () => {
		const text = "352 + 200 = 552. 382 − 30 = 352. 3 × 4 = 12. 98 ÷ 4 = 24.5. 1,200 - 200 = 1,000. 2 + 3 × 4 = 14.";
		expect(findArithmeticErrors(text)).toEqual([]);
	});

	it("reports a wrong calculation with the correct result", () => {
		expect(findArithmeticErrors("So 735 − 20 = 725, see?")).toEqual([
			{ claim: "735 − 20 = 725", correct: "735 − 20 = 715" },
		]);
	});

	it("checks the whole chain, not just its tail", () => {
		expect(findArithmeticErrors("3 + 4 + 5 = 12")).toEqual([]);
		expect(findArithmeticErrors("3 + 4 + 5 = 9")).toHaveLength(1);
	});

	it("ignores fractions, remainders, missing-number boxes and words", () => {
		const text = "6/9 = 2/3. 98 ÷ 4 = 24 r 2. 111 + ☐ = 121. A three-digit number = 3 digits. 98 ÷ 4 = 98/4.";
		expect(findArithmeticErrors(text)).toEqual([]);
	});
});

describe("parseOperation", () => {
	it("reads multiplication and division questions", () => {
		expect(parseOperation("72 × 1,000 = ?")).toMatchObject({ op: "×", left: 72, right: 1000, result: 72000 });
		expect(parseOperation("4,500 ÷ 100 = ?")).toMatchObject({ op: "÷", left: 4500, right: 100, result: 45 });
		expect(parseOperation("7.2 × ☐ = 7,200")).toMatchObject({ op: "×", left: 7.2, right: null, result: 7200 });
	});

	it("ignores other prompts", () => {
		expect(parseOperation("Round 61,367 to the nearest 100")).toBeNull();
		expect(parseOperation("352 + 200 = ?")).toBeNull();
	});
});
