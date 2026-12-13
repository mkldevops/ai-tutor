import { MISSION_FEELING_VALUE, NOVA_MODE_EVENT_VALUE } from "#/domain/learning-events";
import { type SessionDay, type SessionReport, sessionReport } from "#/learning-engine/session-report";
import { evidenceAttempts } from "#/learning-engine/sprint";
import { utcDay } from "#/learning-engine/time-box";
import { versionOf } from "../app-version";
import type { DataStore, LearningSessionRecord } from "../store/types";
import { latestEvidence } from "./evidence";
import { type Actor, requireStudent } from "./family";
import { ACTIVITY_ATTEMPT_WINDOW, ACTIVITY_SESSION_WINDOW } from "./mission";
import { programmeSettingsOf } from "./programme-settings";

type Deps = { store: DataStore; now?: () => Date };

export const REPORT_DAYS = 14;
const MODE_HISTORY = 50;
const STATUS_HISTORY = 200;
const FEELING_HISTORY = 30;

export type SessionReportPage = {
	student: { id: string; displayName: string; yearGroup: number };
	days: string[];
	report: SessionReport | null;
	truncated: boolean;
};

const dayOf = (iso: string) => utcDay(new Date(iso));

async function sessionDay(
	store: DataStore,
	scope: { studentId: string; familyId: string },
	day: string,
	sessions: readonly LearningSessionRecord[],
	evidenceDays: ReadonlyMap<string, ReadonlySet<string>>,
	context: Pick<SessionDay, "limitMinutes"> & {
		feelings: readonly { createdAt: string; value: number | null }[];
		modes: readonly { createdAt: string; value: number | null }[];
		statusChanges: SessionDay["statusChanges"];
	},
): Promise<SessionDay> {
	const ids = evidenceDays.get(day) ?? new Set<string>();
	const own = sessions.filter((s) => ids.has(s.id));
	const [attempts, events] = await Promise.all([
		Promise.all(own.map((s) => store.assessment_attempts.listAll({ ...scope, sessionId: s.id }))),
		Promise.all(own.map((s) => store.learning_events.listAll({ sessionId: s.id }))),
	]);
	const feeling = context.feelings
		.filter((f) => dayOf(f.createdAt) === day && f.value !== null && f.value !== MISSION_FEELING_VALUE.skipped)
		.at(-1);
	const mode = context.modes.filter((m) => dayOf(m.createdAt) <= day).at(-1);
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
		events: events
			.flat()
			.filter((e) => e.studentId === scope.studentId && e.familyId === scope.familyId && dayOf(e.createdAt) === day),
		statusChanges: context.statusChanges.filter((c) => dayOf(c.createdAt) === day),
		feeling: feeling?.value ?? null,
		quietMode: mode ? mode.value === NOVA_MODE_EVENT_VALUE.quiet : null,
		limitMinutes: context.limitMinutes,
	};
}

/** One report per learner per UTC day of mission practice; extra practice and sprint rows are left out. */
export async function getSessionReport(
	deps: Deps,
	actor: Actor,
	studentId: string,
	requestedDay?: string,
): Promise<SessionReportPage> {
	const { store } = deps;
	const student = await requireStudent(store, actor, studentId);
	const scope = { studentId: student.id, familyId: actor.familyId };
	const [sessions, evidence] = await Promise.all([
		store.learning_sessions.listLatest(scope, ACTIVITY_SESSION_WINDOW),
		latestEvidence(store, scope, ACTIVITY_ATTEMPT_WINDOW),
	]);
	const course = new Map(sessions.rows.filter((s) => s.kind !== "extra").map((s) => [s.id, s]));
	const evidenceDays = new Map<string, Set<string>>();
	for (const a of evidence.rows) {
		if (!course.has(a.sessionId)) continue;
		const day = dayOf(a.createdAt);
		const ids = evidenceDays.get(day) ?? new Set<string>();
		ids.add(a.sessionId);
		evidenceDays.set(day, ids);
	}
	const days = [...evidenceDays.keys()].sort().reverse().slice(0, REPORT_DAYS);
	const page = {
		student: { id: student.id, displayName: student.displayName, yearGroup: student.yearGroup },
		days,
		truncated: sessions.truncated || evidence.truncated,
	};
	const day = requestedDay && days.includes(requestedDay) ? requestedDay : days[0];
	if (!day) return { ...page, report: null };
	const previousDay = [...evidenceDays.keys()]
		.sort()
		.reverse()
		.find((d) => d < day);

	const [feelings, modes, statuses] = await Promise.all([
		store.learning_events.listLatest({ studentId: student.id, name: "mission_feeling" }, FEELING_HISTORY),
		store.learning_events.listLatest({ studentId: student.id, name: "nova_mode_changed" }, MODE_HISTORY),
		store.mastery_events.listLatest({ studentId: student.id }, STATUS_HISTORY),
	]);
	const context = {
		limitMinutes: programmeSettingsOf(student).missionMinutes,
		feelings: feelings.rows.filter((r) => r.familyId === actor.familyId),
		modes: modes.rows.filter((r) => r.familyId === actor.familyId),
		statusChanges: statuses.rows.filter((r) => r.familyId === actor.familyId),
	};
	const list = [...course.values()];
	const [today, previous] = await Promise.all([
		sessionDay(store, scope, day, list, evidenceDays, context),
		previousDay ? sessionDay(store, scope, previousDay, list, evidenceDays, context) : null,
	]);
	return { ...page, report: sessionReport(today, previous) };
}
