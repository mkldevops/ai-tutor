import { beforeEach, describe, expect, it } from "vitest";
import { programmeSteps } from "#/curriculum/programme";
import { responseMsSchema } from "#/domain/types";
import { currentItem } from "#/learning-engine/lesson";
import { createMemoryStore } from "../store/memory-store";
import type { DataStore } from "../store/types";
import {
	clampResponseMs,
	MAX_RESPONSE_MS,
	responseTimeFields,
	templateKeyOrUnknown,
	UNKNOWN_TEMPLATE_KEY,
} from "./attempts";
import { type Actor, createFamilyForUser, createStudent, exportStudentData } from "./family";
import { answerSession, continueSession, type SessionResponse, startSession } from "./learning";

const prefs = { readingSupport: false, theme: "calm" as const };
const [FIRST] = programmeSteps(3).map((s) => s.objectiveCode) as [string];

describe("attempt template key", () => {
	let store: DataStore;
	let alice: Actor;
	let sam: string;
	const deps = () => ({ store });

	beforeEach(async () => {
		store = createMemoryStore();
		alice = await createFamilyForUser(store, "user-alice", "Alice family");
		sam = (await createStudent(store, alice, { displayName: "Sam", yearGroup: 3, preferences: prefs })).id;
	});

	async function firstQuestion(): Promise<SessionResponse> {
		let res = await startSession(deps(), alice, { studentId: sam, objectiveCode: FIRST, kind: "lesson" });
		while (res.view.phase === "instruction") res = await continueSession(deps(), alice, res.sessionId);
		return res;
	}

	it("stores the lesson item's template key on the attempt row and in the export", async () => {
		const res = await firstQuestion();
		const session = await store.learning_sessions.get(res.sessionId);
		const item = session ? currentItem(session.state) : null;
		expect(item?.templateKey).toMatch(new RegExp(`^${FIRST}:`));

		await answerSession(deps(), alice, res.sessionId, item?.answer ?? "");
		const [attempt] = await store.assessment_attempts.listAll({ sessionId: res.sessionId });
		expect(attempt?.templateKey).toBe(item?.templateKey);

		const data = (await exportStudentData(store, alice, sam)) as Record<string, { templateKey?: string }[]>;
		expect(data.assessment_attempts?.[0]?.templateKey).toBe(item?.templateKey);
	});

	it("keeps answering a lesson saved before items had a key, and reads the row as unknown", async () => {
		const res = await firstQuestion();
		const session = await store.learning_sessions.get(res.sessionId);
		if (!session) throw new Error("no session");
		const items = session.state.items.map(({ templateKey: _, ...rest }) => rest);
		await store.learning_sessions.update(session.id, { state: { ...session.state, items } });

		await answerSession(deps(), alice, res.sessionId, "");
		const [attempt] = await store.assessment_attempts.listAll({ sessionId: res.sessionId });
		expect(attempt).toBeDefined();
		expect(attempt).not.toHaveProperty("templateKey");
		expect(templateKeyOrUnknown(attempt as { templateKey?: string | null })).toBe(UNKNOWN_TEMPLATE_KEY);
		expect(templateKeyOrUnknown({ templateKey: null })).toBe(UNKNOWN_TEMPLATE_KEY);
	});

	it("stores the clamped lesson response time, and keeps answers without one valid", async () => {
		const res = await firstQuestion();
		await answerSession(deps(), alice, res.sessionId, "", 4_200.4);
		await answerSession(deps(), alice, res.sessionId, "");
		const [timed, untimed] = await store.assessment_attempts.listAll({ sessionId: res.sessionId });
		expect(timed?.responseMs).toBe(4_200);
		expect(untimed).toBeDefined();
		expect(untimed).not.toHaveProperty("responseMs");
	});
});

describe("response time", () => {
	it("clamps to 0–600000 whole milliseconds", () => {
		expect(clampResponseMs(-5)).toBe(0);
		expect(clampResponseMs(0)).toBe(0);
		expect(clampResponseMs(1_499.5)).toBe(1_500);
		expect(clampResponseMs(MAX_RESPONSE_MS)).toBe(MAX_RESPONSE_MS);
		expect(clampResponseMs(MAX_RESPONSE_MS + 1)).toBe(MAX_RESPONSE_MS);
	});

	it("drops a missing or non-finite time instead of storing it", () => {
		expect(clampResponseMs(undefined)).toBeUndefined();
		expect(clampResponseMs(Number.NaN)).toBeUndefined();
		expect(clampResponseMs(Number.POSITIVE_INFINITY)).toBeUndefined();
		expect(responseTimeFields(undefined)).toEqual({});
		expect(responseTimeFields(Number.NaN)).toEqual({});
		expect(responseTimeFields(42)).toEqual({ responseMs: 42 });
	});

	it("validates as an optional number and never rejects the answer over a bad time", () => {
		expect(responseMsSchema.parse(undefined)).toBeUndefined();
		expect(responseMsSchema.parse(1234.5)).toBe(1234.5);
		expect(responseMsSchema.parse(9_999_999)).toBe(9_999_999);
		expect(responseMsSchema.parse("12")).toBeUndefined();
		expect(responseMsSchema.parse(Number.NaN)).toBeUndefined();
		expect(responseMsSchema.parse(Number.POSITIVE_INFINITY)).toBeUndefined();
	});
});
