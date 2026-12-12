import { formatNumber } from "#/curriculum/number-format";
import type { Item } from "#/domain/types";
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

/** Digit slide answers are always the start digits moved whole columns, so the error is a count or a direction. */
export function slideMessage(value: number, given: number, multiply: boolean, places: number): string | null {
	const shift = slideShift(value, given);
	if (shift === null) return null;
	const op = multiply ? "×" : "÷";
	const factor = formatNumber(10 ** places);
	const direction = multiply ? "left" : "right";
	const rule = `${op} ${factor} moves every digit ${columns(places)} ${direction}.`;
	if (shift === 0) return `Nothing has moved yet. ${rule}`;
	const moved = Math.abs(shift);
	if (shift > 0 !== multiply)
		return `The number got ${multiply ? "smaller" : "bigger"}. ${op} ${factor} makes it ${multiply ? "bigger" : "smaller"}: slide the digits ${direction}.`;
	const actual = `${columns(moved)} ${direction} is ${op} ${formatNumber(10 ** moved)}`;
	return moved > places ? `Too far: ${actual}. ${rule}` : `Not far enough: ${actual}. ${rule}`;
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

	if (!["MA-Y5-MD-POWERS10", "MA-Y4-FR-DIV10-100"].includes(item.objectiveCode)) return null;
	if (item.type === "missing_number") return null;
	// Use the verified generator's equation; word problems do not contain an operator.
	const equation = item.workedSolution.match(/^([\d,.]+) ([×÷]) ([\d,]+) =/);
	if (!equation) return null;
	const value = normaliseNumeric(equation[1]);
	const factor = normaliseNumeric(equation[3]);
	if (value === null || value <= 0 || factor === null || ![10, 100, 1000].includes(factor)) return null;
	const multiply = equation[2] === "×";
	if (Math.abs((multiply ? value * factor : value / factor) - expected) > 1e-9) return null;
	const places = Math.log10(factor);
	const direction = multiply ? "left" : "right";
	const count = `${places === 1 ? "one place" : `${places} places`} to the ${direction}`;
	if (item.type === "digit_slide") {
		const workedSolution = `Start with ${formatNumber(value)}. Move every digit ${count}; the decimal point stays fixed. ${formatNumber(value)} ${equation[2]} ${formatNumber(factor)} = ${formatNumber(expected)}.`;
		const message = given === null ? null : slideMessage(value, given, multiply, places);
		return message ? { message, workedSolution } : null;
	}
	const missingPoint =
		given !== null && expected > 0 && expected < 1 && given === Number(String(expected).replace(".", ""));
	const wrongDirection = given !== null && (multiply ? given < value : given > value);
	return {
		message: missingPoint
			? `The decimal point changes the value: ${formatNumber(given)} and ${formatNumber(expected)} are different numbers.`
			: wrongDirection
				? `${multiply ? "Multiplying" : "Dividing"} by ${formatNumber(factor)} makes this positive number ${multiply ? "bigger" : "smaller"}. Check the direction first.`
				: `Count the places: ${equation[2]} ${formatNumber(factor)} moves every digit ${count}.`,
		workedSolution: `Start with ${formatNumber(value)}. Move every digit ${count}; the decimal point stays fixed. ${item.workedSolution.split(". The digits")[0]}${item.workedSolution.includes(". The digits") ? "." : ""}`,
	};
}
