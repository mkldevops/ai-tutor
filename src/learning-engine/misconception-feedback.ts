import { formatNumber } from "#/curriculum/number-format";
import type { Item, ItemType } from "#/domain/types";
import { normaliseNumeric } from "./grading";

/** The child's rounded answer kept every digit after the rounding place, e.g. 18,653 to the nearest 1,000 → 19,653. */
export type KeptTail = { value: number; unit: number; given: number; expected: number; higherRight: boolean };
type Support = { message: string; workedSolution: string; keptTail?: KeptTail };

const ROUNDING_PLACES: Record<number, string> = {
	10: "tens",
	100: "hundreds",
	1000: "thousands",
	10000: "ten thousands",
	100000: "hundred thousands",
};

function roundingQuestion(objectiveCode: string, prompt: string, answer: string) {
	if (objectiveCode !== "MA-Y5-PV-ROUND") return null;
	const expected = normaliseNumeric(answer);
	const value = normaliseNumeric(prompt.match(/[\d,]+/)?.[0] ?? "");
	const unit = normaliseNumeric(prompt.match(/nearest ([\d,]+)/)?.[1] ?? "");
	if (expected === null || value === null || unit === null || !ROUNDING_PLACES[unit]) return null;
	if (Math.round(value / unit) * unit !== expected) return null;
	return { value, unit, expected };
}

/** Shared by guided feedback and Nova's lesson context, so both describe the same observed pattern. */
export function keptRoundingTail(attempt: {
	objectiveCode: string;
	prompt: string;
	expected: string;
	response: string;
}): KeptTail | null {
	const question = roundingQuestion(attempt.objectiveCode, attempt.prompt, attempt.expected);
	const given = normaliseNumeric(attempt.response);
	if (!question || given === null || !Number.isInteger(given) || given === question.expected) return null;
	const { value, unit, expected } = question;
	const tail = value % unit;
	if (tail === 0) return null;
	const higherRight = given - expected === tail;
	if (!higherRight && given !== value) return null;
	return { value, unit, given, expected, higherRight };
}

const columns = (n: number) => (n === 1 ? "one column" : `${n} columns`);

/** How many columns the digits moved from `value` to `given` (positive = left), or null if they are not the same digits. */
export function slideShift(value: number, given: number): number | null {
	if (value <= 0 || given <= 0) return null;
	const shift = Math.round(Math.log10(given / value));
	return Math.abs(value * 10 ** shift - given) < 1e-9 * Math.max(1, given) ? shift : null;
}

export type SlideMistake = "not_moved" | "wrong_direction" | "too_far" | "not_far_enough";

/** Digit slide answers are always the start digits moved whole columns, so the error is a count or a direction. */
export function slideMistake(value: number, given: number, multiply: boolean, places: number): SlideMistake | null {
	const shift = slideShift(value, given);
	if (shift === null || shift === (multiply ? places : -places)) return null;
	if (shift === 0) return "not_moved";
	if (shift > 0 !== multiply) return "wrong_direction";
	return Math.abs(shift) > places ? "too_far" : "not_far_enough";
}

export function slideMessage(value: number, given: number, multiply: boolean, places: number): string | null {
	const mistake = slideMistake(value, given, multiply, places);
	if (mistake === null) return null;
	const op = multiply ? "×" : "÷";
	const factor = formatNumber(10 ** places);
	const direction = multiply ? "left" : "right";
	const rule = `${op} ${factor} moves every digit ${columns(places)} ${direction}.`;
	if (mistake === "not_moved") return `Nothing has moved yet. ${rule}`;
	if (mistake === "wrong_direction")
		return `The number got ${multiply ? "smaller" : "bigger"}. ${op} ${factor} makes it ${multiply ? "bigger" : "smaller"}: slide the digits ${direction}.`;
	const moved = Math.abs(slideShift(value, given) as number);
	const actual = `${columns(moved)} ${direction} is ${op} ${formatNumber(10 ** moved)}`;
	return mistake === "too_far" ? `Too far: ${actual}. ${rule}` : `Not far enough: ${actual}. ${rule}`;
}

