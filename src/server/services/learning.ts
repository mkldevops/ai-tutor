import { randomUUID } from "node:crypto";
import { getObjective, getPrerequisiteCodes, LESSON_OBJECTIVES_BY_YEAR } from "#/curriculum/england-nc";
import { hasGenerator } from "#/curriculum/generators";
import { TIME_UP_MESSAGE } from "#/domain/mission-time";
import {
	type CompetencyStatus,
	type Confidence,
	type ConfidenceMoment,
	type NovaMode,
	narrationOn,
	novaModeOf,
	type SessionKind,
} from "#/domain/types";
import { type FocusStreak, focusStreak } from "#/learning-engine/focus-streak";
import {
	continueToPractice,
	currentItem,
	type Feedback,
	LessonError,
	type LessonState,
	type LessonView,
	requestHint,
	startLesson,
	submitAnswer,
	viewLesson,
} from "#/learning-engine/lesson";
import {
	DEFAULT_POLICY,
	evaluateMastery,
	type MasteryPolicy,
	type ReviewOutcome,
	summariseSessions,
} from "#/learning-engine/mastery";
import { isActiveMission, type Mission } from "#/learning-engine/mission";
import { countFailedAssessments } from "#/learning-engine/programme";
import { nextReviewDate } from "#/learning-engine/scheduling";
import { evidenceAttempts } from "#/learning-engine/sprint";
import { type AnswerWindow, answerWindow } from "#/learning-engine/time-box";
import { appVersion, versionOf } from "../app-version";
import type { CompetencyRecord, DataStore, LearningSessionRecord } from "../store/types";
import { takeTestSeed } from "../test-seed";
import { itemAttemptFields, responseTimeFields } from "./attempts";
import { AppError, notFound } from "./errors";
import { latestEvidence } from "./evidence";
import { type Actor, audit, requireStudent } from "./family";
import { objectiveHistory } from "./history";
import { type FeelingToday, missionFeelingToday, recordLearningEvent, sessionEvent } from "./learning-events";
import { isExpiredSession, isReachedStep, missionActivity, missionFor } from "./mission";
import { learningOutcomes } from "./outcomes";
import { programmeSettingsOf } from "./programme-settings";

export { isExpiredSession };

export type SessionResponse = {
	sessionId: string;
	studentId: string;
	objective: { code: string; title: string; statement: string; yearGroup: number };
	view: LessonView;
	feedback: Feedback | null;
	hint: string | null;
	result: { status: CompetencyStatus; reasons: string[]; nextReviewAt: string | null } | null;
	confidence: Confidence;
	voice: boolean;
	novaMode: NovaMode;
	streak: FocusStreak;
	timeUp: boolean;
	timeLeftMs: number | null;
	answerLeftMs: number | null;
	feeling: FeelingToday;
	narration: boolean;
};

type Activity = { events: readonly string[]; answers: readonly string[] };

const OPEN_WINDOW: AnswerWindow = { timeUp: false, open: true, timeLeftMs: null, answerLeftMs: null };

type Deps = { store: DataStore; now?: () => Date; policy?: MasteryPolicy };

export function allowedObjectives(yearGroup: 3 | 5): string[] {
	return LESSON_OBJECTIVES_BY_YEAR[yearGroup];
}

export function printableObjectives(yearGroup: 3 | 5): string[] {
	const codes = allowedObjectives(yearGroup).flatMap((code) => [code, ...getPrerequisiteCodes(code)]);
	return [...new Set(codes)].filter((code) => hasGenerator(code) && getObjective(code)?.subject === "maths");
}

async function requireSession(store: DataStore, actor: Actor, sessionId: string) {
	const session = await store.learning_sessions.get(sessionId);
	if (!session || session.familyId !== actor.familyId) throw notFound("Session");
	return session;
}

