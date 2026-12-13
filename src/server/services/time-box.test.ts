import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { programmeSteps } from "#/curriculum/programme";
import { currentItem } from "#/learning-engine/lesson";
import { createMemoryStore } from "../store/memory-store";
import type { DataStore } from "../store/types";
import { type Actor, createFamilyForUser, createStudent } from "./family";
import {
	answerSession,
	continueSession,
	getSession,
	hintSession,
	type SessionResponse,
	startSession,
} from "./learning";
import { courseAnswers, focusWeek, getMission, missionEvents } from "./mission";
import { setMissionMinutes } from "./pace";
import { programmeSettingsOf } from "./programme-settings";

const START = new Date("2026-12-12T09:00:00.000Z");
const MIN = 60_000;
const prefs = { readingSupport: false, theme: "calm" as const };
const [FIRST] = programmeSteps(3).map((s) => s.objectiveCode) as [string];

describe("mission time box", () => {
	let store: DataStore;
	let alice: Actor;
	let sam: string;
	let clock: Date;
	const deps = () => ({ store, now: () => clock });
	const tick = (minutes: number) => {
		clock = new Date(clock.getTime() + minutes * MIN);
		vi.setSystemTime(clock);
	};

	beforeEach(async () => {
		clock = START;
		vi.useFakeTimers({ now: START, toFake: ["Date"] });
		store = createMemoryStore();
		alice = await createFamilyForUser(store, "user-alice", "Alice family");
		sam = (await createStudent(store, alice, { displayName: "Sam", yearGroup: 3, preferences: prefs })).id;
	});

	afterEach(() => vi.useRealTimers());

	async function answerUntilTimeUp(stepMinutes: number) {
		let res: SessionResponse = await startSession(deps(), alice, {
			studentId: sam,
			objectiveCode: FIRST,
			kind: "lesson",
		});
		for (let i = 0; i < 60 && !res.timeUp; i += 1) {
			tick(stepMinutes);
			if (res.view.phase === "instruction") {
				res = await continueSession(deps(), alice, res.sessionId);
				continue;
			}
			const session = await store.learning_sessions.get(res.sessionId);
			const item = session ? currentItem(session.state) : null;
			res = await answerSession(deps(), alice, res.sessionId, item?.answer ?? "");
			if (res.view.phase === "complete") throw new Error("lesson finished before the time box");
		}
		return res;
	}

	it("defaults to 15 minutes and lets the parent change it, with an audit entry", async () => {
		const student = await store.students.get(sam);
		expect(programmeSettingsOf(student as NonNullable<typeof student>).missionMinutes).toBe(15);
		await setMissionMinutes(store, alice, sam, 10);
		const updated = await store.students.get(sam);
		expect(updated?.programme?.missionMinutes).toBe(10);
		const logs = await store.audit_logs.list({ familyId: alice.familyId });
		expect(logs.find((l) => l.action === "programme.mission_minutes")?.detail).toEqual({ from: 15, to: 10 });
		await expect(setMissionMinutes(store, alice, sam, 3)).rejects.toThrow();
		await expect(setMissionMinutes(store, alice, sam, 61)).rejects.toThrow();
	});

	it("ends after the current item, keeps the session open and lands the mission", async () => {
		await setMissionMinutes(store, alice, sam, 5);
		const res = await answerUntilTimeUp(1);
		expect(res.timeUp).toBe(true);
		expect(res.view.phase).not.toBe("complete");
		const stored = await store.learning_sessions.get(res.sessionId);
		expect(stored?.completedAt).toBeNull();

		tick(1);
		await expect(answerSession(deps(), alice, res.sessionId, "1")).rejects.toMatchObject({ code: "time_up" });
		expect((await getSession(deps(), alice, res.sessionId)).timeUp).toBe(true);

		const mission = await getMission(deps(), alice, sam);
		expect(mission).toMatchObject({
			reason: "time_up",
			objective: null,
			moves: [],
			timeBox: { limitMinutes: 5, spent: true, reason: "active" },
			today: [{ code: FIRST, kind: "lesson", finished: false }],
		});
	});

	async function step(res: SessionResponse) {
		if (res.view.phase === "instruction") return continueSession(deps(), alice, res.sessionId);
		const session = await store.learning_sessions.get(res.sessionId);
		const item = session ? currentItem(session.state) : null;
		return answerSession(deps(), alice, res.sessionId, item?.answer ?? "");
	}

	async function workUntilLimitIsNear() {
		await setMissionMinutes(store, alice, sam, 5);
		let res = await startSession(deps(), alice, { studentId: sam, objectiveCode: FIRST, kind: "lesson" });
		let answered = false;
		for (let i = 0; i < 60 && (!answered || (res.timeLeftMs ?? Number.POSITIVE_INFINITY) > 2 * MIN); i += 1) {
			tick(1);
			answered = res.view.phase !== "instruction";
			res = await step(res);
		}
		expect(res.timeUp).toBe(false);
		expect(res.view.item).not.toBeNull();
		return res;
	}

	const attemptsOf = async (sessionId: string) => (await store.assessment_attempts.listAll({ sessionId })).length;

	it("accepts the answer to the item shown before the limit within the grace, then lands", async () => {
		const shown = await workUntilLimitIsNear();
		const before = await attemptsOf(shown.sessionId);
		tick((shown.timeLeftMs as number) / MIN + 1);
		const during = await getSession(deps(), alice, shown.sessionId);
		expect(during).toMatchObject({ timeUp: true, timeLeftMs: 0, answerLeftMs: MIN });
		const res = await step(shown);
		expect(res).toMatchObject({ timeUp: true, answerLeftMs: null });
		expect(await attemptsOf(shown.sessionId)).toBe(before + 1);
		tick(0.1);
		await expect(answerSession(deps(), alice, res.sessionId, "1")).rejects.toMatchObject({ code: "time_up" });
	});

	it("still accepts that answer after a hint opened past the limit", async () => {
		const shown = await workUntilLimitIsNear();
		tick((shown.timeLeftMs as number) / MIN + 0.5);
		await hintSession(deps(), alice, shown.sessionId);
		tick(0.5);
		const res = await step(shown);
		expect(res).toMatchObject({ timeUp: true });
	});

	it("refuses an answer once the grace has run out, without recording it", async () => {
		const shown = await workUntilLimitIsNear();
		const before = await attemptsOf(shown.sessionId);
		tick((shown.timeLeftMs as number) / MIN + 2.05);
		await expect(step(shown)).rejects.toMatchObject({ code: "time_up" });
		expect(await attemptsOf(shown.sessionId)).toBe(before);
	});

	it("lands on the answer that passes the limit even when the store stamps rows a little later", async () => {
		store = createMemoryStore(() => new Date(clock.getTime() + 800));
		alice = await createFamilyForUser(store, "user-skew", "Skew family");
		sam = (await createStudent(store, alice, { displayName: "Kit", yearGroup: 3, preferences: prefs })).id;
		await setMissionMinutes(store, alice, sam, 5);
		const res = await answerUntilTimeUp(1);
		expect(res.timeUp).toBe(true);
		expect(res.view.phase).not.toBe("complete");
	});

	it("does not count long pauses as work but closes on wall time", async () => {
		const res = await answerUntilTimeUp(6);
		expect(res.timeUp).toBe(true);
		const mission = await getMission(deps(), alice, sam);
		expect(mission.timeBox.reason).toBe("wall");
		expect(mission.timeBox.activeMs).toBeLessThan(15 * MIN);
	});

	it("opens again the next day with the open session to resume", async () => {
		await setMissionMinutes(store, alice, sam, 5);
		const res = await answerUntilTimeUp(1);
		tick(24 * 60);
		const mission = await getMission(deps(), alice, sam);
		expect(mission).toMatchObject({ reason: "continue", sessionId: res.sessionId, timeBox: { spent: false } });
		expect(mission.moves[0]).toMatchObject({ code: FIRST, kind: "lesson" });
	});
});

