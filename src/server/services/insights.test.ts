import { beforeEach, describe, expect, it } from "vitest";
import type { AttemptMode } from "#/domain/types";
import { currentItem } from "#/learning-engine/lesson";
import { createMemoryStore } from "../store/memory-store";
import type { DataStore } from "../store/types";
import { createFamilyForUser, createStudent } from "./family";
import { getInsights, type InsightsWindow, rowsInWindow } from "./insights";
import { answerSession, startSession } from "./learning";
import { recordClientLearningEvent } from "./learning-events";
import { placeAt } from "./programme-fixtures";

const WINDOW: InsightsWindow = { from: "2026-12-01T00:00:00.000Z", to: "2026-12-15T00:00:00.000Z" };
const NOW = new Date("2026-12-16T00:00:00.000Z");

type Clock = { at: Date };

function storeWithClock(): { store: DataStore; clock: Clock } {
	const clock: Clock = { at: new Date("2026-12-02T00:00:00.000Z") };
	return { store: createMemoryStore(() => clock.at), clock };
}

const tick = (clock: Clock, iso?: string) => {
	clock.at = iso ? new Date(iso) : new Date(clock.at.getTime() + 1000);
};

type Profile = { objective: string; template: string; attempts: number; correct: number; mode?: AttemptMode };

async function seedFamily(store: DataStore, clock: Clock, familyId: string, p: Profile) {
	const studentId = `${familyId}-learner`;
	tick(clock);
	const lessons = [];
	for (let i = 0; i < 10; i++) {
		tick(clock);
		lessons.push(
			await store.learning_sessions.create({
				familyId,
				studentId,
				objectiveCode: p.objective,
				kind: "lesson",
				phase: i < 5 ? "instruction" : "complete",
				state: {} as never,
				completedAt: i < 5 ? null : clock.at.toISOString(),
			}),
		);
	}
	for (let i = 0; i < p.attempts; i++) {
		tick(clock);
		const ok = i < p.correct;
		await store.assessment_attempts.create({
			familyId,
			studentId,
			objectiveCode: p.objective,
			sessionId: lessons[0]?.id as string,
			mode: p.mode ?? "guided",
			itemType: "numeric",
			prompt: `${p.template} ${i}`,
			expected: `${i}`,
			response: ok ? `${i}` : "999",
			correct: ok,
			hintsUsed: ok ? 0 : 1,
			templateKey: p.template,
			responseMs: 5000,
		});
	}
	tick(clock);
	await store.learning_events.create({
		familyId,
		studentId,
		sessionId: lessons[0]?.id ?? null,
		objectiveCode: p.objective,
		templateKey: p.template,
		phase: "guided",
		name: "chat_opened",
		value: null,
	});
	await store.learning_events.create({
		familyId,
		studentId,
		sessionId: lessons[1]?.id ?? null,
		objectiveCode: p.objective,
		templateKey: null,
		phase: "instruction",
		name: "lesson_exit",
		value: 1,
	});
	await store.revision_schedules.create({
		familyId,
		studentId,
		objectiveCode: p.objective,
		dueAt: "2026-12-10T00:00:00.000Z",
		status: "pending",
	});
}

const ALPHA: Profile = { objective: "OBJ-ALPHA", template: "OBJ-ALPHA:numeric", attempts: 20, correct: 9 };
const BRAVO: Profile = { objective: "OBJ-BRAVO", template: "OBJ-BRAVO:numeric", attempts: 40, correct: 0 };

