import { testClockEnabled } from "./clock";

const KEY = Symbol.for("ai-tutor.test-next-seed");
type Holder = { [KEY]?: string };

/** e2e only: the next started session uses this seed, so a test can meet a known question. */
export function setNextTestSeed(seed: string): void {
	if (!testClockEnabled()) throw new Error("Test seed is disabled");
	(globalThis as Holder)[KEY] = seed;
}

export function takeTestSeed(): string | null {
	if (!testClockEnabled()) return null;
	const seed = (globalThis as Holder)[KEY] ?? null;
	delete (globalThis as Holder)[KEY];
	return seed;
}