async function requireOpenSession(store: DataStore, actor: Actor, sessionId: string, now: Date) {
	const session = await requireSession(store, actor, sessionId);
	if (isExpiredSession(session, now)) {
		throw new AppError("invalid", "This mission has expired. Start a new one.");
	}
	return session;
}

async function respond(
	store: DataStore,
	session: LearningSessionRecord,
	now: Date,
	extra: Partial<Pick<SessionResponse, "feedback" | "hint">> = {},
	known?: Activity,
): Promise<SessionResponse> {
	const objective = getObjective(session.objectiveCode);
	if (!objective) throw notFound("Objective");
	let result: SessionResponse["result"] = null;
	if (session.phase === "complete") {
		const comp = await getCompetency(store, session.studentId, session.objectiveCode);
		const [review] = await store.revision_schedules.list({
			studentId: session.studentId,
			objectiveCode: session.objectiveCode,
			status: "pending",
		});
		result = comp ? { status: comp.status, reasons: comp.reasons, nextReviewAt: review?.dueAt ?? null } : null;
	}
	const student = await store.students.get(session.studentId);
	const clock =
		known && student
			? missionWindow(known, now, programmeSettingsOf(student).missionMinutes)
			: await missionTimeFor(store, session, now);
	return {
		sessionId: session.id,
		studentId: session.studentId,
		objective: {
			code: objective.code,
			title: objective.title,
			statement: objective.statement,
			yearGroup: objective.yearGroup,
		},
		view: viewLesson(session.state),
		feedback: extra.feedback ?? null,
		hint: extra.hint ?? null,
		result,
		confidence: session.confidence ?? {},
		voice: student?.preferences?.voice === true,
		novaMode: novaModeOf(student?.preferences),
		streak: focusStreak(session.state.log, session.state.hintsShown),
		timeUp: clock.timeUp,
		timeLeftMs: clock.timeLeftMs,
		answerLeftMs: clock.answerLeftMs,
		feeling:
			session.kind === "extra" && session.phase === "complete"
				? await missionFeelingToday(store, session.studentId, now)
				: { ask: false, value: null },
		narration: narrationOn(student?.preferences),
	};
}

async function getCompetency(store: DataStore, studentId: string, objectiveCode: string) {
	const [comp] = await store.student_competencies.list({ studentId, objectiveCode }, { limit: 1 });
	return comp ?? null;
}

function missionWindow(activity: Activity, now: Date, limitMinutes: number): AnswerWindow {
	const latest = Math.max(now.getTime(), ...activity.events.map(Date.parse).filter(Number.isFinite));
	return answerWindow(activity.events, activity.answers, new Date(latest), limitMinutes);
}

export async function missionTimeFor(
	store: DataStore,
	session: Pick<LearningSessionRecord, "kind" | "phase" | "studentId">,
	now: Date,
): Promise<AnswerWindow> {
	if (session.kind === "extra" || session.phase === "complete") return OPEN_WINDOW;
	const student = await store.students.get(session.studentId);
	if (!student) return OPEN_WINDOW;
	return missionWindow(await missionActivity(store, student.id), now, programmeSettingsOf(student).missionMinutes);
}

async function requireTimeLeft(
	store: DataStore,
	session: LearningSessionRecord,
	now: Date,
): Promise<Activity | undefined> {
	if (session.kind === "extra") return undefined;
	const student = await store.students.get(session.studentId);
	if (!student) throw notFound("Student");
	const { events, answers } = await missionActivity(store, student.id);
	if (!missionWindow({ events, answers }, now, programmeSettingsOf(student).missionMinutes).open) {
		throw new AppError("time_up", TIME_UP_MESSAGE);
	}
	return { events, answers };
}

function offProgrammeMessage(kind: SessionKind, reason: Mission["reason"]): string {
	if (kind === "extra") return "Extra practice is only open on steps you have reached.";
	if (reason === "time_up") return TIME_UP_MESSAGE;
	if (reason === "done_for_today") return "Today's new step is done. The next one opens tomorrow.";
	return "Nova has a different mission ready for today.";
}

