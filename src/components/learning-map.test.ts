import { describe, expect, it } from "vitest";
import type { CompetencyStatus } from "#/domain/types";
import { FLIGHT_STEPS, flightStep, stepChip } from "./learning-map";

describe("flightStep", () => {
	it("maps lesson phases onto the four flight steps", () => {
		expect(flightStep("instruction")).toBe(0);
		expect(flightStep("diagnostic")).toBe(1);
		expect(flightStep("guided")).toBe(2);
		expect(flightStep("independent")).toBe(3);
	});

	it("marks every step done once complete and has no rail for reviews", () => {
		expect(flightStep("complete")).toBe(FLIGHT_STEPS.length);
		expect(flightStep("review")).toBeNull();
	});
});

describe("stepChip", () => {
	const finished = (status: CompetencyStatus) => stepChip({ finished: true, status, progress: null });

	it("uses the learning-map words for secured steps", () => {
		expect(finished("mastered")).toEqual({ label: "Lasting", kind: "lasting" });
		expect(finished("secure")).toEqual({ label: "Secure", kind: "secure" });
	});

	it("falls back to the competency status for a finished step not yet secure", () => {
		expect(finished("developing")).toEqual({ label: "Developing", kind: "active" });
		expect(finished("emerging")).toEqual({ label: "Emerging", kind: "active" });
		expect(finished("not_started")).toEqual({ label: "Not started", kind: "active" });
		expect(finished("needs_review")).toEqual({ label: "Needs review", kind: "review" });
	});

	it("shows progress on a step that carries on", () => {
		expect(stepChip({ finished: false, status: "developing", progress: { done: 2, total: 4 } })).toEqual({
			label: "2 of 4 · keep going",
			kind: "active",
		});
		expect(stepChip({ finished: false, status: "not_started", progress: null })).toEqual({
			label: "Carries on next time",
			kind: "active",
		});
	});
});