describe("getInsights", () => {
	let shared: DataStore;
	let alone: DataStore;

	beforeEach(async () => {
		const a = storeWithClock();
		await seedFamily(a.store, a.clock, "fam-alpha", ALPHA);
		await seedFamily(a.store, a.clock, "fam-bravo", BRAVO);
		shared = a.store;
		const b = storeWithClock();
		await seedFamily(b.store, b.clock, "fam-alpha", ALPHA);
		alone = b.store;
	});

	const alphaOnly = { window: WINDOW, scope: { kind: "family", familyId: "fam-alpha" } } as const;

	it("never returns another family's rows under a family scope", async () => {
		const scoped = await getInsights({ store: shared, now: () => NOW }, alphaOnly);
		const reference = await getInsights({ store: alone, now: () => NOW }, alphaOnly);
		expect(scoped).toEqual(reference);
		expect(JSON.stringify(scoped)).not.toContain("BRAVO");
		expect(scoped.candidates.map((c) => c.target)).toEqual([
			{ kind: "template", templateKey: "OBJ-ALPHA:numeric", objectiveCode: "OBJ-ALPHA" },
			{ kind: "objective", objectiveCode: "OBJ-ALPHA" },
		]);
		expect(scoped.objectives[0]).toMatchObject({
			chatOpens: 1,
			exits: [{ phase: "instruction", count: 1 }],
			reviewBacklog: { pending: 1, due: 1 },
		});
	});

	it("crosses families under the all scope and ranks the worst first", async () => {
		const all = await getInsights({ store: shared, now: () => NOW }, { window: WINDOW, scope: { kind: "all" } });
		expect(all.objectives.map((o) => o.objectiveCode)).toEqual(["OBJ-ALPHA", "OBJ-BRAVO"]);
		expect(all.candidates[0]?.target).toEqual({
			kind: "template",
			templateKey: "OBJ-BRAVO:numeric",
			objectiveCode: "OBJ-BRAVO",
		});
	});

	it("keeps only rows created inside the half-open window and drops sprint answers", async () => {
		const { store, clock } = storeWithClock();
		const row = {
			familyId: "f",
			studentId: "l",
			objectiveCode: "OBJ",
			sessionId: "s",
			itemType: "numeric" as const,
			prompt: "p",
			expected: "1",
			response: "1",
			correct: true,
			hintsUsed: 0,
			templateKey: "OBJ:numeric",
		};
		for (const [at, mode] of [
			["2026-11-30T23:59:59.999Z", "guided"],
			[WINDOW.from, "guided"],
			["2026-12-14T23:59:59.999Z", "independent"],
			["2026-12-14T23:59:59.999Z", "sprint"],
			[WINDOW.to, "guided"],
		] as const) {
			tick(clock, at);
			await store.assessment_attempts.create({ ...row, mode });
		}
		const report = await getInsights({ store, now: () => NOW }, { window: WINDOW, scope: { kind: "all" } });
		expect(report.templates[0]?.attempts).toBe(2);
		expect(report.truncated).toBe(false);
	});

	it("rejects an empty or reversed window", async () => {
		await expect(
			getInsights({ store: alone }, { window: { from: WINDOW.to, to: WINDOW.from }, scope: { kind: "all" } }),
		).rejects.toMatchObject({ code: "invalid" });
		await expect(
			getInsights({ store: alone }, { window: { from: "nope", to: WINDOW.to }, scope: { kind: "all" } }),
		).rejects.toMatchObject({ code: "invalid" });
	});

	it("reads completion of sessions started before the window to count stuck learners", async () => {
		const { store, clock } = storeWithClock();
		const sessions = [];
		for (const at of ["2026-11-20T00:00:00.000Z", "2026-11-21T00:00:00.000Z"]) {
			tick(clock, at);
			sessions.push(
				await store.learning_sessions.create({
					familyId: "f",
					studentId: "l",
					objectiveCode: "OBJ",
					kind: "lesson",
					phase: "complete",
					state: {} as never,
					completedAt: at,
				}),
			);
		}
		tick(clock, "2026-12-03T00:00:00.000Z");
		for (const s of sessions) {
			for (let i = 0; i < 5; i++) {
				tick(clock);
				await store.assessment_attempts.create({
					familyId: "f",
					studentId: "l",
					objectiveCode: "OBJ",
					sessionId: s.id,
					mode: "independent",
					itemType: "numeric",
					prompt: `p${i}`,
					expected: `${i}`,
					response: "x",
					correct: false,
					hintsUsed: 0,
				});
			}
		}
		const report = await getInsights(
			{ store, now: () => NOW },
			{ window: WINDOW, scope: { kind: "family", familyId: "f" } },
		);
		expect(report.objectives[0]?.stuckLearners).toBe(1);
		expect(report.objectives[0]?.funnel[0]).toEqual({ stage: "started", sessions: 0 });
	});
});

