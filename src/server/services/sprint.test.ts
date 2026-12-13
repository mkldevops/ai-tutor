import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { programmeSteps } from "#/curriculum/programme";
import { currentItem } from "#/learning-engine/lesson";
import { questionKey } from "#/learning-engine/mastery";
import { SPRINT_GRACE_MS, SPRINT_MS, sprintItem } from "#/learning-engine/sprint";
import { createMemoryStore } from "../store/memory-store";
import type { DataStore } from "../store/types";
import { latestEvidence } from "./evidence";
import { type Actor, createFamilyForUser, createStudent } from "./family";
import {
	answerSession,
	continueSession,
	getStudentProgress,
	recomputeCompetency,
	type SessionResponse,
	startSession,
} from "./learning";
import { getStudentOutcomes } from "./longitudinal";
import { ACTIVITY_ATTEMPT_WINDOW, getMission } from "./mission";
import { setMissionMinutes } from "./pace";
import { placeAt } from "./programme-fixtures";
import { answerSprint, getSprint, type SprintView, sprintCodes, startSprint } from "./sprint";

const START = new Date("2026-12-12T09:00:00.000Z");
const MIN = 60_000;
const prefs = { readingSupport: false, theme: "calm" as const };
const [FIRST, SECOND] = programmeSteps(3).map((s) => s.objectiveCode) as [string, string];