const POWERS_OBJECTIVES: readonly string[] = ["MA-Y5-MD-POWERS10", "MA-Y4-FR-DIV10-100"];

type PowersQuestion = { value: number; factor: number; multiply: boolean; places: number; expected: number };

/** Reads "43.3 × 10 = …" from the generator's equation; word problems and missing-number items have none. */
function powersQuestion(
	objectiveCode: string,
	itemType: ItemType,
	equationText: string,
	answer: string,
): PowersQuestion | null {
	if (!POWERS_OBJECTIVES.includes(objectiveCode) || itemType === "missing_number") return null;
	const expected = normaliseNumeric(answer);
	const equation = equationText.match(/^([\d,.]+) ([×÷]) ([\d,]+) =/);
	if (expected === null || !equation) return null;
	const value = normaliseNumeric(equation[1] as string);
	const factor = normaliseNumeric(equation[3] as string);
	if (value === null || value <= 0 || factor === null || ![10, 100, 1000].includes(factor)) return null;
	const multiply = equation[2] === "×";
	if (Math.abs((multiply ? value * factor : value / factor) - expected) > 1e-9) return null;
	return { value, factor, multiply, places: Math.log10(factor), expected };
}

type PowersMistake = SlideMistake | "decimal_point";

function powersMistake(q: PowersQuestion, itemType: ItemType, given: number | null): PowersMistake | null {
	if (given === null || Math.abs(given - q.expected) < 1e-9) return null;
	if (itemType === "digit_slide") return slideMistake(q.value, given, q.multiply, q.places);
	if (q.expected > 0 && q.expected < 1 && given === Number(String(q.expected).replace(".", ""))) return "decimal_point";
	if (q.multiply ? given < q.value : given > q.value) return "wrong_direction";
	return slideMistake(q.value, given, q.multiply, q.places);
}

export const MISTAKE_PATTERNS = [
	"rounding.kept_tail",
	"rounding.kept_number",
	"powers10.wrong_direction",
	"powers10.too_far",
	"powers10.not_far_enough",
	"powers10.not_moved",
	"powers10.decimal_point",
] as const;

export type MistakePattern = (typeof MISTAKE_PATTERNS)[number];

type ClassifiedAttempt = {
	objectiveCode: string;
	itemType: ItemType;
	prompt: string;
	expected: string;
	response: string;
	correct: boolean;
};

const WORD_PROBLEMS: readonly [RegExp, "×" | "÷"][] = [
	[/^One box holds ([\d,.]+) kg of rice\. How many kg do ([\d,]+) boxes hold\?$/, "×"],
	[/^([\d,.]+) litres of juice are shared equally into ([\d,]+) bottles\./, "÷"],
];

/** The stored prompt as an equation; generated ×/÷ word problems are rewritten so they classify the same way. */
function attemptEquation(attempt: ClassifiedAttempt): { itemType: ItemType; text: string } {
	if (attempt.itemType !== "word_problem") return { itemType: attempt.itemType, text: attempt.prompt };
	for (const [pattern, op] of WORD_PROBLEMS) {
		const m = attempt.prompt.match(pattern);
		if (m) return { itemType: "numeric", text: `${m[1]} ${op} ${m[2]} = ?` };
	}
	return { itemType: attempt.itemType, text: attempt.prompt };
}

/** Names the pattern behind a wrong answer with the same rules as guided feedback, or null when none is recognised. */
export function attemptMistake(attempt: ClassifiedAttempt): MistakePattern | null {
	if (attempt.correct) return null;
	const kept = keptRoundingTail(attempt);
	if (kept) return kept.higherRight ? "rounding.kept_tail" : "rounding.kept_number";
	const { itemType, text } = attemptEquation(attempt);
	const q = powersQuestion(attempt.objectiveCode, itemType, text, attempt.expected);
	const mistake = q ? powersMistake(q, itemType, normaliseNumeric(attempt.response)) : null;
	return mistake ? `powers10.${mistake}` : null;
}

