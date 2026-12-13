import { getObjective } from "#/curriculum/england-nc";
import { hasGenerator } from "#/curriculum/generators";
import { PROGRAMME_BY_YEAR, programmeSteps } from "#/curriculum/programme";
import { type CompetencyStatus, type NovaMode, novaModeOf, type Subject } from "#/domain/types";
import { bestStreakOn } from "#/learning-engine/focus-streak";
import {
	type ConfidenceChange,
	type StepProgress,
	stepProgress,
	type TodayScore,
	todayConfidence,
	todayScore,
	wentWell,
} from "#/learning-engine/landing";
import {
	type CompletedMission,
	deferredReviews,
	isActiveMission,
	MISSION_HISTORY_WINDOW,
	type Mission,
	type MissionInput,
	missionMoves,
	todaysMission,
} from "#/learning-engine/mission";
import { type ProgrammePosition, programmePosition, type StepState } from "#/learning-engine/programme";
import { sprintSteps } from "#/learning-engine/sprint";
import { type TimeBox, timeBox, utcDay } from "#/learning-engine/time-box";
import { LESSON_EXPIRY_DAYS } from "../config";
import type { AttemptRecord, DataStore, LearningSessionRecord, StudentRecord } from "../store/types";
import { latestEvidence } from "./evidence";
import { type Actor, requireStudent } from "./family";
import { type FeelingToday, missionFeelingToday, recordMissionLanded } from "./learning-events";
import { programmeSettingsOf } from "./programme-settings";

type Deps = { store: DataStore; now?: () => Date };

export type CourseStep = {
	code: string;
	title: string;
	strand: string;
	state: StepState;
	status: CompetencyStatus;
};

export type CourseUnit = { id: string; title: string; subject: Subject; steps: CourseStep[] };

export type Course = { units: CourseUnit[]; done: number; total: number };

export type MissionMoveView = {
	code: string;
	title: string;
	subject: Subject;
	kind: "lesson" | "review";
	dueAt: string | null;
	waitingDays: number | null;
};

export type FocusDay = { date: string; label: string; focused: boolean; today: boolean };

export type TodayStep = {
	id: string;
	code: string;
	title: string;
	kind: "lesson" | "review";
	finished: boolean;
	status: CompetencyStatus;
	progress: StepProgress | null;
};

export type NextRecall = { code: string; title: string; at: string; status: CompetencyStatus };

export type MissionResponse = Mission & {
	objective: { code: string; title: string; subject: Subject; strand: string } | null;
	course: Course;
	moves: MissionMoveView[];
	deferredReviews: number;
	timeBox: Pick<TimeBox, "limitMinutes" | "activeMs" | "spent" | "reason">;
	focusDays: FocusDay[];
	today: TodayStep[];
	score: TodayScore | null;
	confidence: ConfidenceChange | null;
	wentWell: string | null;
	nextRecall: NextRecall | null;
	novaMode: NovaMode;
	bestStreakToday: number;
	sprint: { ready: boolean; best: number };
	feeling: FeelingToday;
};

export function isExpiredSession(session: Pick<LearningSessionRecord, "createdAt" | "completedAt">, now: Date) {
	const expiresAt = new Date(session.createdAt).getTime() + LESSON_EXPIRY_DAYS * 24 * 60 * 60_000;
	return session.completedAt === null && now.getTime() >= expiresAt;
}

export async function recentMissions(
	store: DataStore,
	student: Pick<StudentRecord, "id">,
): Promise<CompletedMission[]> {
	const { rows } = await store.learning_sessions.listLatest({ studentId: student.id }, MISSION_HISTORY_WINDOW);
	return rows.flatMap((s) => (s.completedAt ? [{ kind: s.kind, completedAt: s.completedAt }] : []));
}

const SECURED_HISTORY_WINDOW = 50;
const DAY_MS = 24 * 60 * 60_000;
export const ACTIVITY_SESSION_WINDOW = 100;
export const ACTIVITY_ATTEMPT_WINDOW = 400;

type ActivitySession = Pick<LearningSessionRecord, "id" | "kind" | "createdAt" | "updatedAt" | "completedAt">;

type ActivityAttempt = Pick<AttemptRecord, "sessionId" | "createdAt">;

const courseSessionIds = (sessions: readonly ActivitySession[]) =>
	new Set(sessions.filter((s) => s.kind !== "extra").map((s) => s.id));

export function courseAnswers(sessions: readonly ActivitySession[], attempts: readonly ActivityAttempt[]): string[] {
	const course = courseSessionIds(sessions);
	return attempts.filter((a) => course.has(a.sessionId)).map((a) => a.createdAt);
}

