const KEY = Symbol.for("ai-tutor.test-clock-offset");
type Holder = { [KEY]?: number };

export function testClockEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
	return env.E2E_TEST_CLOCK === "1" && env.DATA_BACKEND === "memory" && env.NODE_ENV !== "production";
}

export function serverNow(): Date {
	const offset = (globalThis as Holder)[KEY] ?? 0;
	return new Date(Date.now() + offset);
}

export function setTestClockOffset(offsetMs: number): void {
	if (!testClockEnabled()) throw new Error("Test clock is disabled");
	(globalThis as Holder)[KEY] = offsetMs;
}