export async function startSession(
	deps: Deps,
	actor: Actor,
	input: { studentId: string; objectiveCode: string; kind: SessionKind },
): Promise<SessionResponse> {
	const { store } = deps;
	const now = deps.now?.() ?? new Date();
	const student = await requireStudent(store, actor, input.studentId);
	if (!allowedObjectives(student.yearGroup).includes(input.objectiveCode)) {
		throw new AppError("invalid", "Objective not available for this student's year group");
	}
	if (input.kind !== "extra" && programmeSettingsOf(student).paused) {
		throw new AppError("paused", "The course is paused for now. Extra practice is still open.");
	}
	const open = (
		await store.learning_sessions.listAll({
			studentId: student.id,
			objectiveCode: input.objectiveCode,
			completedAt: null,
		})
	)
		.filter((s) => s.kind === input.kind && !isExpiredSession(s, now))
		.at(-1);
	if (open) return respond(store, open, now);

	const { mission, position } = await missionFor(store, student, now);
	const onProgramme =
		input.kind === "extra"
			? isReachedStep(position, input.objectiveCode)
			: isActiveMission(mission) && mission.objectiveCode === input.objectiveCode && mission.sessionKind === input.kind;
	if (!onProgramme) {
		await audit(store, actor, "session.off_programme", `students/${student.id}`, {
			objectiveCode: input.objectiveCode,
			kind: input.kind,
			mission: isActiveMission(mission) ? { objectiveCode: mission.objectiveCode, kind: mission.sessionKind } : null,
		});
		throw new AppError("off_programme", offProgrammeMessage(input.kind, mission.reason));
	}

	const prerequisiteCodes = getPrerequisiteCodes(input.objectiveCode);
	const reteach =
		input.kind === "lesson" && prerequisiteCodes.length > 0
			? (await failedAssessmentsOn(
					store,
					{ studentId: student.id, familyId: student.familyId },
					input.objectiveCode,
					deps.policy ?? DEFAULT_POLICY,
				)) >= RETEACH_AFTER_FAILED_CHECKS
			: false;
	const state = startLesson({
		kind: input.kind,
		objectiveCode: input.objectiveCode,
		prerequisiteCodes,
		seed: takeTestSeed() ?? randomUUID(),
		...(reteach ? { reteachPrerequisites: prerequisiteCodes } : {}),
	});
	const session = await store.learning_sessions.create({
		familyId: actor.familyId,
		studentId: student.id,
		objectiveCode: input.objectiveCode,
		kind: input.kind,
		phase: state.phase,
		state,
		completedAt: null,
		appVersion: appVersion(),
	});
	await audit(store, actor, "session.start", `learning_sessions/${session.id}`, { kind: input.kind });
	return respond(store, session, now);
}

export const RETEACH_AFTER_FAILED_CHECKS = 2;

export async function failedAssessmentsOn(
	store: DataStore,
	scope: { studentId: string; familyId: string },
	objectiveCode: string,
	policy: MasteryPolicy,
): Promise<number> {
	const [sessions, attempts] = await Promise.all([
		store.learning_sessions.listAll({ ...scope, objectiveCode }),
		store.assessment_attempts.listAll({ ...scope, objectiveCode }),
	]);
	const completed = new Set(sessions.filter((s) => s.completedAt !== null).map((s) => s.id));
	return countFailedAssessments(
		summariseSessions(evidenceAttempts(attempts).filter((a) => completed.has(a.sessionId))),
		policy,
	);
}

export async function getSession(deps: Deps, actor: Actor, sessionId: string) {
	return respond(deps.store, await requireSession(deps.store, actor, sessionId), deps.now?.() ?? new Date());
}

function wrapLesson<T>(fn: () => T): T {
	try {
		return fn();
	} catch (e) {
		if (e instanceof LessonError) throw new AppError("invalid", e.message);
		throw e;
	}
}

