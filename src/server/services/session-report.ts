import { MISSION_FEELING_VALUE, NOVA_MODE_EVENT_VALUE } from "#/domain/learning-events";
import { type SessionDay, type SessionReport, sessionReport } from "#/learning-engine/session-report";
import { evidenceAttempts } from "#/learning-engine/sprint";
import { utcDay } from "#/learning-engine/time-box";
import { versionOf } from "../app-version";
import type { DataStore, LearningSessionRecord } from "../store/types";
import { latestEvidence } from "./evidence";
import { type Actor, requireStudent } from "./family";
import { OUTCOMES_MAX_ROWS } from "./longitudinal";
import { programmeSettingsOf } from "./programme-settings";

type Deps = { store: DataStore; maxRows?: number };

export const REPORT_DAYS = 14;
const STATUS_HISTORY = 200;
const FEELING_HISTORY = 5;

export type SessionReportPage = {
	student: { id: string; displayName: string; yearGroup: number };
	days: string[];
	report: SessionReport | null;
	truncated: boolean;
};

const dayOf = (iso: string) => utcDay(new Date(iso));
const DAY_MS = 86_400_000;
const endOf = (day: string) => new Date(Date.parse(`${day}T00:00:00.000Z`) + DAY_MS).toISOString();

async function sessionDay(
	store: DataStore,
	scope: { studentId: string; familyId: string },
	day: string,
	sessions: readonly LearningSessionRecord[],
	evidenceDays: ReadonlyMap<string, ReadonlySet<string>>,
	limitMinutes: number,
): Promise<SessionDay> {
	const ids = evidenceDays.get(day) ?? new Set<string>();
	const own = sessions.filter((s) => ids.has(s.id) || dayOf(s.createdAt) === day || dayOf(s.updatedAt) === day);
	const before = { latest: true, createdBefore: endOf(day) };
	const family = <R extends { familyId: string | null }>(rows: readonly R[]) =>
		rows.filter((r) => r.familyId === scope.familyId);
	const [attempts, events, feelings, modes, statuses] = await Promise.all([
		Promise.all(own.map((s) => store.assessment_attempts.listAll({ ...scope, sessionId: s.id }))),
		Promise.all(own.map((s) => store.learning_events.listAll({ sessionId: s.id }))),
		store.learning_events.list(
			{ studentId: scope.studentId, name: "mission_feeling" },
			{ ...before, limit: FEELING_HISTORY },
		),
		store.learning_events.list({ studentId: scope.studentId, name: "nova_mode_changed" }, { ...before, limit: 1 }),
		store.mastery_events.list({ studentId: scope.studentId }, { ...before, limit: STATUS_HISTORY }),
	]);
	const feeling = family(feelings)
		.filter((f) => dayOf(f.createdAt) === day && f.value !== null && f.value !== MISSION_FEELING_VALUE.skipped)
		.at(-1);
	const mode = family(modes).at(-1);
	return {
		day,
		sessions: own.map((s) => ({
			id: s.id,
			objectiveCode: s.objectiveCode,
			kind: s.kind,
			createdAt: s.createdAt,
			updatedAt: s.updatedAt,
			completedAt: s.completedAt,
			confidence: s.confidence ?? null,
			appVersion: versionOf(s),
		})),
		attempts: evidenceAttempts(attempts.flat()).filter((a) => dayOf(a.createdAt) === day),
		events: family(events.flat()).filter((e) => e.studentId === scope.studentId && dayOf(e.createdAt) === day),
		statusChanges: family(statuses).filter((c) => dayOf(c.createdAt) === day),
		feeling: feeling?.value ?? null,
		quietMode: mode ? mode.value === NOVA_MODE_EVENT_VALUE.quiet : null,
		limitMinutes,
	};
}

/** One report per learner per UTC day, extra practice included; sprint rows are never evidence, so they stay out. */
export async function getSessionReport(
	deps: Deps,
	actor: Actor,
	studentId: string,
	requestedDay?: string,
): Promise<SessionReportPage> {
	const { store } = deps;
	const student = await requireStudent(store, actor, studentId);
	const scope = { studentId: student.id, familyId: actor.familyId };
	const max = deps.maxRows ?? OUTCOMES_MAX_ROWS;
	const [sessions, evidence] = await Promise.all([
		store.learning_sessions.listLatest(scope, max),
		latestEvidence(store, scope, max),
	]);
	const course = new Map(sessions.rows.map((s) => [s.id, s]));
	const evidenceDays = new Map<string, Set<string>>();
	for (const a of evidence.rows) {
		if (!course.has(a.sessionId)) continue;
		const day = dayOf(a.createdAt);
		const ids = evidenceDays.get(day) ?? new Set<string>();
		ids.add(a.sessionId);
		evidenceDays.set(day, ids);
	}
	const truncated = sessions.truncated || evidence.truncated;
	const known = [...evidenceDays.keys()].sort().reverse();
	if (truncated) evidenceDays.delete(known.pop() as string);
	const days = known.slice(0, REPORT_DAYS);
	const page = {
		student: { id: student.id, displayName: student.displayName, yearGroup: student.yearGroup },
		days,
		truncated,
	};
	const day = requestedDay && days.includes(requestedDay) ? requestedDay : days[0];
	if (!day) return { ...page, report: null };
	const previousDay = known.find((d) => d < day);

	const limitMinutes = programmeSettingsOf(student).missionMinutes;
	const list = [...course.values()];
	const [today, previous] = await Promise.all([
		sessionDay(store, scope, day, list, evidenceDays, limitMinutes),
		previousDay ? sessionDay(store, scope, previousDay, list, evidenceDays, limitMinutes) : null,
	]);
	return { ...page, report: sessionReport(today, previous) };
}
