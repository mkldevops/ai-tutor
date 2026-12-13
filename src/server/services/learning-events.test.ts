import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LEARNING_EVENT_NAMES } from "#/domain/learning-events";
import { currentItem } from "#/learning-engine/lesson";
import { AuthError } from "../auth/provider";
import { handleLearningEvent, LEARNING_EVENTS_PER_HOUR, MAX_EVENT_BODY_BYTES } from "../learning-events-http";
import { resetRateLimits } from "../rate-limit";
import { createMemoryStore } from "../store/memory-store";
import type { DataStore } from "../store/types";
import { type Actor, createFamilyForUser, createStudent, exportStudentData, setNovaMode } from "./family";
import {
	answerSession,
	continueSession,
	getSession,
	hintSession,
	type SessionResponse,
	startSession,
} from "./learning";
import {
	missionFeelingToday,
	recentMissionFeelings,
	recordClientLearningEvent,
	recordLearningEvent,
	recordMissionFeeling,
	recordMissionLanded,
	sessionEvent,
} from "./learning-events";
import { placeAt } from "./programme-fixtures";

const prefs = { readingSupport: false, theme: "calm" as const };
const OBJECTIVE = "MA-Y3-AS-MENTAL";

describe("learning events", () => {
	let store: DataStore;
	let alice: Actor;
	let bob: Actor;
	let sam: string;
	let res: SessionResponse;

	const toPhase = async (phase: string) => {
		for (let i = 0; i < 40 && res.view.phase !== phase; i += 1) {
			if (res.view.phase === "instruction") {
				res = await continueSession({ store }, alice, res.sessionId);
				continue;
			}
			const session = await store.learning_sessions.get(res.sessionId);
			res = await answerSession({ store }, alice, res.sessionId, currentItem(session!.state)!.answer);
		}
		expect(res.view.phase).toBe(phase);
	};

	beforeEach(async () => {
		resetRateLimits();
		store = createMemoryStore();
		alice = await createFamilyForUser(store, "user-alice", "Alice family");
		bob = await createFamilyForUser(store, "user-bob", "Bob family");
		sam = (await createStudent(store, alice, { displayName: "Sam", yearGroup: 3, preferences: prefs })).id;
		await placeAt(store, sam, OBJECTIVE);
		res = await startSession({ store }, alice, { studentId: sam, objectiveCode: OBJECTIVE, kind: "lesson" });
	});

	afterEach(() => vi.restoreAllMocks());

	describe("authorization", () => {
		it("rejects a session from another family and writes nothing", async () => {
			await expect(
				recordClientLearningEvent(store, bob, { sessionId: res.sessionId, name: "lesson_exit" }),
			).rejects.toThrow(/not found/i);
			await expect(
				recordClientLearningEvent(store, alice, { sessionId: "missing", name: "lesson_exit" }),
			).rejects.toThrow(/not found/i);
			expect(await store.learning_events.listAll({})).toHaveLength(0);
		});

		it("takes the family, learner, objective and phase from the session, not the client", async () => {
			await toPhase("diagnostic");
			const session = await store.learning_sessions.get(res.sessionId);
			const item = currentItem(session!.state)!;
			const row = await recordClientLearningEvent(store, alice, {
				sessionId: res.sessionId,
				name: "lesson_exit",
				familyId: bob.familyId,
				studentId: "other",
			} as never).catch((e: Error) => e);
			expect(row).toBeInstanceOf(Error);
			const exit = await recordClientLearningEvent(store, alice, { sessionId: res.sessionId, name: "lesson_exit" });
			expect(exit).toMatchObject({
				familyId: alice.familyId,
				studentId: sam,
				sessionId: res.sessionId,
				objectiveCode: item.objectiveCode,
				templateKey: item.templateKey,
				phase: session!.phase,
				name: "lesson_exit",
				value: session!.state.index + 1,
			});
		});
	});

	describe("validation", () => {
		const invalid = [
			["an unknown name", { name: "page_view" }],
			["a server-only name", { name: "mission_landed" }],
			["a server-only sprint name", { name: "sprint_started" }],
			["a feeling sent through the client endpoint", { name: "mission_feeling", value: 2 }],
			["a hint sent by the client", { name: "hint_opened" }],
			["free text", { name: "chat_opened", note: "I am stuck" }],
			["a value on an event without one", { name: "chat_opened", value: 3 }],
			["feedback without its duration", { name: "feedback_viewed" }],
			["a negative duration", { name: "feedback_viewed", value: -1 }],
			["a duration over an hour", { name: "feedback_viewed", value: 60 * 60_000 + 1 }],
			["a fractional duration", { name: "feedback_viewed", value: 1.5 }],
			["an unknown item", { name: "audio_replayed", item: "header" }],
			["a malformed session id", { name: "chat_opened", sessionId: "../x" }],
		] as const;

		for (const [label, body] of invalid) {
			it(`rejects ${label}`, async () => {
				await expect(
					recordClientLearningEvent(store, alice, { sessionId: res.sessionId, ...body } as never),
				).rejects.toThrow("Invalid learning event.");
				expect(await store.learning_events.listAll({})).toHaveLength(0);
			});
		}

		it("keeps a single enum of names for the table", () => {
			expect(LEARNING_EVENT_NAMES).toEqual([
				"lesson_exit",
				"hint_opened",
				"audio_replayed",
				"chat_opened",
				"nova_mode_changed",
				"feedback_viewed",
				"mission_landed",
				"sprint_started",
				"mission_feeling",
			]);
		});
	});

	it("records the wrong-answer feedback time against the answered item", async () => {
		await toPhase("guided");
		const session = await store.learning_sessions.get(res.sessionId);
		const answered = currentItem(session!.state)!;
		res = await answerSession({ store }, alice, res.sessionId, "999999");
		expect(res.feedback?.correct).toBe(false);
		const row = await recordClientLearningEvent(store, alice, {
			sessionId: res.sessionId,
			name: "feedback_viewed",
			value: 4200,
		});
		expect(row).toMatchObject({ phase: "guided", templateKey: answered.templateKey, value: 4200 });
		const replay = await recordClientLearningEvent(store, alice, {
			sessionId: res.sessionId,
			name: "audio_replayed",
			item: "feedback",
		});
		expect(replay).toMatchObject({ templateKey: answered.templateKey, value: null });
	});

	it("records a hint on the server with the item's template key", async () => {
		await toPhase("guided");
		const session = await store.learning_sessions.get(res.sessionId);
		const item = currentItem(session!.state)!;
		await hintSession({ store }, alice, res.sessionId);
		const rows = await store.learning_events.listAll({ sessionId: res.sessionId });
		expect(rows).toEqual([
			expect.objectContaining({
				name: "hint_opened",
				familyId: alice.familyId,
				studentId: sam,
				phase: "guided",
				objectiveCode: item.objectiveCode,
				templateKey: item.templateKey,
			}),
		]);
	});

	it("records the Nova mode as 1 for quiet and 0 for coach", async () => {
		await setNovaMode(store, alice, sam, "quiet");
		await setNovaMode(store, alice, sam, "coach");
		const rows = await store.learning_events.listAll({ studentId: sam, name: "nova_mode_changed" });
		expect(rows.map((r) => r.value)).toEqual([1, 0]);
		expect(rows.every((r) => r.sessionId === null && r.familyId === alice.familyId)).toBe(true);
	});

	it("records mission_landed once per learner per UTC day", async () => {
		const student = { id: sam, familyId: alice.familyId };
		vi.useFakeTimers({ now: new Date("2026-12-12T09:00:00.000Z"), toFake: ["Date"] });
		await recordMissionLanded(store, student, new Date());
		await recordMissionLanded(store, student, new Date());
		vi.setSystemTime(new Date("2026-12-13T09:00:00.000Z"));
		await recordMissionLanded(store, student, new Date());
		vi.useRealTimers();
		expect(await store.learning_events.listAll({ studentId: sam, name: "mission_landed" })).toHaveLength(2);
	});

	describe("mission feeling", () => {
		const day1 = new Date("2026-12-12T17:00:00.000Z");
		const day2 = new Date("2026-12-13T08:00:00.000Z");
		const feelings = () => store.learning_events.listAll({ studentId: sam, name: "mission_feeling" });

		beforeEach(() => {
			vi.useFakeTimers({ now: day1, toFake: ["Date"] });
		});
		afterEach(() => vi.useRealTimers());

		it("asks once a day and keeps the first answer", async () => {
			expect(await missionFeelingToday(store, sam, day1)).toEqual({ ask: true, value: null });
			expect(await recordMissionFeeling(store, alice, { studentId: sam, value: 3 }, day1)).toEqual({
				ask: false,
				value: 3,
			});
			expect(await recordMissionFeeling(store, alice, { studentId: sam, value: 1 }, day1)).toEqual({
				ask: false,
				value: 3,
			});
			expect(await missionFeelingToday(store, sam, day1)).toEqual({ ask: false, value: 3 });
			expect(await feelings()).toEqual([
				expect.objectContaining({ familyId: alice.familyId, sessionId: null, value: 3 }),
			]);
		});

		it("remembers a skip for the day and asks again the next day", async () => {
			await recordMissionFeeling(store, alice, { studentId: sam, value: 0 }, day1);
			expect(await missionFeelingToday(store, sam, day1)).toEqual({ ask: false, value: 0 });
			vi.setSystemTime(day2);
			expect(await missionFeelingToday(store, sam, day2)).toEqual({ ask: true, value: null });
			await recordMissionFeeling(store, alice, { studentId: sam, value: 2 }, day2);
			expect((await feelings()).map((e) => e.value)).toEqual([0, 2]);
		});

		it("attaches the extra practice session when given", async () => {
			const row = await recordMissionFeeling(
				store,
				alice,
				{ studentId: sam, value: 4, sessionId: res.sessionId },
				day1,
			);
			expect(row.value).toBe(4);
			expect(await feelings()).toEqual([
				expect.objectContaining({ sessionId: res.sessionId, objectiveCode: OBJECTIVE }),
			]);
		});

		it("asks at the end of extra practice and stops once answered", async () => {
			res = await startSession({ store }, alice, { studentId: sam, objectiveCode: OBJECTIVE, kind: "extra" });
			expect(res.feeling).toEqual({ ask: false, value: null });
			await toPhase("complete");
			expect(res.feeling).toEqual({ ask: true, value: null });
			await recordMissionFeeling(store, alice, { studentId: sam, value: 1, sessionId: res.sessionId }, new Date());
			expect((await getSession({ store }, alice, res.sessionId)).feeling).toEqual({ ask: false, value: 1 });
		});

		it("refuses another family, a foreign session and an out-of-range value", async () => {
			await expect(recordMissionFeeling(store, bob, { studentId: sam, value: 2 }, day1)).rejects.toThrow(/not found/i);
			const other = (await createStudent(store, bob, { displayName: "Bo", yearGroup: 3, preferences: prefs })).id;
			await expect(
				recordMissionFeeling(store, bob, { studentId: other, value: 2, sessionId: res.sessionId }, day1),
			).rejects.toThrow(/not found/i);
			await expect(recordMissionFeeling(store, alice, { studentId: sam, value: 5 }, day1)).rejects.toThrow(
				"Invalid feeling.",
			);
			expect(await feelings()).toHaveLength(0);
		});

		it("lists answered days for the parent, newest first, without skips", async () => {
			await recordMissionFeeling(store, alice, { studentId: sam, value: 0 }, day1);
			vi.setSystemTime(day2);
			await recordMissionFeeling(store, alice, { studentId: sam, value: 3 }, day2);
			expect(await recentMissionFeelings(store, sam)).toEqual([{ day: "2026-12-13", value: 3 }]);
		});

		it("does not ask when the table cannot be read", async () => {
			vi.spyOn(console, "error").mockImplementation(() => undefined);
			vi.spyOn(store.learning_events, "listLatest").mockRejectedValue(new Error("Table not found"));
			expect(await missionFeelingToday(store, sam, day1)).toEqual({ ask: false, value: null });
			expect(await recentMissionFeelings(store, sam)).toEqual([]);
		});
	});

	it("never fails the caller when the table is missing", async () => {
		const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
		vi.spyOn(store.learning_events, "create").mockRejectedValue(new Error("Table not found"));
		vi.spyOn(store.learning_events, "listLatest").mockRejectedValue(new Error("Table not found"));
		const session = await store.learning_sessions.get(res.sessionId);
		await expect(recordLearningEvent(store, sessionEvent(session!, "hint_opened"))).resolves.toBeUndefined();
		await expect(
			recordMissionLanded(store, { id: sam, familyId: alice.familyId }, new Date()),
		).resolves.toBeUndefined();
		await toPhase("guided");
		await expect(hintSession({ store }, alice, res.sessionId)).resolves.toMatchObject({ hint: expect.any(String) });
		expect(error).toHaveBeenCalled();
	});

	it("is part of the learner export", async () => {
		await recordClientLearningEvent(store, alice, { sessionId: res.sessionId, name: "chat_opened" });
		await recordMissionFeeling(store, alice, { studentId: sam, value: 2 }, new Date());
		const data = await exportStudentData(store, alice, sam);
		expect(data.learning_events).toEqual([
			expect.objectContaining({ name: "chat_opened", sessionId: res.sessionId }),
			expect.objectContaining({ name: "mission_feeling", sessionId: null, value: 2 }),
		]);
	});

	describe("POST /api/learning-events", () => {
		const signedIn = (actor: Actor) => () => Promise.resolve({ actor });
		const post = (body: string, headers: Record<string, string> = { "content-type": "application/json" }) =>
			new Request("http://localhost/api/learning-events", {
				method: "POST",
				body,
				headers: { "content-length": String(new TextEncoder().encode(body).byteLength), ...headers },
			});

		it("stores a valid event and answers 204", async () => {
			const out = await handleLearningEvent(post(JSON.stringify({ sessionId: res.sessionId, name: "chat_opened" })), {
				requireActor: signedIn(alice),
				store,
			});
			expect(out.status).toBe(204);
			expect(await store.learning_events.listAll({ sessionId: res.sessionId })).toHaveLength(1);
		});

		it("answers 401 without a session, 404 across families and 400 on bad input", async () => {
			const body = JSON.stringify({ sessionId: res.sessionId, name: "chat_opened" });
			const anonymous = await handleLearningEvent(post(body), {
				requireActor: () => Promise.reject(new AuthError("Sign in first.", "unknown")),
				store,
			});
			expect(anonymous.status).toBe(401);
			expect((await handleLearningEvent(post(body), { requireActor: signedIn(bob), store })).status).toBe(404);
			const bad = JSON.stringify({ sessionId: res.sessionId, name: "sprint_started" });
			expect((await handleLearningEvent(post(bad), { requireActor: signedIn(alice), store })).status).toBe(400);
			expect((await handleLearningEvent(post(body, {}), { requireActor: signedIn(alice), store })).status).toBe(400);
			expect(await store.learning_events.listAll({})).toHaveLength(0);
		});

		it("accepts the JSON media type in any case", async () => {
			const body = JSON.stringify({ sessionId: res.sessionId, name: "chat_opened" });
			const out = await handleLearningEvent(post(body, { "content-type": "Application/JSON; charset=utf-8" }), {
				requireActor: signedIn(alice),
				store,
			});
			expect(out.status).toBe(204);
		});

		it("refuses a cross-site request", async () => {
			const body = JSON.stringify({ sessionId: res.sessionId, name: "chat_opened" });
			const out = await handleLearningEvent(
				post(body, { "content-type": "application/json", "sec-fetch-site": "cross-site" }),
				{ requireActor: signedIn(alice), store },
			);
			expect(out.status).toBe(403);
			expect(await store.learning_events.listAll({})).toHaveLength(0);
		});

		it("rejects an oversized body", async () => {
			const body = JSON.stringify({
				sessionId: res.sessionId,
				name: "chat_opened",
				pad: "x".repeat(MAX_EVENT_BODY_BYTES),
			});
			expect((await handleLearningEvent(post(body), { requireActor: signedIn(alice), store })).status).toBe(413);
		});

		it("rate limits per family", async () => {
			const body = JSON.stringify({ sessionId: res.sessionId, name: "audio_replayed" });
			for (let i = 0; i < LEARNING_EVENTS_PER_HOUR; i += 1) {
				expect((await handleLearningEvent(post(body), { requireActor: signedIn(alice), store })).status).toBe(204);
			}
			expect((await handleLearningEvent(post(body), { requireActor: signedIn(alice), store })).status).toBe(429);
			expect(await store.learning_events.listAll({})).toHaveLength(LEARNING_EVENTS_PER_HOUR);
		});
	});
});