export function missionEvents(sessions: readonly ActivitySession[], attempts: readonly ActivityAttempt[]): string[] {
	const course = courseSessionIds(sessions);
	return [
		...sessions.filter((s) => course.has(s.id)).flatMap((s) => [s.createdAt, s.updatedAt]),
		...courseAnswers(sessions, attempts),
	];
}

export async function missionActivity(store: DataStore, studentId: string) {
	const [sessions, attempts] = await Promise.all([
		store.learning_sessions.listLatest({ studentId }, ACTIVITY_SESSION_WINDOW),
		latestEvidence(store, { studentId }, ACTIVITY_ATTEMPT_WINDOW),
	]);
	return {
		sessions: sessions.rows,
		answers: courseAnswers(sessions.rows, attempts.rows),
		attempts: attempts.rows,
		events: missionEvents(sessions.rows, attempts.rows),
	};
}

export async function missionTimeBox(
	store: DataStore,
	student: Pick<StudentRecord, "id" | "programme">,
	now: Date,
): Promise<TimeBox> {
	const { events } = await missionActivity(store, student.id);
	return timeBox(events, now, programmeSettingsOf(student).missionMinutes);
}

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function focusWeek(answeredAt: readonly string[], now: Date): FocusDay[] {
	const focused = new Set(answeredAt.map((at) => utcDay(new Date(at))));
	const today = utcDay(now);
	return Array.from({ length: 7 }, (_, i) => {
		const day = new Date(now.getTime() - (6 - i) * DAY_MS);
		const date = utcDay(day);
		return { date, label: WEEKDAY[day.getUTCDay()] as string, focused: focused.has(date), today: date === today };
	});
}

const waitingDays = (dueAt: string | null, now: Date) =>
	dueAt === null ? null : Math.max(0, Math.floor((now.getTime() - Date.parse(dueAt)) / DAY_MS));
const ADVANCED: ReadonlySet<CompetencyStatus> = new Set(["secure", "mastered"]);

type MissionStudent = Pick<StudentRecord, "id" | "yearGroup" | "programme">;

async function missionContext(store: DataStore, student: MissionStudent, now: Date) {
	const [competencies, pendingReviews, openSessions, recent, secured, activity] = await Promise.all([
		store.student_competencies.listAll({ studentId: student.id }),
		store.revision_schedules.listAll({ studentId: student.id, status: "pending" }),
		store.learning_sessions.listAll({ studentId: student.id, completedAt: null }),
		recentMissions(store, student),
		store.mastery_events.listLatest({ studentId: student.id }, SECURED_HISTORY_WINDOW),
		missionActivity(store, student.id),
	]);
	const settings = programmeSettingsOf(student);
	const box = timeBox(activity.events, now, settings.missionMinutes);
	const skipped = new Set(settings.skips.map((s) => s.objectiveCode));
	const steps = programmeSteps(student.yearGroup);
	const position = programmePosition(steps, competencies, skipped);
	const inProgramme = new Set(steps.map((s) => s.objectiveCode));
	const lastSecuredAt = secured.rows
		.filter(
			(e) =>
				e.actor === "system" &&
				e.toStatus === "secure" &&
				!ADVANCED.has(e.fromStatus) &&
				inProgramme.has(e.objectiveCode),
		)
		.map((e) => e.createdAt)
		.sort()
		.at(-1);
	const input: MissionInput = {
		position,
		openSessions: openSessions.filter(
			(s) => s.kind !== "extra" && !skipped.has(s.objectiveCode) && !isExpiredSession(s, now),
		),
		pendingReviews,
		recentMissions: recent,
		paused: settings.paused,
		dailyNewStepCap: settings.dailyNewStepCap,
		lastSecuredAt: lastSecuredAt ?? null,
		timeUp: box.spent,
		now,
	};
	const mission = todaysMission(input);
	const statuses = new Map(competencies.map((c) => [c.objectiveCode, c.status]));
	return { mission, position, statuses, input, box, activity, pendingReviews, inProgramme, secured: secured.rows };
}

export async function missionFor(
	store: DataStore,
	student: MissionStudent,
	now: Date,
): Promise<{ mission: Mission; position: ProgrammePosition }> {
	const { mission, position } = await missionContext(store, student, now);
	return { mission, position };
}

export function isReachedStep(position: ProgrammePosition, objectiveCode: string): boolean {
	const step = position.steps.find((s) => s.objectiveCode === objectiveCode);
	return step !== undefined && step.state !== "locked";
}