async function saveState(store: DataStore, session: LearningSessionRecord, state: LessonState, now: Date) {
	return store.learning_sessions.update(session.id, {
		state,
		phase: state.phase,
		completedAt: state.phase === "complete" ? now.toISOString() : null,
	});
}

export async function continueSession(deps: Deps, actor: Actor, sessionId: string) {
	const now = deps.now?.() ?? new Date();
	const session = await requireOpenSession(deps.store, actor, sessionId, now);
	const state = wrapLesson(() => continueToPractice(session.state));
	return respond(deps.store, await saveState(deps.store, session, state, now), now);
}

export async function hintSession(deps: Deps, actor: Actor, sessionId: string) {
	const now = deps.now?.() ?? new Date();
	const session = await requireOpenSession(deps.store, actor, sessionId, now);
	const { state, hint } = wrapLesson(() => requestHint(session.state));
	const saved = await saveState(deps.store, session, state, now);
	await recordLearningEvent(deps.store, sessionEvent(saved, "hint_opened", { item: currentItem(state) }));
	return respond(deps.store, saved, now, { hint });
}

export async function answerSession(
	deps: Deps,
	actor: Actor,
	sessionId: string,
	response: string,
	responseMs?: number,
) {
	const { store } = deps;
	const now = deps.now?.() ?? new Date();
	const session = await requireOpenSession(store, actor, sessionId, now);
	const activity = await requireTimeLeft(store, session, now);
	const item = currentItem(session.state);
	const { state, entry, feedback } = wrapLesson(() => submitAnswer(session.state, response));
	if (!item) throw new AppError("invalid", "No question is waiting for an answer.");
	const attempt = await store.assessment_attempts.create({
		familyId: session.familyId,
		studentId: session.studentId,
		objectiveCode: entry.objectiveCode,
		sessionId: session.id,
		mode: entry.mode,
		...itemAttemptFields(item),
		response,
		correct: entry.correct,
		hintsUsed: entry.hintsUsed,
		...responseTimeFields(responseMs),
	});
	const saved = await saveState(store, session, state, now);
	if (state.phase === "complete" && session.kind !== "extra") {
		if (session.kind === "review") {
			const pending = await store.revision_schedules.list({
				studentId: session.studentId,
				objectiveCode: session.objectiveCode,
				status: "pending",
			});
			for (const p of pending) await store.revision_schedules.update(p.id, { status: "done" });
		}
		await recomputeCompetency(deps, session.familyId, session.studentId, session.objectiveCode, now);
	}
	const answeredAt = [now.toISOString(), attempt.createdAt];
	return respond(
		store,
		saved,
		now,
		{ feedback },
		activity && {
			events: [...activity.events, ...answeredAt, saved.updatedAt],
			answers: [...activity.answers, ...answeredAt],
		},
	);
}

const CONFIDENCE_PHASES: Record<ConfidenceMoment, string[]> = {
	before: ["instruction", "diagnostic", "review"],
	after: ["complete"],
};

export async function rateConfidence(
	deps: Deps,
	actor: Actor,
	input: { sessionId: string; moment: ConfidenceMoment; value: number },
) {
	const now = deps.now?.() ?? new Date();
	const session = await requireOpenSession(deps.store, actor, input.sessionId, now);
	if (!CONFIDENCE_PHASES[input.moment].includes(session.phase)) {
		throw new AppError("invalid", `Confidence "${input.moment}" cannot be recorded at this point of the mission.`);
	}
	const confidence = { ...session.confidence, [input.moment]: input.value };
	return respond(deps.store, await deps.store.learning_sessions.update(session.id, { confidence }), now);
}

