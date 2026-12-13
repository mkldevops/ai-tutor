import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startLesson } from "#/learning-engine/lesson";
import { createMemoryStore } from "../store/memory-store";
import type { DataStore } from "../store/types";
import { type Actor, createFamilyForUser, createStudent, exportStudentData } from "./family";
import { getSession, getStudentProgress, startSession } from "./learning";
import { learningOutcomes } from "./outcomes";
import { placeAt } from "./programme-fixtures";

const prefs = { readingSupport: false, theme: "calm" as const };
const OBJ = "MA-Y3-AS-MENTAL";

describe("app version on sessions", () => {
	let store: DataStore;
	let alice: Actor;
	let sam: string;

	beforeEach(async () => {
		store = createMemoryStore();
		alice = await createFamilyForUser(store, "user-alice", "Alice family");
		sam = (await createStudent(store, alice, { displayName: "Sam", yearGroup: 3, preferences: prefs })).id;
		await placeAt(store, sam, OBJ);
	});

	afterEach(() => vi.unstubAllEnvs());

	it("stamps a new session with the deployed commit", async () => {
		vi.stubEnv("SOURCE_COMMIT", "3014fec9a1b2c3d4e5f60718293a4b5c6d7e8f90");
		const res = await startSession({ store }, alice, { studentId: sam, objectiveCode: OBJ, kind: "lesson" });
		expect((await store.learning_sessions.get(res.sessionId))?.appVersion).toBe("3014fec9a1b2");
	});

	it("still loads a session written before the version existed and reads it as unknown", async () => {
		const state = startLesson({ kind: "lesson", objectiveCode: OBJ, prerequisiteCodes: [], seed: "old" });
		const old = await store.learning_sessions.create({
			familyId: alice.familyId,
			studentId: sam,
			objectiveCode: OBJ,
			kind: "lesson",
			phase: state.phase,
			state,
			completedAt: null,
		});
		await expect(getSession({ store }, alice, old.id)).resolves.toMatchObject({ sessionId: old.id });
		const progress = await getStudentProgress({ store }, alice, sam);
		expect(progress.recentSessions.find((s) => s.id === old.id)?.appVersion).toBe("unknown");
	});

	it("includes the version in the data export", async () => {
		vi.stubEnv("SOURCE_COMMIT", "");
		vi.stubEnv("APP_VERSION", "1.4.0");
		const res = await startSession({ store }, alice, { studentId: sam, objectiveCode: OBJ, kind: "lesson" });
		const data = await exportStudentData(store, alice, sam);
		const rows = data.learning_sessions as { id: string; appVersion?: string }[];
		expect(rows.find((r) => r.id === res.sessionId)?.appVersion).toBe("1.4.0");
	});

	it("carries the version on each confidence check-in", () => {
		const base = { objectiveCode: OBJ, kind: "lesson" as const, completedAt: "2026-12-01T10:00:00.000Z" };
		const o = learningOutcomes(
			[
				{ ...base, id: "a", confidence: { after: 5 }, appVersion: "abc1234" },
				{ ...base, id: "b", confidence: { after: 5 } },
			],
			[
				{ sessionId: "a", mode: "independent", correct: true },
				{ sessionId: "b", mode: "independent", correct: true },
			],
		);
		expect(Object.fromEntries(o.confidence.checks.map((c) => [c.sessionId, c.appVersion]))).toEqual({
			a: "abc1234",
			b: "unknown",
		});
	});
});
