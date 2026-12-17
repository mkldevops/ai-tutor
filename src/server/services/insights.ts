import {
	buildInsights,
	INSIGHT_THRESHOLDS,
	type InsightAttempt,
	type InsightEvent,
	type InsightSession,
	type InsightsReport,
	type InsightThresholds,
} from "#/learning-engine/insights";
import { DEFAULT_POLICY, type MasteryPolicy } from "#/learning-engine/mastery";
import { evidenceAttempts } from "#/learning-engine/sprint";
import type { BaseRecord, DataStore, Filter, LearningSessionRecord, Table } from "../store/types";
import { AppError } from "./errors";

export const INSIGHTS_MAX_ROWS = 20_000;
const PAGE = 500;

/** `all` crosses families: only an owner-gated caller (roadmap D1) may ask for it. */
export type InsightsScope = { kind: "all" } | { kind: "family"; familyId: string };

/** Half-open window: `from` inclusive, `to` exclusive, ISO timestamps. */
export type InsightsWindow = { from: string; to: string };

export type InsightsQuery = { window: InsightsWindow; scope: InsightsScope };

type Deps = {
	store: DataStore;
	now?: () => Date;
	policy?: MasteryPolicy;
	thresholds?: InsightThresholds;
	maxRows?: number;
};

export type Insights = InsightsReport & {
	window: InsightsWindow;
	scope: InsightsScope;
	asOf: string;
	thresholds: InsightThresholds;
	truncated: boolean;
};

type Scoped = BaseRecord & { familyId: string | null };

/** Rows created in the window, newest `max` kept; pages backwards because the store has no lower bound. */
export async function rowsInWindow<T extends Scoped>(
	table: Table<T>,
	filter: Filter<T>,
	window: InsightsWindow,
	max: number,
): Promise<{ rows: T[]; truncated: boolean }> {
	let rows: T[] = [];
	const seen = new Set<string>();
	let before = window.to;
	for (;;) {
		const page = await table.list(filter, { limit: PAGE, latest: true, createdBefore: before });
		const fresh = page.filter((r) => !seen.has(r.id));
		for (const r of fresh) seen.add(r.id);
		rows = [...fresh.filter((r) => r.createdAt >= window.from), ...rows];
		if (rows.length > max) return { rows: rows.slice(-max), truncated: true };
		const oldest = page[0]?.createdAt;
		if (page.length < PAGE || oldest === undefined || oldest < window.from) return { rows, truncated: false };
		before = fresh.length === 0 ? oldest : new Date(Date.parse(oldest) + 1).toISOString();
	}
}

function parseWindow(window: InsightsWindow): InsightsWindow {
	const from = Date.parse(window.from);
	const to = Date.parse(window.to);
	if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) {
		throw new AppError("invalid", "Insights window must have from < to");
	}
	return { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
}

const toSession = (s: LearningSessionRecord): InsightSession => ({
	id: s.id,
	objectiveCode: s.objectiveCode,
	kind: s.kind,
	phase: s.phase,
	completedAt: s.completedAt,
});

/** Aggregates for "what should we improve next?"; exposes no student id, name or prompt. Callers own authorization. */
export async function getInsights(deps: Deps, query: InsightsQuery): Promise<Insights> {
	const { store } = deps;
	const window = parseWindow(query.window);
	const { scope } = query;
	const now = deps.now?.() ?? new Date();
	const max = deps.maxRows ?? INSIGHTS_MAX_ROWS;
	const thresholds = deps.thresholds ?? INSIGHT_THRESHOLDS;
	const family = scope.kind === "family" ? { familyId: scope.familyId } : {};
	const own = <R extends { familyId: string | null }>(rows: readonly R[]) =>
		scope.kind === "family" ? rows.filter((r) => r.familyId === scope.familyId) : [...rows];

	const reads = await Promise.all([
		rowsInWindow(store.assessment_attempts, family, window, max),
		rowsInWindow(store.learning_sessions, family, window, max),
		rowsInWindow(store.learning_events, { ...family, name: "lesson_exit" }, window, max),
		rowsInWindow(store.learning_events, { ...family, name: "chat_opened" }, window, max),
		store.revision_schedules.listLatest({ ...family, status: "pending" }, max),
	]);
	const [attemptRows, sessionRows, exitRows, chatRows, reviewRows] = reads;

	const attempts = evidenceAttempts(own(attemptRows.rows));
	const sessions = own(sessionRows.rows);
	const known = new Set(sessions.map((s) => s.id));
	const events = own([...exitRows.rows, ...chatRows.rows]);
	const referenced = [
		...attempts.map((a) => a.sessionId),
		...events.flatMap((e) => (e.sessionId ? [e.sessionId] : [])),
	];
	const missing = [...new Set(referenced)].filter((id) => !known.has(id));
	const earlier = own(
		(await Promise.all(missing.map((id) => store.learning_sessions.get(id)))).filter(
			(s): s is LearningSessionRecord => s !== null,
		),
	);

	const report = buildInsights({
		attempts: attempts.map(
			(a): InsightAttempt => ({
				studentId: a.studentId,
				sessionId: a.sessionId,
				objectiveCode: a.objectiveCode,
				mode: a.mode,
				itemType: a.itemType,
				templateKey: a.templateKey ?? null,
				prompt: a.prompt,
				expected: a.expected,
				response: a.response,
				correct: a.correct,
				hintsUsed: a.hintsUsed,
				responseMs: a.responseMs ?? null,
				createdAt: a.createdAt,
			}),
		),
		sessions: sessions.map(toSession),
		attemptSessions: earlier.map(toSession),
		events: events.map(
			(e): InsightEvent => ({
				name: e.name as InsightEvent["name"],
				sessionId: e.sessionId,
				objectiveCode: e.objectiveCode,
				templateKey: e.templateKey,
				phase: e.phase,
			}),
		),
		pendingReviews: own(reviewRows.rows).map((r) => ({ objectiveCode: r.objectiveCode, dueAt: r.dueAt })),
		now,
		policy: deps.policy ?? DEFAULT_POLICY,
		thresholds,
	});

	return {
		...report,
		window,
		scope,
		asOf: now.toISOString(),
		thresholds,
		truncated: reads.some((r) => r.truncated),
	};
}