export async function recomputeCompetency(
	deps: Deps,
	familyId: string,
	studentId: string,
	objectiveCode: string,
	now: Date,
): Promise<CompetencyRecord> {
	const { store } = deps;
	const attempts = await store.assessment_attempts.listAll({ studentId, objectiveCode });
	const decision = evaluateMastery(
		evidenceAttempts(attempts).map((a) => ({
			sessionId: a.sessionId,
			mode: a.mode,
			itemType: a.itemType,
			correct: a.correct,
			hintsUsed: a.hintsUsed,
			createdAt: a.createdAt,
			prompt: a.prompt,
			expected: a.expected,
		})),
		deps.policy ?? DEFAULT_POLICY,
	);
	const existing = await getCompetency(store, studentId, objectiveCode);
	const status = existing?.override?.status ?? decision.status;
	const fields = {
		familyId,
		studentId,
		objectiveCode,
		status,
		computedStatus: decision.status,
		reasons: decision.reasons,
		securedAt: decision.securedAt,
		override: existing?.override ?? null,
	};
	const comp = existing
		? await store.student_competencies.update(existing.id, fields)
		: await store.student_competencies.create(fields);

	const previous = existing?.computedStatus ?? "not_started";
	if (previous !== decision.status) {
		await store.mastery_events.create({
			familyId,
			studentId,
			objectiveCode,
			fromStatus: previous,
			toStatus: decision.status,
			actor: "system",
			actorUserId: null,
			reason: decision.reasons.at(-1) ?? "",
		});
	}

	const pending = await store.revision_schedules.list({ studentId, objectiveCode, status: "pending" });
	if (decision.status !== previous || pending.length === 0) {
		const streak =
			decision.status === previous ? await successfulReviews(store, studentId, objectiveCode, decision.reviews) : 0;
		const due = nextReviewDate(decision.status, now, streak);
		for (const p of pending) await store.revision_schedules.update(p.id, { status: "superseded" });
		if (due && ["secure", "mastered", "needs_review"].includes(decision.status)) {
			await store.revision_schedules.create({
				familyId,
				studentId,
				objectiveCode,
				dueAt: due.toISOString(),
				status: "pending",
			});
		}
	}
	return comp;
}

async function successfulReviews(
	store: DataStore,
	studentId: string,
	objectiveCode: string,
	reviews: readonly ReviewOutcome[],
) {
	const [events, done] = await Promise.all([
		store.mastery_events.listAll({ studentId, objectiveCode }),
		store.revision_schedules.listAll({ studentId, objectiveCode, status: "done" }),
	]);
	const since = Math.max(0, ...events.map((e) => Date.parse(e.createdAt)));
	const ignored = reviews.filter((r) => r.result === "too_thin" && Date.parse(r.completedAt) >= since).length;
	return Math.max(0, done.filter((d) => Date.parse(d.createdAt) >= since).length - ignored);
}

export async function overrideCompetency(
	deps: Deps,
	actor: Actor,
	input: { studentId: string; objectiveCode: string; status: CompetencyStatus | null; reason: string },
) {
	const { store } = deps;
	await requireStudent(store, actor, input.studentId);
	if (!getObjective(input.objectiveCode)) throw notFound("Objective");
	const now = (deps.now?.() ?? new Date()).toISOString();
	const existing = await getCompetency(store, input.studentId, input.objectiveCode);
	const override = input.status
		? { status: input.status, reason: input.reason, byUserId: actor.userId, at: now }
		: null;
	const from = existing?.status ?? "not_started";
	const to = input.status ?? existing?.computedStatus ?? "not_started";
	const fields = { status: to, override };
	const comp = existing
		? await store.student_competencies.update(existing.id, fields)
		: await store.student_competencies.create({
				familyId: actor.familyId,
				studentId: input.studentId,
				objectiveCode: input.objectiveCode,
				computedStatus: "not_started",
				reasons: [],
				securedAt: null,
				...fields,
			});
	await store.mastery_events.create({
		familyId: actor.familyId,
		studentId: input.studentId,
		objectiveCode: input.objectiveCode,
		fromStatus: from,
		toStatus: to,
		actor: "parent",
		actorUserId: actor.userId,
		reason: input.reason,
	});
	await audit(
		store,
		actor,
		input.status ? "competency.override" : "competency.override_clear",
		`students/${input.studentId}`,
		{
			objectiveCode: input.objectiveCode,
			from,
			to,
			reason: input.reason,
		},
	);
	return comp;
}