/** Only used after a marked guided answer. These are observations, not diagnoses. */
export function misconceptionFeedback(item: Item, response: string): Support | null {
	const expected = normaliseNumeric(item.answer);
	const given = normaliseNumeric(response);
	if (expected === null || (given !== null && Math.abs(given - expected) < 1e-9)) return null;

	if (item.objectiveCode === "MA-Y5-PV-ROUND") {
		const question = roundingQuestion(item.objectiveCode, item.prompt, item.answer);
		if (!question) return null;
		const { value, unit } = question;
		const keptTail = keptRoundingTail({ ...item, expected: item.answer, response });
		const low = Math.floor(value / unit) * unit;
		const high = low + unit;
		const zeroCount = Math.log10(unit);
		const place = ROUNDING_PLACES[unit];
		const endingOnly =
			given !== null && given >= 0 && expected >= 1000 && given < 1000 && String(expected).endsWith(String(given));
		const message = keptTail?.higherRight
			? `You rounded the right digit. Now every digit after the ${place} digit becomes 0, so ${formatNumber(keptTail.given)} becomes ${formatNumber(expected)}.`
			: keptTail
				? `You kept the number as it was. To round to the nearest ${formatNumber(unit)}, every digit after the ${place} digit becomes 0.`
				: endingOnly
					? "Keep the whole number, including the thousands. An ending on its own is not the rounded number."
					: given !== null && given % unit !== 0
						? `A number rounded to the nearest ${formatNumber(unit)} ends in ${zeroCount === 1 ? "a zero" : `${zeroCount} zeros`}. Keep the higher place values too.`
						: "Find the two neighbouring numbers first, then choose the closer one.";
		return {
			message,
			workedSolution: `${formatNumber(value)} is between ${formatNumber(low)} and ${formatNumber(high)}. It is ${formatNumber(value - low)} away from ${formatNumber(low)} and ${formatNumber(high - value)} away from ${formatNumber(high)}. ${value - low === high - value ? "It is halfway, so round up." : `The closer number is ${formatNumber(expected)}.`} Write the whole rounded number: ${formatNumber(expected)}.`,
			...(keptTail ? { keptTail } : {}),
		};
	}

	// Use the verified generator's equation; word problems do not contain an operator.
	const q = powersQuestion(item.objectiveCode, item.type, item.workedSolution, item.answer);
	if (!q) return null;
	const { value, factor, multiply, places } = q;
	const op = multiply ? "×" : "÷";
	const direction = multiply ? "left" : "right";
	const count = `${places === 1 ? "one place" : `${places} places`} to the ${direction}`;
	if (item.type === "digit_slide") {
		const workedSolution = `Start with ${formatNumber(value)}. Move every digit ${count}; the decimal point stays fixed. ${formatNumber(value)} ${op} ${formatNumber(factor)} = ${formatNumber(expected)}.`;
		const message = given === null ? null : slideMessage(value, given, multiply, places);
		return message ? { message, workedSolution } : null;
	}
	const mistake = powersMistake(q, item.type, given);
	return {
		message:
			mistake === "decimal_point"
				? `The decimal point changes the value: ${formatNumber(given as number)} and ${formatNumber(expected)} are different numbers.`
				: mistake === "wrong_direction"
					? `${multiply ? "Multiplying" : "Dividing"} by ${formatNumber(factor)} makes this positive number ${multiply ? "bigger" : "smaller"}. Check the direction first.`
					: `Count the places: ${op} ${formatNumber(factor)} moves every digit ${count}.`,
		workedSolution: `Start with ${formatNumber(value)}. Move every digit ${count}; the decimal point stays fixed. ${item.workedSolution.split(". The digits")[0]}${item.workedSolution.includes(". The digits") ? "." : ""}`,
	};
}
