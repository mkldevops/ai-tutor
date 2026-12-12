import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AnswerFeedback } from "./answer-feedback";
import { RoundingTiles, roundingTilesText } from "./rounding-tiles";

const keptTail = { value: 18653, unit: 1000, given: 19653, expected: 19000, higherRight: true };

function tiles(html: string, row: "yours" | "right") {
	return [...html.matchAll(new RegExp(`data-row="${row}" data-role="(\\w+)"[^>]*>([^<]*)<`, "g"))].map(
		([, role, digit]) => `${role}:${digit}`,
	);
}

describe("rounding tiles", () => {
	it("marks the rounded digit and the tail that must become zeros", () => {
		const html = renderToStaticMarkup(createElement(RoundingTiles, { keptTail }));
		expect(tiles(html, "yours")).toEqual(["higher:1", "rounded:9", "tail:6", "tail:5", "tail:3"]);
		expect(tiles(html, "right")).toEqual(["higher:1", "rounded:9", "tail:0", "tail:0", "tail:0"]);
		expect(html).toMatch(/aria-hidden="true" class="rt-grid"/);
		expect(html).toContain(
			"Your answer 19,653: the thousands digit is right. The digits after it, 653, become 0, so the rounded number is 19,000.",
		);
	});

	it("aligns places from the right when rounding carries into a new digit", () => {
		const carry = { value: 99953, unit: 100, given: 100053, expected: 100000, higherRight: true };
		const html = renderToStaticMarkup(createElement(RoundingTiles, { keptTail: carry }));
		expect(tiles(html, "yours")).toEqual(["higher:1", "higher:0", "higher:0", "rounded:0", "tail:5", "tail:3"]);
		expect(tiles(html, "right")).toEqual(["higher:1", "higher:0", "higher:0", "rounded:0", "tail:0", "tail:0"]);
		const unrounded = { value: 9953, unit: 100, given: 9953, expected: 10000, higherRight: false };
		const short = renderToStaticMarkup(createElement(RoundingTiles, { keptTail: unrounded }));
		expect(tiles(short, "yours")).toEqual(["higher:", "higher:9", "rounded:9", "tail:5", "tail:3"]);
		expect(tiles(short, "right")).toEqual(["higher:1", "higher:0", "rounded:0", "tail:0", "tail:0"]);
	});

	it("describes an unrounded answer without praising an unchanged digit", () => {
		expect(roundingTilesText({ ...keptTail, given: 18653, higherRight: false })).toBe(
			"Your answer 18,653 keeps every digit. Rounded to the nearest 1,000, the digits after the thousands digit, 653, become 0: 19,000.",
		);
	});

	it("shows the tiles only in feedback that carries the kept-tail observation", () => {
		const feedback = { correct: false, message: "m", yourAnswer: "19,653", correctAnswer: "19,000" };
		const plain = renderToStaticMarkup(createElement(AnswerFeedback, { feedback, onNext: () => {} }));
		expect(plain).not.toContain("rounding-tiles");
		const html = renderToStaticMarkup(
			createElement(AnswerFeedback, { feedback: { ...feedback, keptTail }, onNext: () => {} }),
		);
		expect(html).toContain('data-testid="rounding-tiles"');
		expect(html).toContain('data-testid="your-answer"');
		expect(html).toContain('data-testid="correct-answer"');
	});
});
