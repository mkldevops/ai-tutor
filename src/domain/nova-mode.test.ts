import { describe, expect, it } from "vitest";
import { novaModeOf, studentPreferencesSchema } from "./types";

describe("Nova mode preference", () => {
	it("defaults to coach when nothing is stored", () => {
		expect(novaModeOf({ readingSupport: false, theme: "calm" })).toBe("coach");
		expect(novaModeOf(undefined)).toBe("coach");
		expect(novaModeOf(null)).toBe("coach");
	});

	it("reads quiet and coach", () => {
		expect(novaModeOf({ novaMode: "quiet" })).toBe("quiet");
		expect(novaModeOf({ novaMode: "coach" })).toBe("coach");
	});

	it("falls back to coach for an unknown value", () => {
		expect(novaModeOf({ novaMode: "silent" })).toBe("coach");
		expect(novaModeOf("quiet")).toBe("coach");
	});

	it("is optional in the stored preferences", () => {
		expect(studentPreferencesSchema.parse({}).novaMode).toBeUndefined();
		expect(studentPreferencesSchema.parse({ novaMode: "quiet" }).novaMode).toBe("quiet");
		expect(studentPreferencesSchema.safeParse({ novaMode: "silent" }).success).toBe(false);
	});
});