describe("rowsInWindow", () => {
	it("pages past one store page and flags truncation at the cap", async () => {
		const { store, clock } = storeWithClock();
		for (let i = 0; i < 1200; i++) {
			tick(clock);
			await store.revision_schedules.create({
				familyId: "f",
				studentId: "l",
				objectiveCode: "OBJ",
				dueAt: WINDOW.to,
				status: "pending",
			});
		}
		const full = await rowsInWindow(store.revision_schedules, {}, WINDOW, 5000);
		expect(full).toMatchObject({ truncated: false });
		expect(full.rows).toHaveLength(1200);
		const capped = await rowsInWindow(store.revision_schedules, {}, WINDOW, 700);
		expect(capped.truncated).toBe(true);
		expect(capped.rows).toHaveLength(700);
		expect(capped.rows.at(-1)?.createdAt).toBe(full.rows.at(-1)?.createdAt);
	});
});

describe("getInsights over a real lesson", () => {
	it("groups the lesson's answers by template and puts its exit on the lesson objective", async () => {
		const store = createMemoryStore();
		const alice = await createFamilyForUser(store, "user-alice", "Alice family");
		const bob = await createFamilyForUser(store, "user-bob", "Bob family");
		const prefs = { readingSupport: false, theme: "calm" as const };
		const sam = (await createStudent(store, alice, { displayName: "Sam", yearGroup: 3, preferences: prefs })).id;
		const objective = "MA-Y3-AS-MENTAL";
		await placeAt(store, sam, objective);
		let res = await startSession({ store }, alice, { studentId: sam, objectiveCode: objective, kind: "lesson" });
		await recordClientLearningEvent(store, alice, { sessionId: res.sessionId, name: "chat_opened" });
		await recordClientLearningEvent(store, alice, { sessionId: res.sessionId, name: "lesson_exit" });
		for (let i = 0; i < 20 && res.view.phase === "diagnostic"; i++) {
			const session = await store.learning_sessions.get(res.sessionId);
			res = await answerSession({ store }, alice, res.sessionId, `${currentItem(session!.state)!.answer}0`);
		}
		expect(res.view.phase).toBe("instruction");

		const window = {
			from: new Date(Date.now() - 60_000).toISOString(),
			to: new Date(Date.now() + 60_000).toISOString(),
		};
		const report = await getInsights({ store }, { window, scope: { kind: "family", familyId: alice.familyId } });
		const lesson = report.objectives.find((o) => o.objectiveCode === objective);
		expect(lesson?.funnel.slice(0, 3)).toEqual([
			{ stage: "started", sessions: 1 },
			{ stage: "instruction", sessions: 1 },
			{ stage: "guided", sessions: 0 },
		]);
		expect(lesson?.exits).toEqual([{ phase: "diagnostic", count: 1 }]);
		expect(report.objectives.reduce((n, o) => n + o.chatOpens, 0)).toBe(1);
		expect(report.templates.length).toBeGreaterThan(0);
		expect(report.templates.every((t) => t.templateKey !== "unknown" && t.accuracy === 0)).toBe(true);
		expect(report.templates.every((t) => t.templateKey.startsWith(`${t.objectiveCode}:`))).toBe(true);

		const other = await getInsights({ store }, { window, scope: { kind: "family", familyId: bob.familyId } });
		expect(other).toMatchObject({ objectives: [], templates: [], candidates: [] });
	});
});
