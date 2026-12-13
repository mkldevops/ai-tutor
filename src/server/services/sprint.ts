import { randomUUID } from "node:crypto";
import { hasGenerator } from "#/curriculum/generators";
import { programmeSteps } from "#/curriculum/programme";
import { type PublicItem, toPublicItem } from "#/domain/types";
import { gradeResponse } from "#/learning-engine/grading";
import { questionKey } from "#/learning-engine/mastery";
import {
	acceptsAnswer,
	isSprintOver,
	SPRINT_MAX_ITEMS,
	type SprintRun,
	sprintItem,
	sprintRemainingMs,
	sprintScore,
	sprintSteps,
} from "#/learning-engine/sprint";
import { appVersion } from "../app-version";
import type { AttemptRecord, DataStore, StudentRecord } from "../store/types";
import { takeTestSeed } from "../test-seed";
import { itemAttemptFields, responseTimeFields } from "./attempts";
import { AppError } from "./errors";
import { type Actor, audit, requireStudent } from "./family";
import { learningEvent, recordLearningEvent } from "./learning-events";
import { missionTimeBox } from "./mission";

type Deps = { store: DataStore; now?: () => Date };

export type SprintView = {
	runId: string;
	status: "running" | "finished";
	item: PublicItem | null;
	position: number;
	remainingMs: number;
	right: number;
	answered: number;
	best: number;
	previousBest: number;
	last: { correct: boolean } | null;
};

const NOT_READY = "The sprint opens once a step is Secure or Lasting.";
const ENDED = "This sprint has ended. Start a new one from the mission landing.";

export async function sprintCodes(store: DataStore, student: Pick<StudentRecord, "id" | "yearGroup">) {
	const competencies = await store.student_competencies.listAll({ studentId: student.id });
	const statuses = new Map(competencies.map((c) => [c.objectiveCode, c.status]));
	return sprintSteps(programmeSteps(student.yearGroup), statuses, hasGenerator);
}

const bestOf = (student: Pick<StudentRecord, "preferences">) => student.preferences?.sprintBest ?? 0;

function view(
	run: SprintRun,
	attempts: readonly AttemptRecord[],
	codes: readonly string[],
	best: number,
	now: Date,
	last: SprintView["last"] = null,
): SprintView {
	const { right, answered } = sprintScore(attempts);
	const over = isSprintOver(run, now) || answered >= SPRINT_MAX_ITEMS || codes.length === 0;
	const seen = new Set(attempts.map((a) => questionKey(a.prompt, a.expected)));
	return {
		runId: run.runId,
		status: over ? "finished" : "running",
		item: over ? null : toPublicItem(sprintItem(run.seed, answered, codes, seen)),
		position: answered,
		remainingMs: over ? 0 : sprintRemainingMs(run, now),
		right,
		answered,
		best: Math.max(best, right),
		previousBest: run.bestBefore,
		last,
	};
}

async function runAttempts(store: DataStore, student: Pick<StudentRecord, "id">, runId: string) {
	return store.assessment_attempts.list({ studentId: student.id, sessionId: runId }, { limit: SPRINT_MAX_ITEMS });
}

async function requireRun(store: DataStore, actor: Actor, studentId: string, runId: string) {
	const student = await requireStudent(store, actor, studentId);
	const run = student.preferences?.sprint;
	if (!run || run.runId !== runId) throw new AppError("invalid", ENDED);
	return { student, run };
}

async function saveBest(store: DataStore, studentId: string, right: number) {
	const fresh = await store.students.get(studentId);
	if (!fresh || right <= bestOf(fresh)) return;
	await store.students.update(studentId, { preferences: { ...fresh.preferences, sprintBest: right } });
}

export async function startSprint(deps: Deps, actor: Actor, studentId: string): Promise<SprintView> {
	const { store } = deps;
	const now = deps.now?.() ?? new Date();
	const student = await requireStudent(store, actor, studentId);
	const codes = await sprintCodes(store, student);
	if (codes.length === 0) throw new AppError("invalid", NOT_READY);
	if (!(await missionTimeBox(store, student, now)).spent) {
		throw new AppError("invalid", "The sprint opens after today's mission has landed.");
	}
	const open = student.preferences?.sprint;
	if (open && !isSprintOver(open, now)) {
		return view(open, await runAttempts(store, student, open.runId), codes, bestOf(student), now);
	}
	const run: SprintRun = {
		runId: randomUUID().replace(/-/g, ""),
		startedAt: now.toISOString(),
		seed: takeTestSeed() ?? randomUUID(),
		bestBefore: bestOf(student),
		appVersion: appVersion(),
	};
	await store.students.update(student.id, { preferences: { ...student.preferences, sprint: run } });
	await audit(store, actor, "sprint.start", `students/${student.id}`, { runId: run.runId });
	await recordLearningEvent(
		store,
		learningEvent({ familyId: student.familyId, studentId: student.id }, "sprint_started"),
	);
	return view(run, [], codes, bestOf(student), now);
}

export async function getSprint(deps: Deps, actor: Actor, studentId: string, runId: string): Promise<SprintView> {
	const { store } = deps;
	const now = deps.now?.() ?? new Date();
	const { student, run } = await requireRun(store, actor, studentId, runId);
	const [codes, attempts] = await Promise.all([sprintCodes(store, student), runAttempts(store, student, runId)]);
	return view(run, attempts, codes, bestOf(student), now);
}

export async function answerSprint(
	deps: Deps,
	actor: Actor,
	input: { studentId: string; runId: string; position: number; response: string; responseMs?: number },
): Promise<SprintView> {
	const { store } = deps;
	const now = deps.now?.() ?? new Date();
	const { student, run } = await requireRun(store, actor, input.studentId, input.runId);
	const [codes, attempts] = await Promise.all([sprintCodes(store, student), runAttempts(store, student, run.runId)]);
	const current = view(run, attempts, codes, bestOf(student), now);
	if (!acceptsAnswer(run, now) || attempts.length >= SPRINT_MAX_ITEMS || codes.length === 0) {
		return { ...current, status: "finished", item: null, remainingMs: 0 };
	}
	if (input.position !== attempts.length) return current;
	const seen = new Set(attempts.map((a) => questionKey(a.prompt, a.expected)));
	const item = sprintItem(run.seed, attempts.length, codes, seen);
	const { correct } = gradeResponse(item, input.response);
	const attempt = await store.assessment_attempts.create({
		familyId: student.familyId,
		studentId: student.id,
		objectiveCode: item.objectiveCode,
		sessionId: run.runId,
		mode: "sprint",
		...itemAttemptFields(item),
		response: input.response,
		correct,
		hintsUsed: 0,
		...responseTimeFields(input.responseMs),
	});
	const all = [...attempts, attempt];
	await saveBest(store, student.id, sprintScore(all).right);
	return view(run, all, codes, bestOf(student), now, { correct });
}
