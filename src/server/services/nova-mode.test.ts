import { beforeEach, describe, expect, it } from "vitest";
import { currentItem } from "#/learning-engine/lesson";
import { createMemoryStore } from "../store/memory-store";
import type { DataStore } from "../store/types";
import { AppError } from "./errors";
import { type Actor, createFamilyForUser, createStudent, setNovaMode, setStudentVoice } from "./family";
import {
	answerSession,
	continueSession,
	getSession,
	hintSession,
	type SessionResponse,
	startSession,
} from "./learning";
import { getMission } from "./mission";
import { placeAt } from "./programme-fixtures";

const prefs = { readingSupport: true, theme: "bright" as const };

describe("Nova mode", () => {
	let store: DataStore;
	let alice: Actor;
	let bob: Actor;
	let sam: string;

	beforeEach(async () => {
		store = createMemoryStore();
		alice = await createFamilyForUser(store, "user-alice", "Alice family");
		bob = await createFamilyForUser(store, "user-bob", "Bob family");
		sam = (await createStudent(store, alice, { displayName: "Sam", yearGroup: 3, preferences: prefs })).id;
	});

	it("is Coach by default and reaches the mission and the lesson once set to Quiet", async () => {
		await placeAt(store, sam, "MA-Y3-AS-MENTAL");
		expect((await getMission({ store }, alice, sam)).novaMode).toBe("coach");
		const started = await startSession({ store }, alice, {
			studentId: sam,
			objectiveCode: "MA-Y3-AS-MENTAL",
			kind: "lesson",
		});
		expect(started.novaMode).toBe("coach");

		await setNovaMode(store, alice, sam, "quiet");
		expect((await getMission({ store }, alice, sam)).novaMode).toBe("quiet");
		expect((await getSession({ store }, alice, started.sessionId)).novaMode).toBe("quiet");
	});

	it("keeps the other preferences and writes an audit entry", async () => {
		await setStudentVoice(store, alice, sam, true);
		await setNovaMode(store, alice, sam, "quiet");
		expect((await store.students.get(sam))?.preferences).toEqual({
			...prefs,
			voice: true,
			narration: true,
			novaMode: "quiet",
		});
		const logs = await store.audit_logs.list({ action: "student.nova_mode" });
		expect(logs).toHaveLength(1);
		expect(logs[0]?.detail).toEqual({ mode: "quiet" });
	});

	it("refuses another family", async () => {
		await expect(setNovaMode(store, bob, sam, "quiet")).rejects.toBeInstanceOf(AppError);
		expect((await store.students.get(sam))?.preferences.novaMode).toBeUndefined();
	});
});

describe("focus streak", () => {
	let store: DataStore;
	let alice: Actor;
	let sam: string;

	beforeEach(async () => {
		store = createMemoryStore();
		alice = await createFamilyForUser(store, "user-alice", "Alice family");
		sam = (await createStudent(store, alice, { displayName: "Sam", yearGroup: 3, preferences: prefs })).id;
		await placeAt(store, sam, "MA-Y3-AS-MENTAL");
	});

	async function answerRight(res: SessionResponse) {
		const session = await store.learning_sessions.get(res.sessionId);
		const item = currentItem(session?.state as NonNullable<typeof session>["state"]);
		return answerSession({ store }, alice, res.sessionId, item?.answer ?? "");
	}

	async function toGuided() {
		let res = await startSession({ store }, alice, {
			studentId: sam,
			objectiveCode: "MA-Y3-AS-MENTAL",
			kind: "lesson",
		});
		while (res.view.phase !== "guided") {
			res =
				res.view.phase === "instruction"
					? await continueSession({ store }, alice, res.sessionId)
					: await answerRight(res);
		}
		return res;
	}

	it("counts guided answers, drops on a hint and shows the day's best on the landing", async () => {
		let res = await toGuided();
		expect(res.streak).toEqual({ current: 0, best: 0 });
		res = await answerRight(res);
		res = await answerRight(res);
		expect(res.streak).toEqual({ current: 2, best: 2 });

		res = await hintSession({ store }, alice, res.sessionId);
		expect(res.streak).toEqual({ current: 0, best: 2 });
		expect((await getSession({ store }, alice, res.sessionId)).streak.current).toBe(0);

		res = await answerRight(res);
		expect(res.streak).toEqual({ current: 0, best: 2 });
		res = await answerRight(res);
		expect(res.streak.current).toBe(1);
		expect((await getMission({ store }, alice, sam)).bestStreakToday).toBe(2);
	});

	it("resets on a wrong answer", async () => {
		let res = await answerRight(await toGuided());
		expect(res.streak.current).toBe(1);
		res = await answerSession({ store }, alice, res.sessionId, "999999");
		expect(res.streak).toEqual({ current: 0, best: 1 });
	});
});