describe("bonus sprint", () => {
	let store: DataStore;
	let alice: Actor;
	let sam: string;
	let clock: Date;
	const deps = () => ({ store, now: () => clock });
	const tickMs = (ms: number) => {
		clock = new Date(clock.getTime() + ms);
		vi.setSystemTime(clock);
	};

	beforeEach(async () => {
		clock = START;
		vi.useFakeTimers({ now: START, toFake: ["Date"] });
		store = createMemoryStore();
		alice = await createFamilyForUser(store, "user-alice", "Alice family");
		sam = (await createStudent(store, alice, { displayName: "Sam", yearGroup: 3, preferences: prefs })).id;
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllEnvs();
	});

	async function land() {
		await placeAt(store, sam, SECOND);
		await setMissionMinutes(store, alice, sam, 5);
		let res: SessionResponse = await startSession(deps(), alice, {
			studentId: sam,
			objectiveCode: SECOND,
			kind: "lesson",
		});
		for (let i = 0; i < 60 && !res.timeUp; i += 1) {
			tickMs(MIN);
			if (res.view.phase === "instruction") {
				res = await continueSession(deps(), alice, res.sessionId);
				continue;
			}
			const session = await store.learning_sessions.get(res.sessionId);
			const item = session ? currentItem(session.state) : null;
			res = await answerSession(deps(), alice, res.sessionId, item?.answer ?? "");
		}
		expect((await getMission(deps(), alice, sam)).reason).toBe("time_up");
	}

	async function expected(view: SprintView) {
		const student = await store.students.get(sam);
		const run = student?.preferences.sprint;
		if (!student || !run) throw new Error("no sprint run");
		const attempts = await store.assessment_attempts.listAll({ sessionId: view.runId });
		const seen = new Set(attempts.map((a) => questionKey(a.prompt, a.expected)));
		return sprintItem(run.seed, view.position, await sprintCodes(store, student), seen).answer;
	}

	const answer = async (view: SprintView, right = true, responseMs?: number) =>
		answerSprint(deps(), alice, {
			studentId: sam,
			runId: view.runId,
			position: view.position,
			response: right ? await expected(view) : "999999",
			...(responseMs === undefined ? {} : { responseMs }),
		});

	it("only opens once a step is Secure or Lasting and after the mission has landed", async () => {
		await expect(startSprint(deps(), alice, sam)).rejects.toThrow("Secure or Lasting");
		expect((await getMission(deps(), alice, sam)).sprint).toEqual({ ready: false, best: 0 });
		await placeAt(store, sam, SECOND);
		expect((await getMission(deps(), alice, sam)).sprint.ready).toBe(true);
		await expect(startSprint(deps(), alice, sam)).rejects.toThrow("after today's mission has landed");
	});

	it("records mission_landed once on the landing and sprint_started only for a new run", async () => {
		await land();
		await getMission(deps(), alice, sam);
		const landed = await store.learning_events.listAll({ studentId: sam, name: "mission_landed" });
		expect(landed).toHaveLength(1);
		expect(landed[0]).toMatchObject({ familyId: alice.familyId, sessionId: null });
		vi.stubEnv("SOURCE_COMMIT", "3014fec");
		await startSprint(deps(), alice, sam);
		await startSprint(deps(), alice, sam);
		expect((await store.students.get(sam))?.preferences.sprint?.appVersion).toBe("3014fec");
		const started = await store.learning_events.listAll({ studentId: sam, name: "sprint_started" });
		expect(started).toHaveLength(1);
		expect(started[0]).toMatchObject({ familyId: alice.familyId, value: null });
	});

	it("serves items from Secure steps and scores right out of answered", async () => {
		await land();
		let view = await startSprint(deps(), alice, sam);
		expect(view).toMatchObject({ status: "running", position: 0, right: 0, answered: 0, remainingMs: SPRINT_MS });
		expect(view.item?.objectiveCode).toBe(FIRST);
		expect(view.item).not.toHaveProperty("answer");

		tickMs(2_000);
		view = await answer(view);
		tickMs(2_000);
		view = await answer(view, false);
		tickMs(2_000);
		view = await answer(view);
		expect(view).toMatchObject({ status: "running", right: 2, answered: 3, best: 2, last: { correct: true } });
		expect(view.remainingMs).toBe(SPRINT_MS - 6_000);

		const attempts = await store.assessment_attempts.listAll({ sessionId: view.runId });
		expect(attempts).toHaveLength(3);
		expect(attempts.every((a) => a.mode === "sprint" && a.hintsUsed === 0 && a.objectiveCode === FIRST)).toBe(true);
		expect(attempts.every((a) => a.templateKey?.startsWith(`${FIRST}:`))).toBe(true);
	});

	it("stores the clamped response time when sent and leaves it out when not", async () => {
		await land();
		let view = await startSprint(deps(), alice, sam);
		view = await answer(view, true, 1_234.6);
		view = await answer(view, false, 9_999_999);
		view = await answer(view);
		const attempts = await store.assessment_attempts.listAll({ sessionId: view.runId });
		expect(attempts.map((a) => a.responseMs)).toEqual([1_235, 600_000, undefined]);
		expect(attempts[2]).not.toHaveProperty("responseMs");
	});

	it("ignores a stale position instead of logging a second answer", async () => {
		await land();
		const view = await startSprint(deps(), alice, sam);
		const after = await answer(view);
		const stale = await answerSprint(deps(), alice, { studentId: sam, runId: view.runId, position: 0, response: "1" });
		expect(stale).toMatchObject({ answered: 1, position: 1 });
		expect(after.position).toBe(1);
	});

	it("checks the time limit on the server: answers after 60 s plus grace are not counted", async () => {
		await land();
		let view = await startSprint(deps(), alice, sam);
		view = await answer(view);
		tickMs(SPRINT_MS + 1_000);
		view = await answer(view);
		expect(view).toMatchObject({ status: "finished", right: 2, answered: 2, item: null, remainingMs: 0 });

		tickMs(SPRINT_GRACE_MS);
		const late = await answerSprint(deps(), alice, {
			studentId: sam,
			runId: view.runId,
			position: view.position,
			response: "1",
		});
		expect(late).toMatchObject({ status: "finished", right: 2, answered: 2 });
		expect(await store.assessment_attempts.listAll({ sessionId: view.runId })).toHaveLength(2);
		expect(await getSprint(deps(), alice, sam, view.runId)).toMatchObject({ status: "finished", right: 2 });
	});

	it("keeps the best sprint score per learner across sprints", async () => {
		await land();
		let first = await startSprint(deps(), alice, sam);
		first = await answer(first);
		first = await answer(first);
		tickMs(SPRINT_MS);
		expect((await store.students.get(sam))?.preferences.sprintBest).toBe(2);

		let second = await startSprint(deps(), alice, sam);
		expect(second.runId).not.toBe(first.runId);
		second = await answer(second);
		tickMs(SPRINT_MS);
		const result = await getSprint(deps(), alice, sam, second.runId);
		expect(result).toMatchObject({ status: "finished", right: 1, best: 2, previousBest: 2 });
		expect((await getMission(deps(), alice, sam)).sprint).toEqual({ ready: true, best: 2 });
		expect((await store.students.get(sam))?.preferences.readingSupport).toBe(false);
		const progress = await getStudentProgress(deps(), alice, sam);
		expect(progress.student.preferences).not.toHaveProperty("sprint");
		expect(progress.student.preferences.sprintBest).toBe(2);
	});

	it("resumes the open sprint rather than starting a second one", async () => {
		await land();
		const view = await startSprint(deps(), alice, sam);
		tickMs(10_000);
		expect((await startSprint(deps(), alice, sam)).runId).toBe(view.runId);
	});

	it("never changes mastery, reviews, misconception stats or the focus streak", async () => {
		await land();
		for (let i = 0; i < 6; i++) {
			await store.assessment_attempts.create({
				familyId: alice.familyId,
				studentId: sam,
				objectiveCode: FIRST,
				sessionId: "secured-lesson",
				mode: "independent",
				itemType: i % 2 ? "numeric" : "multiple_choice",
				prompt: `Question ${i}`,
				expected: String(i),
				response: String(i),
				correct: true,
				hintsUsed: 0,
			});
		}
		await recomputeCompetency(deps(), alice.familyId, sam, FIRST, clock);
		const before = {
			at: clock,
			competencies: await store.student_competencies.listAll({ studentId: sam }),
			events: await store.mastery_events.listAll({ studentId: sam }),
			reviews: await store.revision_schedules.listAll({ studentId: sam }),
			mission: await getMission(deps(), alice, sam),
			progress: (await getStudentProgress(deps(), alice, sam)).objectives,
			outcomes: await getStudentOutcomes(deps(), alice, sam),
		};
		expect(before.competencies.find((c) => c.objectiveCode === FIRST)?.status).toBe("secure");
		expect(before.reviews.some((r) => r.objectiveCode === FIRST && r.status === "pending")).toBe(true);
		let view = await startSprint(deps(), alice, sam);
		for (let i = 0; i < 8; i++) {
			tickMs(1_000);
			view = await answer(view, i % 4 !== 3);
		}
		await recomputeCompetency(deps(), alice.familyId, sam, FIRST, clock);
		const after = await getMission(deps(), alice, sam);
		const strip = <T extends { updatedAt: string }>(rows: T[]) => rows.map(({ updatedAt: _, ...r }) => r);
		expect(strip(await store.student_competencies.listAll({ studentId: sam }))).toEqual(strip(before.competencies));
		expect(await store.mastery_events.listAll({ studentId: sam })).toEqual(before.events);
		expect(await store.revision_schedules.listAll({ studentId: sam })).toEqual(before.reviews);
		const then = { store, now: () => before.at };
		expect((await getStudentProgress(then, alice, sam)).objectives).toEqual(before.progress);
		expect(await getStudentOutcomes(then, alice, sam)).toEqual(before.outcomes);
		expect(after.bestStreakToday).toBe(before.mission.bestStreakToday);
		expect(after.focusDays).toEqual(before.mission.focusDays);
		expect(after.timeBox.activeMs).toBe(before.mission.timeBox.activeMs);
		expect(after.today).toEqual(before.mission.today);
	});

	it("keeps course answers in the activity window however many sprint rows follow", async () => {
		await land();
		const before = { at: clock, mission: await getMission(deps(), alice, sam) };
		for (let i = 0; i < ACTIVITY_ATTEMPT_WINDOW + 50; i++) {
			tickMs(500);
			await store.assessment_attempts.create({
				familyId: alice.familyId,
				studentId: sam,
				objectiveCode: FIRST,
				sessionId: `sprint-run-${Math.floor(i / 20)}`,
				mode: "sprint",
				itemType: "numeric",
				prompt: `Sprint ${i}`,
				expected: "1",
				response: "1",
				correct: true,
				hintsUsed: 0,
			});
		}
		const after = await getMission({ store, now: () => before.at }, alice, sam);
		expect(after.reason).toBe("time_up");
		expect(after.timeBox).toEqual(before.mission.timeBox);
		expect(after.focusDays).toEqual(before.mission.focusDays);
		expect(after.bestStreakToday).toBe(before.mission.bestStreakToday);
		const all = await store.assessment_attempts.listAll({ studentId: sam });
		const course = all.filter((a) => a.mode !== "sprint");
		expect(course.length).toBeGreaterThan(2);
		expect(await latestEvidence(store, { studentId: sam }, ACTIVITY_ATTEMPT_WINDOW)).toEqual({
			rows: course,
			truncated: false,
		});
		const window = await latestEvidence(store, { studentId: sam }, 2);
		expect(window).toEqual({ rows: course.slice(-2), truncated: true });
	});

	it("refuses another family's learner and an unknown run", async () => {
		await land();
		const bob = await createFamilyForUser(store, "user-bob", "Bob family");
		await expect(startSprint(deps(), bob, sam)).rejects.toThrow();
		await expect(getSprint(deps(), alice, sam, "nope")).rejects.toThrow("sprint has ended");
	});
});