const ATTEMPT_WINDOW = 500;

export async function getStudentProgress(deps: Deps, actor: Actor, studentId: string) {
	const { store } = deps;
	const student = await requireStudent(store, actor, studentId);
	const now = deps.now?.() ?? new Date();
	const objectives = allowedObjectives(student.yearGroup).flatMap((code) => getObjective(code) ?? []);
	const [competencies, schedules, sessions, openSessions, events, evidence] = await Promise.all([
		store.student_competencies.list({ studentId }),
		store.revision_schedules.list({ studentId, status: "pending" }),
		store.learning_sessions.list({ studentId }, { latest: true }),
		store.learning_sessions.list({ studentId, completedAt: null }, { latest: true }),
		store.mastery_events.list({ studentId }, { latest: true }),
		latestEvidence(store, { studentId }, ATTEMPT_WINDOW),
	]);
	const attempts = evidence.rows;
	const { sprint: _run, ...preferences } = student.preferences ?? {};
	return {
		student: { ...student, preferences },
		objectives: objectives.map((o) => {
			const comp = competencies.find((c) => c.objectiveCode === o.code) ?? null;
			const review = schedules.find((s) => s.objectiveCode === o.code) ?? null;
			const objAttempts = attempts.filter((a) => a.objectiveCode === o.code);
			const byMode = (m: string) => {
				const xs = objAttempts.filter((a) => a.mode === m);
				return { items: xs.length, correct: xs.filter((a) => a.correct).length };
			};
			return {
				code: o.code,
				subject: o.subject,
				title: o.title,
				statement: o.statement,
				strand: o.strand,
				source: o.source,
				status: comp?.status ?? "not_started",
				computedStatus: comp?.computedStatus ?? "not_started",
				reasons: comp?.reasons ?? [],
				override: comp?.override ?? null,
				review: review ? { dueAt: review.dueAt, isDue: Date.parse(review.dueAt) <= now.getTime() } : null,
				evidence: {
					diagnostic: byMode("diagnostic"),
					guided: byMode("guided"),
					independent: byMode("independent"),
					review: byMode("review"),
				},
				openSessionId: openSessions.filter((s) => s.objectiveCode === o.code).at(-1)?.id ?? null,
				history: objectiveHistory(
					objAttempts,
					events.filter((e) => e.objectiveCode === o.code),
					now,
				),
			};
		}),
		recentSessions: sessions
			.slice(-10)
			.reverse()
			.map((s) => ({
				id: s.id,
				objectiveCode: s.objectiveCode,
				kind: s.kind,
				phase: s.phase,
				completedAt: s.completedAt,
				confidence: s.confidence ?? {},
				appVersion: versionOf(s),
				createdAt: s.createdAt,
			})),
		outcomes: learningOutcomes(
			!evidence.truncated
				? sessions
				: sessions.filter((s) => Date.parse(s.createdAt) >= Date.parse(attempts[0]?.createdAt ?? "")),
			attempts,
		),
		events: events.slice(-20).reverse(),
		printables: printableObjectives(student.yearGroup).flatMap((code) => {
			const o = getObjective(code);
			return o ? [{ code: o.code, statement: o.statement, yearGroup: o.yearGroup }] : [];
		}),
	};
}

type StudentProgress = Awaited<ReturnType<typeof getStudentProgress>>;

export function childProgress(progress: StudentProgress): StudentProgress {
	return {
		...progress,
		objectives: [],
		recentSessions: [],
		outcomes: learningOutcomes([], []),
		events: [],
		printables: [],
	};
}
