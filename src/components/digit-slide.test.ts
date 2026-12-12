import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { parseSlideNumber } from "#/curriculum/digit-slide";
import { DigitSlide, nextShift, slideKeyAction } from "./digit-slide";
import { answerFormat } from "./lesson-support";

const render = (prompt: string, initialShift = 0, disabled = false) =>
	renderToStaticMarkup(createElement(DigitSlide, { prompt, initialShift, disabled, onCheck: () => {} }));

const tiles = (html: string) =>
	[...html.matchAll(/class="ds-tile" data-kind="(\w+)" data-place="(-?\d)">([^<]*)</g)].map(([, kind, , digit]) =>
		kind === "empty" ? "_" : kind === "placeholder" ? `(${digit})` : digit,
	);

describe("digit slide component", () => {
	it("renders labelled columns, a fixed decimal point and real buttons", () => {
		const html = render("82.3 × 10 = ?");
		expect(html).toMatch(/<fieldset class="ds-grid" tabindex="0" aria-label="Place value grid"/);
		expect(html).toContain('tabindex="0"');
		expect(html).toContain('aria-label="Place value grid"');
		for (const name of ["thousands", "hundreds", "tens", "ones"]) expect(html).toContain(`<abbr title="${name}">`);
		expect(html).toMatch(/<span class="ds-long">tenths<\/span>.*<span class="ds-long">hundredths<\/span>/);
		expect(html).toContain('<span class="sr-only">Decimal point</span>');
		expect(html).toContain('class="ds-point">.</td>');
		expect(tiles(html)).toEqual(["_", "_", "8", "2", "3", "_"]);
		expect(html.match(/<button type="button"/g)).toHaveLength(3);
		expect(html).toContain("Slide left · bigger");
		expect(html).toContain("Slide right · smaller");
		expect(html).toContain(">Check</button>");
	});

	it("announces the live number in a polite live region", () => {
		const html = render("82.3 × 10 = ?", 1);
		expect(html).toMatch(/<output aria-live="polite" aria-labelledby="[^"]+" data-testid="slide-value">823<\/output>/);
		expect(tiles(html)).toEqual(["_", "8", "2", "3", "_", "_"]);
		expect(tiles(render("72 ÷ 100 = ?", -2))).toEqual(["_", "_", "_", "(0)", "7", "2"]);
	});

	it("disables the slide that would push a digit off the grid", () => {
		const html = render("4.56 × 1,000 = ?", 3);
		expect(html).toMatch(/<button type="button" class="btn-secondary ds-move" disabled="">.*Slide left/);
		expect(html).toMatch(/<button type="button" class="btn-secondary ds-move">Slide right/);
		const busy = render("82.3 × 10 = ?", 0, true);
		expect(busy.match(/disabled=""/g)).toHaveLength(3);
	});

	it("maps arrow keys and Enter, and keeps digits inside the grid", () => {
		expect(slideKeyAction("ArrowLeft")).toBe("left");
		expect(slideKeyAction("ArrowRight")).toBe("right");
		expect(slideKeyAction("Enter")).toBe("check");
		expect(slideKeyAction("ArrowUp")).toBeNull();
		expect(slideKeyAction("Tab")).toBeNull();
		const n = parseSlideNumber("82.3") as NonNullable<ReturnType<typeof parseSlideNumber>>;
		expect(nextShift(n, 0, "left")).toBe(1);
		expect(nextShift(n, 2, "left")).toBe(2);
		expect(nextShift(n, -1, "right")).toBe(-1);
		expect(nextShift(n, 0, "right")).toBe(-1);
	});

	it("tells the child how to answer and renders nothing for a prompt it cannot read", () => {
		expect(answerFormat({ type: "digit_slide" })).toBe(
			"Slide the digits, then press Check. The decimal point never moves.",
		);
		expect(render("82.3 × ☐ = 823")).toBe("");
	});
});
