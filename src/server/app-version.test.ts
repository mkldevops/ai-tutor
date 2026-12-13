import { describe, expect, it } from "vitest";
import { appVersion, versionOf } from "./app-version";

describe("appVersion", () => {
	it("prefers the Coolify source commit over APP_VERSION", () => {
		expect(appVersion({ SOURCE_COMMIT: "3014fec", APP_VERSION: "1.2.0" })).toBe("3014fec");
		expect(appVersion({ APP_VERSION: "1.2.0" })).toBe("1.2.0");
	});

	it("falls back to dev when nothing is set or the value is blank", () => {
		expect(appVersion({})).toBe("dev");
		expect(appVersion({ SOURCE_COMMIT: "  ", APP_VERSION: "" })).toBe("dev");
	});

	it("trims a full SHA to a short one", () => {
		expect(appVersion({ SOURCE_COMMIT: "3014FEC9A1B2C3D4E5F60718293A4B5C6D7E8F90" })).toBe("3014fec9a1b2");
	});

	it("keeps any other value within the 40-character column", () => {
		expect(appVersion({ APP_VERSION: `v${"x".repeat(60)}` })).toHaveLength(40);
	});

	it("reads a missing version as unknown", () => {
		expect(versionOf({})).toBe("unknown");
		expect(versionOf({ appVersion: null })).toBe("unknown");
		expect(versionOf({ appVersion: "abc1234" })).toBe("abc1234");
	});
});