function courseOf(
	yearGroup: StudentRecord["yearGroup"],
	position: ProgrammePosition,
	statuses: ReadonlyMap<string, CompetencyStatus>,
): Course {
	const states = new Map(position.steps.map((s) => [s.objectiveCode, s.state]));
	const units = PROGRAMME_BY_YEAR[yearGroup].map((unit) => ({
		id: unit.id,
		title: unit.title,
		subject: unit.subject,
		steps: unit.objectiveCodes.map((code) => {
			const o = getObjective(code);
			return {
				code,
				title: o?.title ?? code,
				strand: o?.strand ?? "",
				state: states.get(code) ?? "locked",
				status: statuses.get(code) ?? "not_started",
			};
		}),
	}));
	return { units, done: position.counts.done, total: position.counts.total };
}

export async function getMission(deps: Deps, actor: Actor, studentId: string): Promise<MissionResponse> {
	const student = await requireStudent(deps.store, actor, studentId);
	const now = deps.now?.() ?? new Date();
	const ctx = await missionContext(deps.store, student, now);
	const { mission, position, statuses, box, activity } = ctx;
	if (box.spent) await recordMissionLanded(deps.store, student, now);
	const feeling = box.spent ? await missionFeelingToday(deps.store, student.id, now) : { ask: false, value: null };
	const course = courseOf(student.yearGroup, position, statuses);
	const extras = {
		course,
		moves: missionMoves(ctx.input).map((m) => {
			const o = getObjective(m.objectiveCode);
			return {
				code: m.objectiveCode,
				title: o?.title ?? m.objectiveCode,
				subject: o?.subject ?? "maths",
				kind: m.sessionKind,
				dueAt: m.dueAt,
				waitingDays: waitingDays(m.dueAt, now),
			};
		}),
		timeBox: { limitMinutes: box.limitMinutes, activeMs: box.activeMs, spent: box.spent, reason: box.reason },
		focusDays: focusWeek(activity.answers, now),
		deferredReviews: deferredReviews(ctx.input),
		...landingTiles(ctx, now),
		nextRecall: nextRecall(ctx.pendingReviews, ctx.inProgramme, statuses, now, box.spent),
		novaMode: novaModeOf(student.preferences),
		bestStreakToday: bestStreakOn(activity.attempts, now),
		sprint: {
			ready: sprintSteps(position.steps, statuses, hasGenerator).length > 0,
			best: student.preferences?.sprintBest ?? 0,
		},
		feeling,
	};
	if (!isActiveMission(mission)) return { ...mission, objective: null, ...extras };
	const o = getObjective(mission.objectiveCode);
	return {
		...mission,
		objective: o ? { code: o.code, title: o.title, subject: o.subject, strand: o.strand } : null,
		...extras,
	};
}

const titleOf = (code: string) => getObjective(code)?.title ?? code;

type LandingContext = Pick<Awaited<ReturnType<typeof missionContext>>, "activity" | "statuses" | "secured">;

function landingTiles({ activity, statuses, secured }: LandingContext, now: Date) {
	const day = utcDay(now);
	const sessions = activity.sessions
		.filter((s) => s.kind !== "extra" && utcDay(new Date(s.updatedAt)) === day)
		.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
	const ids = new Set(sessions.map((s) => s.id));
	const course = courseSessionIds(activity.sessions);
	const attempts = activity.attempts.filter((a) => course.has(a.sessionId));
	return {
		today: sessions.map(
			(s): TodayStep => ({
				id: s.id,
				code: s.objectiveCode,
				title: titleOf(s.objectiveCode),
				kind: s.kind === "review" ? "review" : "lesson",
				finished: s.completedAt !== null,
				status: statuses.get(s.objectiveCode) ?? "not_started",
				progress: s.completedAt === null ? stepProgress(s.state) : null,
			}),
		),
		score: todayScore(
			attempts.filter((a) => ids.has(a.sessionId)),
			now,
		),
		confidence: todayConfidence(sessions),
		wentWell: wentWell({ attempts, secured, titleOf, now }),
	};
}

function nextRecall(
	pending: readonly { objectiveCode: string; dueAt: string }[],
	inProgramme: ReadonlySet<string>,
	statuses: ReadonlyMap<string, CompetencyStatus>,
	now: Date,
	dayClosed: boolean,
): NextRecall | null {
	const [first] = pending
		.filter((r) => inProgramme.has(r.objectiveCode))
		.sort((a, b) => a.dueAt.localeCompare(b.dueAt) || a.objectiveCode.localeCompare(b.objectiveCode));
	if (!first) return null;
	const tomorrow = new Date(`${utcDay(new Date(now.getTime() + DAY_MS))}T00:00:00.000Z`);
	const floor = dayClosed ? tomorrow.getTime() : now.getTime();
	const at = new Date(Math.max(Date.parse(first.dueAt), floor)).toISOString();
	return {
		code: first.objectiveCode,
		title: titleOf(first.objectiveCode),
		at,
		status: statuses.get(first.objectiveCode) ?? "not_started",
	};
}
