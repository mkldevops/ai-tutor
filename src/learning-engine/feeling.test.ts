import { describe, expect, it } from "vitest";
import { feelingDue } from "./feeling";

const now = new Date("2026-12-13T18:30:00.000Z");

describe("feelingDue", () => {
	it("asks when there is no feeling yet", () => {
		expect(feelingDue(null, now)).toBe(true);
		expect(feelingDue(undefined, now)).toBe(true);
	});

	it("does not ask twice on the same UTC day", () => {
		expect(feelingDue("2026-12-13T00:00:00.000Z", now)).toBe(false);
		expect(feelingDue("2026-12-13T18:29:00.000Z", now)).toBe(false);
	});

	it("asks again the next UTC day", () => {
		expect(feelingDue("2026-12-12T23:59:59.000Z", now)).toBe(true);
		expect(feelingDue("2026-12-14T00:00:01.000Z", new Date("2026-12-15T08:00:00.000Z"))).toBe(true);
	});

	it("asks when the stored date cannot be read", () => {
		expect(feelingDue("not a date", now)).toBe(true);
	});
});
