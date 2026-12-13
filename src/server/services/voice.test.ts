import { beforeEach, describe, expect, it } from "vitest";
import { createMemoryStore } from "../store/memory-store";
import type { DataStore } from "../store/types";
import { AppError } from "./errors";
import { type Actor, createFamilyForUser, createStudent, setStudentNarration, setStudentVoice } from "./family";
import { getSession, startSession } from "./learning";
import { placeAt } from "./programme-fixtures";

const prefs = { readingSupport: true, theme: "bright" as const };

describe("voice pilot preference", () => {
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

	it("is off by default and reaches the lesson once switched on", async () => {
		await placeAt(store, sam, "MA-Y3-AS-MENTAL");
		const started = await startSession({ store }, alice, {
			studentId: sam,
			objectiveCode: "MA-Y3-AS-MENTAL",
			kind: "lesson",
		});
		expect(started.voice).toBe(false);

		await setStudentVoice(store, alice, sam, true);
		expect((await getSession({ store }, alice, started.sessionId)).voice).toBe(true);
	});

	it("keeps the other preferences and writes an audit entry", async () => {
		await setStudentVoice(store, alice, sam, true);
		const student = await store.students.get(sam);
		expect(student?.preferences).toEqual({ ...prefs, narration: true, voice: true });
		const logs = await store.audit_logs.list({ action: "student.voice" });
		expect(logs).toHaveLength(1);
		expect(logs[0]?.detail).toEqual({ enabled: true });
	});

	it("refuses another family", async () => {
		await expect(setStudentVoice(store, bob, sam, true)).rejects.toBeInstanceOf(AppError);
		expect((await store.students.get(sam))?.preferences.voice).toBeUndefined();
	});
});

describe("lesson narration preference", () => {
	let store: DataStore;
	let alice: Actor;
	let sam: string;

	beforeEach(async () => {
		store = createMemoryStore();
		alice = await createFamilyForUser(store, "user-alice", "Alice family");
		sam = (await createStudent(store, alice, { displayName: "Sam", yearGroup: 3, preferences: prefs })).id;
		await placeAt(store, sam, "MA-Y3-AS-MENTAL");
	});

	const start = () =>
		startSession({ store }, alice, { studentId: sam, objectiveCode: "MA-Y3-AS-MENTAL", kind: "lesson" });

	it("reads lessons aloud by default while spoken answers stay off", async () => {
		const started = await start();
		expect(started.narration).toBe(true);
		expect(started.voice).toBe(false);
	});

	it("stays quiet once a parent turns narration off, and logs it", async () => {
		const started = await start();
		await setStudentNarration(store, alice, sam, false);
		expect((await getSession({ store }, alice, started.sessionId)).narration).toBe(false);
		const logs = await store.audit_logs.list({ action: "student.narration" });
		expect(logs[0]?.detail).toEqual({ enabled: false });
	});

	it("keeps narration on when spoken answers are switched on then off", async () => {
		await setStudentVoice(store, alice, sam, true);
		await setStudentVoice(store, alice, sam, false);
		const started = await start();
		expect(started.narration).toBe(true);
		expect(started.voice).toBe(false);
	});

	it("respects an earlier explicit voice switch-off", async () => {
		await store.students.update(sam, { preferences: { ...prefs, voice: false } });
		expect((await start()).narration).toBe(false);
	});
});