describe("missionEvents", () => {
	const session = (id: string, kind: "lesson" | "review" | "extra", at: string) => ({
		id,
		kind,
		createdAt: at,
		updatedAt: at,
		completedAt: null,
	});

	it("leaves extra practice out of the time box", () => {
		const events = missionEvents(
			[session("a", "lesson", "2026-12-12T09:00:00.000Z"), session("x", "extra", "2026-12-12T09:30:00.000Z")],
			[
				{ sessionId: "a", createdAt: "2026-12-12T09:01:00.000Z" },
				{ sessionId: "x", createdAt: "2026-12-12T09:31:00.000Z" },
			],
		);
		expect(events.sort()).toEqual(["2026-12-12T09:00:00.000Z", "2026-12-12T09:00:00.000Z", "2026-12-12T09:01:00.000Z"]);
	});
});

describe("focusWeek", () => {
	it("marks the last seven UTC days with at least one answered course item", () => {
		const sessions = [
			{ id: "a", kind: "lesson" as const, createdAt: "", updatedAt: "", completedAt: null },
			{ id: "x", kind: "extra" as const, createdAt: "", updatedAt: "", completedAt: null },
		];
		const answers = courseAnswers(sessions, [
			{ sessionId: "a", createdAt: "2026-12-12T08:00:00.000Z" },
			{ sessionId: "a", createdAt: "2026-12-09T08:00:00.000Z" },
			{ sessionId: "x", createdAt: "2026-12-10T08:00:00.000Z" },
			{ sessionId: "a", createdAt: "2026-12-01T08:00:00.000Z" },
		]);
		const week = focusWeek(answers, START);
		expect(week.map((d) => [d.date, d.label, d.focused, d.today])).toEqual([
			["2026-12-06", "Sun", false, false],
			["2026-12-07", "Mon", false, false],
			["2026-12-08", "Tue", false, false],
			["2026-12-09", "Wed", true, false],
			["2026-12-10", "Thu", false, false],
			["2026-12-11", "Fri", false, false],
			["2026-12-12", "Sat", true, true],
		]);
	});

	it("counts a day that ended on the time box with no completed session", async () => {
		const store = createMemoryStore();
		vi.useFakeTimers({ now: START, toFake: ["Date"] });
		try {
			const actor = await createFamilyForUser(store, "user-focus", "Focus family");
			const studentId = (await createStudent(store, actor, { displayName: "Ada", yearGroup: 3, preferences: prefs }))
				.id;
			const deps = { store, now: () => new Date() };
			let res = await startSession(deps, actor, { studentId, objectiveCode: FIRST, kind: "lesson" });
			while (res.view.phase === "instruction") res = await continueSession(deps, actor, res.sessionId);
			const session = await store.learning_sessions.get(res.sessionId);
			const item = session ? currentItem(session.state) : null;
			await answerSession(deps, actor, res.sessionId, item?.answer ?? "");
			const mission = await getMission(deps, actor, studentId);
			expect(mission.focusDays.at(-1)).toMatchObject({ date: "2026-12-12", focused: true });
			expect(mission.today.every((t) => !t.finished)).toBe(true);
		} finally {
			vi.useRealTimers();
		}
	});
});
