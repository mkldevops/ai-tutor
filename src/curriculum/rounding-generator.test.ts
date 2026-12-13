import { describe, expect, it } from "vitest";
import { createRng, generateItem, hashSeed, ROUND_CARRY_RATE } from "./generators";

const SEEDS = 2000;

function roundingItems(difficulty: 1 | 2 | 3) {
	return Array.from({ length: SEEDS }, (_, seed) => {
		const rng = createRng(hashSeed(`round-carry:${difficulty}:${seed}`));
		const item = generateItem("MA-Y5-PV-ROUND", { rng, difficulty, type: "numeric", id: `r-${seed}` });
		const [value, unit] = (item.prompt.match(/[\d,]+/g) ?? []).map((s) => Number(s.replace(/,/g, "")));
		return { value: value as number, unit: unit as number, answer: Number(item.answer.replace(/,/g, "")) };
	});
}

const needsCarry = ({ value, unit }: { value: number; unit: number }) =>
	Math.floor(value / unit) % 10 === 9 && Math.floor(value / (unit / 10)) % 10 >= 5;

describe("rounding generator carry items", () => {
	it.each([2, 3] as const)("rounds a 9 up at about the carry rate at difficulty %i", (difficulty) => {
		const items = roundingItems(difficulty);
		const rate = items.filter(needsCarry).length / items.length;
		expect(rate).toBeGreaterThan(ROUND_CARRY_RATE * 0.8);
		expect(rate).toBeLessThan(ROUND_CARRY_RATE * 1.2 + 0.05);
		for (const item of items) expect(item.answer).toBe(Math.round(item.value / item.unit) * item.unit);
	});

	it("keeps difficulty 1 draws unchanged", () => {
		const rate = roundingItems(1).filter(needsCarry).length / SEEDS;
		expect(rate).toBeLessThan(0.1);
	});
});
