/** The place value grid of a digit slide item: thousands (10^3) down to hundredths (10^-2). */
export const SLIDE_HIGHEST_PLACE = 3;
export const SLIDE_LOWEST_PLACE = -2;

export const SLIDE_COLUMNS = [
	{ place: 3, label: "Th", name: "thousands" },
	{ place: 2, label: "H", name: "hundreds" },
	{ place: 1, label: "T", name: "tens" },
	{ place: 0, label: "O", name: "ones" },
	{ place: -1, label: "tenths", name: "tenths" },
	{ place: -2, label: "hundredths", name: "hundredths" },
] as const;

/** Significant digits of a positive number and the place of the last one: 82.3 is { digits: "823", low: -1 }. */
export type SlideDigits = { digits: string; low: number };

export type SlideCell = { place: number; digit: string; kind: "digit" | "placeholder" | "empty" };

export function parseSlideNumber(text: string): SlideDigits | null {
	const cleaned = text.trim().replace(/,/g, "");
	const match = cleaned.match(/^(\d*)(?:\.(\d+))?$/);
	if (!match || cleaned === "" || cleaned === ".") return null;
	const whole = match[1] ?? "";
	const frac = match[2] ?? "";
	let digits = `${whole}${frac}`.replace(/^0+/, "");
	let low = -frac.length;
	while (digits.endsWith("0")) {
		digits = digits.slice(0, -1);
		low += 1;
	}
	return digits === "" ? null : { digits, low };
}

export const highPlace = ({ digits, low }: SlideDigits) => low + digits.length - 1;

export function fitsGrid(number: SlideDigits, shift = 0): boolean {
	return number.low + shift >= SLIDE_LOWEST_PLACE && highPlace(number) + shift <= SLIDE_HIGHEST_PLACE;
}

function digitAt({ digits, low }: SlideDigits, place: number): string | null {
	const index = digits.length - 1 - (place - low);
	return index >= 0 && index < digits.length ? (digits[index] as string) : null;
}

/** Columns between the first digit and the decimal point that hold no digit show a placeholder zero. */
export function slideCells(number: SlideDigits, shift: number): SlideCell[] {
	const moved = { digits: number.digits, low: number.low + shift };
	const from = Math.min(moved.low, 0);
	const to = Math.max(highPlace(moved), 0);
	return SLIDE_COLUMNS.map(({ place }) => {
		const digit = digitAt(moved, place);
		if (digit !== null) return { place, digit, kind: "digit" };
		if (place >= from && place <= to) return { place, digit: "0", kind: "placeholder" };
		return { place, digit: "", kind: "empty" };
	});
}

/** The number the digits show after `shift` columns (positive = left), written like formatNumber. */
export function slideValue(number: SlideDigits, shift: number): string {
	const moved = { digits: number.digits, low: number.low + shift };
	const from = Math.min(moved.low, 0);
	const to = Math.max(highPlace(moved), 0);
	let whole = "";
	let frac = "";
	for (let place = to; place >= from; place--) {
		const digit = digitAt(moved, place) ?? "0";
		if (place >= 0) whole += digit;
		else frac += digit;
	}
	const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
	return frac ? `${grouped}.${frac}` : grouped;
}

export type SlideQuestion = { start: SlideDigits; multiply: boolean; places: number };

/** Reads the generator's prompt, e.g. "82.3 × 10 = ?". */
export function slideQuestion(prompt: string): SlideQuestion | null {
	const match = prompt.match(/^([\d,.]+) ([×÷]) (10|100|1,000) = \?$/);
	if (!match) return null;
	const start = parseSlideNumber(match[1] as string);
	if (!start || !fitsGrid(start)) return null;
	const places = (match[3] as string).replace(",", "").length - 1;
	return { start, multiply: match[2] === "×", places };
}
