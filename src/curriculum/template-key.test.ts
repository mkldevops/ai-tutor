import { describe, expect, it } from "vitest";
import type { ItemType } from "#/domain/types";
import { sprintItem } from "#/learning-engine/sprint";
import { createRng, generateItem, generatorCodes, hashSeed, supportedTypes, templateKeyOf } from "./generators";

const DIFFICULTIES = [1, 2, 3] as const;
const SEEDS = 40;
const KEY_SHAPE = /^[A-Z0-9-]+:[a-z_]+(\.[a-z-]+)?$/;

function keysFor(code: string, type: ItemType, difficulty: 1 | 2 | 3): Set<string> {
	const keys = new Set<string>();
	for (let seed = 0; seed < SEEDS; seed++) {
		const rng = createRng(hashSeed(`${code}:${type}:${difficulty}:${seed}`));
		const item = generateItem(code, { rng, difficulty, type, id: `t-${seed}` });
		keys.add(item.templateKey ?? "");
	}
	return keys;
}

function allKeys(): Map<string, Set<string>> {
	const byCode = new Map<string, Set<string>>();
	for (const code of generatorCodes()) {
		const keys = new Set<string>();
		for (const type of supportedTypes(code))
			for (const difficulty of DIFFICULTIES) for (const k of keysFor(code, type, difficulty)) keys.add(k);
		byCode.set(code, keys);
	}
	return byCode;
}

describe("item template keys", () => {
	const byCode = allKeys();

	it("every generator emits a non-empty key prefixed with its objective code", () => {
		for (const [code, keys] of byCode) {
			expect(keys.size).toBeGreaterThan(0);
			for (const key of keys) {
				expect(key).toMatch(KEY_SHAPE);
				expect(key.startsWith(`${code}:`)).toBe(true);
				expect(key.length).toBeLessThanOrEqual(80);
			}
		}
	});

	it("keys are unique per generator", () => {
		const owners = new Map<string, string>();
		for (const [code, keys] of byCode) {
			for (const key of keys) {
				expect(owners.get(key) ?? code).toBe(code);
				owners.set(key, code);
			}
		}
	});

	it("keys are stable across seeds and never carry drawn values", () => {
		for (const code of generatorCodes()) {
			for (const type of supportedTypes(code)) {
				for (const difficulty of DIFFICULTIES) {
					for (const key of keysFor(code, type, difficulty)) {
						expect(key === templateKeyOf(code, type) || key.startsWith(`${templateKeyOf(code, type)}.`)).toBe(true);
					}
				}
			}
		}
	});

	it("names a variant when one item type has several question shapes", () => {
		expect(byCode.get("MA-Y5-MD-FACTORS")).toContain("MA-Y5-MD-FACTORS:numeric.hcf");
		expect(byCode.get("MA-Y5-MD-PRIMES")).toContain("MA-Y5-MD-PRIMES:numeric.smallest-factor");
		expect(byCode.get("MA-Y5-MD-PRIMES")).toContain("MA-Y5-MD-PRIMES:multiple_choice.not-prime");
		expect(byCode.get("EN-Y5-GR-POSSIBILITY")).toContain("EN-Y5-GR-POSSIBILITY:multiple_choice.possible");
		expect(byCode.get("MA-Y5-MD-SQUARES")).toContain("MA-Y5-MD-SQUARES:numeric.cube");
		expect(byCode.get("MA-Y5-PV-DIGIT-VALUE")).toContain("MA-Y5-PV-DIGIT-VALUE:multiple_choice.largest");
		expect(byCode.get("EN-Y5-GR-RELATIVE-CLAUSES")).toContain("EN-Y5-GR-RELATIVE-CLAUSES:written.clause");
	});

	it("digit slide and sprint items carry the key", () => {
		const slide = generateItem("MA-Y5-MD-POWERS10", { rng: createRng(7), difficulty: 2, type: "digit_slide", id: "s" });
		expect(slide.templateKey).toBe("MA-Y5-MD-POWERS10:digit_slide");
		const sprint = sprintItem("seed", 0, ["MA-Y3-MD-TABLES-348"]);
		expect(sprint.templateKey).toBe(templateKeyOf("MA-Y3-MD-TABLES-348", sprint.type));
	});

	it("freezes the full key list so a rename is a deliberate change", () => {
		const sorted = [...byCode.values()].flatMap((keys) => [...keys]).sort();
		expect(sorted).toMatchSnapshot();
	});
});
