import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { currentItem } from "#/learning-engine/lesson";
import { createMemoryStore } from "../store/memory-store";
import type { DataStore } from "../store/types";
import { type Actor, createFamilyForUser, createStudent, setNovaMode } from "./family";
import { answerSession, continueSession, type SessionResponse, startSession } from "./learning";
import { recordMissionFeeling } from "./learning-events";
import { placeAt } from "./programme-fixtures";
import { getSessionReport } from "./session-report";

const CODE = "MA-Y3-AS-MENTAL";
const DAY = 86_400_000;
const learner = { yearGroup: 3 as const, preferences: { readingSupport: false, theme: "calm" as const } };

async function lesson(store: DataStore, actor: Actor, studentId: string, wrong = 0) {
	let res: SessionResponse = await startSession({ store }, actor, { studentId, objectiveCode: CODE, kind: "lesson" });
	let wrongLeft = wrong;
	while (res.view.phase !== "complete") {
		if (res.view.phase === "instruction") {
			res = await continueSession({ store }, actor, res.sessionId);
			continue;
		}
		const session = await store.learning_sessions.get(res.sessionId);
		const item = currentItem(session?.state as NonNullable<typeof session>["state"]);
		const answer = wrongLeft-- > 0 ? "999999" : (item?.answer ?? "");
		res = await answerSession({ store }, actor, res.sessionId, answer, 4000);
		vi.advanceTimersByTime(20_000);
	}
	return res.sessionId;
}

async function seededDay(store: DataStore, actor: Actor, studentId: string) {
	const lessonState = (await store.learning_sessions.listAll({ studentId }))[0]?.state;
	const session = await store.learning_sessions.create({
		familyId: actor.familyId,
		studentId,
		objectiveCode: CODE,
		kind: "review",
		phase: "complete",
		state: lessonState as NonNullable<typeof lessonState>,
		completedAt: new Date().toISOString(),
	});
	for (let i = 0; i < 4; i++) {
		await store.assessment_attempts.create({
			familyId: actor.familyId,
			studentId,
			objectiveCode: CODE,
			sessionId: session.id,
			mode: "review",
			itemType: "numeric",
			prompt: `${i} + 1 = ?`,
			expected: `${i + 1}`,
			response: `${i + 1}`,
			correct: true,
			hintsUsed: 0,
		});
	}
}

describe("getSessionReport", () => {
	let store: DataStore;
	let alice: Actor;
	let bob: Actor;
	let sam: string;

	beforeEach(async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-12-12T15:00:00.000Z"));
		store = createMemoryStore();
		alice = await createFamilyForUser(store, "user-alice", "Alice family");
		bob = await createFamilyForUser(store, "user-bob", "Bob family");
		sam = (await createStudent(store, alice, { displayName: "Sam", ...learner })).id;
		await placeAt(store, sam, CODE);
	});

	afterEach(() => vi.useRealTimers());

	it("refuses another family's learner", async () => {
		await lesson(store, alice, sam);
		await expect(getSessionReport({ store }, bob, sam)).rejects.toMatchObject({ code: "not_found" });
	});

	it("does not read another family's rows into the report", async () => {
		const kim = (await createStudent(store, bob, { displayName: "Kim", ...learner })).id;
		await placeAt(store, kim, CODE);
		await lesson(store, bob, kim, 2);
		const page = await getSessionReport({ store }, alice, sam);
		expect(page).toMatchObject({ days: [], report: null });
	});

	it("returns an empty page before the first mission", async () => {
		const page = await getSessionReport({ store }, alice, sam);
		expect(page).toEqual({
			student: { id: sam, displayName: "Sam", yearGroup: 3 },
			days: [],
			report: null,
			truncated: false,
		});
	});

	it("reports today's step with its scores, rating, feeling and Nova mode", async () => {
		const sessionId = await lesson(store, alice, sam, 1);
		await store.learning_sessions.update(sessionId, { confidence: { before: 2, after: 5 } });
		await recordMissionFeeling(store, alice, { studentId: sam, value: 2, sessionId }, new Date());
		await setNovaMode(store, alice, sam, "quiet");

		const page = await getSessionReport({ store }, alice, sam);
		expect(page.days).toEqual(["2026-12-12"]);
		const report = page.report;
		expect(report?.steps).toEqual([
			expect.objectContaining({ code: CODE, kind: "lesson", finished: true, medianResponseMs: 4000 }),
		]);
		const step = report?.steps[0];
		expect(step?.phases.independent?.total).toBeGreaterThan(0);
		expect(report?.answers).toBe(report?.accuracy.total);
		expect(report?.accuracy.right).toBe((report?.accuracy.total ?? 0) - 1);
		expect(report?.feeling).toBe(2);
		expect(report?.nova.quietMode).toBe(true);
		expect(report?.sinceLast).toBeNull();
		expect(report?.versions).toEqual(["dev"]);
	});

	it("leaves sprint rows and extra practice out", async () => {
		const sessionId = await lesson(store, alice, sam);
		const before = (await getSessionReport({ store }, alice, sam)).report?.answers;
		await store.assessment_attempts.create({
			familyId: alice.familyId,
			studentId: sam,
			objectiveCode: CODE,
			sessionId,
			mode: "sprint",
			itemType: "numeric",
			prompt: "2 + 2 = ?",
			expected: "4",
			response: "5",
			correct: false,
			hintsUsed: 0,
		});
		await startSession({ store }, alice, { studentId: sam, objectiveCode: CODE, kind: "extra" });
		const page = await getSessionReport({ store }, alice, sam);
		expect(page.report?.answers).toBe(before);
		expect(page.report?.steps).toHaveLength(1);
	});

	it("lists previous days and compares with the last day that has evidence", async () => {
		await lesson(store, alice, sam, 2);
		vi.setSystemTime(Date.now() + 2 * DAY);
		await seededDay(store, alice, sam);

		const latest = await getSessionReport({ store }, alice, sam);
		expect(latest.days).toEqual(["2026-12-14", "2026-12-12"]);
		expect(latest.report?.day).toBe("2026-12-14");
		expect(latest.report?.sinceLast?.day).toBe("2026-12-12");

		const older = await getSessionReport({ store }, alice, sam, "2026-12-12");
		expect(older.report?.day).toBe("2026-12-12");
		expect(older.report?.sinceLast).toBeNull();

		const unknown = await getSessionReport({ store }, alice, sam, "2026-11-01");
		expect(unknown.report?.day).toBe("2026-12-14");
	});
});
