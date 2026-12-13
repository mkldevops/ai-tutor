import { describe, expect, it } from "vitest";
import { createResponseTimer } from "./response-timer";

function fakeClock(start = 1_000) {
	let t = start;
	return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe("response timer", () => {
	it("counts time while the item is visible", () => {
		const clock = fakeClock();
		const timer = createResponseTimer(clock.now);
		clock.advance(2_500.4);
		expect(timer.elapsed()).toBe(2_500);
	});

	it("does not count time while the page is hidden", () => {
		const clock = fakeClock();
		const timer = createResponseTimer(clock.now);
		clock.advance(1_000);
		timer.pause();
		clock.advance(60_000);
		expect(timer.elapsed()).toBe(1_000);
		timer.resume();
		clock.advance(500);
		expect(timer.elapsed()).toBe(1_500);
	});

	it("ignores repeated pause and resume", () => {
		const clock = fakeClock();
		const timer = createResponseTimer(clock.now);
		clock.advance(1_000);
		timer.pause();
		timer.pause();
		clock.advance(5_000);
		timer.resume();
		clock.advance(1_000);
		timer.resume();
		clock.advance(1_000);
		expect(timer.elapsed()).toBe(3_000);
	});

	it("starts paused when the item appears on a hidden page", () => {
		const clock = fakeClock();
		const timer = createResponseTimer(clock.now, true);
		clock.advance(10_000);
		expect(timer.elapsed()).toBe(0);
		timer.resume();
		clock.advance(700);
		expect(timer.elapsed()).toBe(700);
	});
});
