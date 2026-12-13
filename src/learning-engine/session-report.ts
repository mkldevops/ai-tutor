import { getObjective } from "#/curriculum/england-nc";
import type { LearningEventName } from "#/domain/learning-events";
import type { CompetencyStatus, Confidence, EvidenceMode, ItemType, SessionKind } from "#/domain/types";
import { attemptMistake, type MistakePattern } from "./misconception-feedback";
import { activeTime, utcDay } from "./time-box";

/** Every rule the report applies, in one place. Rates are 0–1. */
export const SESSION_REPORT_THRESHOLDS = {
	fatigueMinAnswers: 9,
	fatigueFlagMinAnswers: 30,
	fatigueAccuracyDrop: 0.25,
	fatigueMinTimed: 3,
	fatigueSlowdown: 1.5,
	overLimitFactor: 1.5,
	confidenceMinAnswers: 3,
	confidenceGap: 0.6,
	goneMinAnswers: 3,
	changeMinAnswers: 4,
	changeRate: 0.2,
} as const;

const MINUTE_MS = 60_000;
const EPSILON = 1e-9;
const atLeast = (value: number, threshold: number) => value >= threshold - EPSILON;

export type Score = { right: number; total: number };

export type ReportAttempt = {
	sessionId: string;
	objectiveCode: string;
	mode: EvidenceMode;
	itemType: ItemType;
	prompt: string;
	expected: string;
	response: string;
	correct: boolean;
	hintsUsed: number;
	responseMs?: number | null;
	createdAt: string;
};

export type ReportSession = {
	id: string;
	objectiveCode: string;
	kind: SessionKind;
	createdAt: string;
	updatedAt: string;
	completedAt: string | null;
	confidence?: Confidence | null;
	appVersion: string;
};

export type ReportEvent = { sessionId: string | null; name: LearningEventName; createdAt: string };

export type StatusChange = {
	objectiveCode: string;
	fromStatus: CompetencyStatus;
	toStatus: CompetencyStatus;
	createdAt: string;
};

/** One learner's evidence for one UTC day. Sprint rows must already be excluded. */
export type SessionDay = {
	day: string;
	sessions: readonly ReportSession[];
	attempts: readonly ReportAttempt[];
	events: readonly ReportEvent[];
	statusChanges: readonly StatusChange[];
	feeling: number | null;
	quietMode: boolean | null;
	limitMinutes: number;
};

export type PhaseScores = { [K in EvidenceMode]: Score | null };

export type StepReport = {
	key: string;
	code: string;
	title: string;
	kind: SessionKind;
	sessions: number;
	finished: boolean;
	phases: PhaseScores;
	hints: number;
	medianResponseMs: number | null;
	status: { from: CompetencyStatus; to: CompetencyStatus } | null;
};

export type MistakeTrend = "seen" | "new" | "persisting" | "gone";

export type MistakeReport = {
	pattern: MistakePattern;
	today: number;
	previous: number | null;
	trend: MistakeTrend;
	example: { prompt: string; response: string } | null;
};

export type Third = { score: Score; medianResponseMs: number | null };

export type FatigueReport = {
	answers: number;
	first: Third | null;
	last: Third | null;
	accuracyDropped: boolean;
	slowedDown: boolean;
	activeMs: number;
	limitMinutes: number;
	overLimit: boolean;
};

export type ConfidenceReport = {
	sessionId: string;
	code: string;
	title: string;
	kind: SessionKind;
	before: number | null;
	after: number;
	score: Score;
	gap: "over" | "under" | null;
};

export type StepChange = { code: string; title: string; today: Score; previous: Score };

export type SinceLast = {
	day: string;
	versions: string[];
	versionChanged: boolean;
	accuracy: { today: Score; previous: Score };
	improved: StepChange[];
	worse: StepChange[];
};

export type SessionReport = {
	day: string;
	versions: string[];
	answers: number;
	accuracy: Score;
	steps: StepReport[];
	mistakes: MistakeReport[];
	fatigue: FatigueReport;
	confidence: ConfidenceReport[];
	feeling: number | null;
	nova: { chatOpened: number; quietMode: boolean | null };
	lessonExits: number;
	audioReplays: number;
	sinceLast: SinceLast | null;
};

const T = SESSION_REPORT_THRESHOLDS;
const titleOf = (code: string) => getObjective(code)?.title ?? code;
const byTime = <R extends { createdAt: string }>(rows: readonly R[]) =>
	[...rows].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
const onDay = (iso: string, day: string) => {
	const at = new Date(iso);
	return !Number.isNaN(at.getTime()) && utcDay(at) === day;
};

export const scoreOf = (attempts: readonly { correct: boolean }[]): Score => ({
	right: attempts.filter((a) => a.correct).length,
	total: attempts.length,
});

const rateOf = (s: Score) => (s.total === 0 ? null : s.right / s.total);

export function median(values: readonly number[]): number | null {
	if (values.length === 0) return null;
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	return sorted.length % 2 === 1
		? (sorted[mid] as number)
		: ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

const timed = (attempts: readonly ReportAttempt[]) =>
	attempts.flatMap((a) => (typeof a.responseMs === "number" && Number.isFinite(a.responseMs) ? [a.responseMs] : []));

const MODES: readonly EvidenceMode[] = ["diagnostic", "guided", "independent", "review"];

function phaseScores(attempts: readonly ReportAttempt[]): PhaseScores {
	const scores = {} as PhaseScores;
	for (const mode of MODES) {
		const own = attempts.filter((a) => a.mode === mode);
		scores[mode] = own.length === 0 ? null : scoreOf(own);
	}
	return scores;
}

function statusOf(changes: readonly StatusChange[], code: string): StepReport["status"] {
	const own = byTime(changes.filter((c) => c.objectiveCode === code));
	const first = own[0];
	const last = own.at(-1);
	if (!first || !last || first.fromStatus === last.toStatus) return null;
	return { from: first.fromStatus, to: last.toStatus };
}

function dayAttempts(day: SessionDay) {
	const ids = new Set(day.sessions.map((s) => s.id));
	return byTime(day.attempts.filter((a) => ids.has(a.sessionId) && onDay(a.createdAt, day.day)));
}

/** One row per step and kind: a day's lesson, review and extra practice on the same step stay apart. */
function stepsOf(day: SessionDay, attempts: readonly ReportAttempt[]): StepReport[] {
	const kindOf = new Map(day.sessions.map((s) => [s.id, s]));
	const groups = new Map<string, { code: string; kind: SessionKind; ids: Set<string>; own: ReportAttempt[] }>();
	for (const a of attempts) {
		const session = kindOf.get(a.sessionId);
		if (!session) continue;
		const key = `${session.objectiveCode}:${session.kind}`;
		const group = groups.get(key) ?? { code: session.objectiveCode, kind: session.kind, ids: new Set(), own: [] };
		group.ids.add(session.id);
		group.own.push(a);
		groups.set(key, group);
	}
	const changesUsed = new Set<string>();
	return [...groups].map(([key, g]) => {
		const status = changesUsed.has(g.code) ? null : statusOf(day.statusChanges, g.code);
		changesUsed.add(g.code);
		return {
			key,
			code: g.code,
			title: titleOf(g.code),
			kind: g.kind,
			sessions: g.ids.size,
			finished: [...g.ids].every((id) => kindOf.get(id)?.completedAt !== null),
			phases: phaseScores(g.own),
			hints: g.own.reduce((n, a) => n + a.hintsUsed, 0),
			medianResponseMs: median(timed(g.own)),
			status,
		};
	});
}

type PatternCount = { count: number; objectives: Set<string>; example: ReportAttempt | null };

function patternsOf(attempts: readonly ReportAttempt[]): Map<MistakePattern, PatternCount> {
	const out = new Map<MistakePattern, PatternCount>();
	for (const a of attempts) {
		const pattern = attemptMistake(a);
		if (!pattern) continue;
		const entry = out.get(pattern) ?? { count: 0, objectives: new Set<string>(), example: null };
		entry.count += 1;
		entry.objectives.add(a.objectiveCode);
		entry.example ??= a;
		out.set(pattern, entry);
	}
	return out;
}

function mistakesOf(today: readonly ReportAttempt[], previous: readonly ReportAttempt[] | null): MistakeReport[] {
	const now = patternsOf(today);
	const before = previous ? patternsOf(previous) : new Map<MistakePattern, PatternCount>();
	const practised = (objectives: ReadonlySet<string>) =>
		today.filter((a) => objectives.has(a.objectiveCode)).length >= T.goneMinAnswers;
	const reports: MistakeReport[] = [];
	for (const [pattern, entry] of now) {
		const prev = previous ? (before.get(pattern)?.count ?? 0) : null;
		reports.push({
			pattern,
			today: entry.count,
			previous: prev,
			trend: prev === null ? "seen" : prev > 0 ? "persisting" : "new",
			example: entry.example ? { prompt: entry.example.prompt, response: entry.example.response } : null,
		});
	}
	for (const [pattern, entry] of before) {
		if (now.has(pattern) || !practised(entry.objectives)) continue;
		reports.push({ pattern, today: 0, previous: entry.count, trend: "gone", example: null });
	}
	const order: MistakeTrend[] = ["persisting", "new", "seen", "gone"];
	return reports.sort((a, b) => order.indexOf(a.trend) - order.indexOf(b.trend) || b.today - a.today);
}

function third(attempts: readonly ReportAttempt[]): Third {
	const times = timed(attempts);
	return { score: scoreOf(attempts), medianResponseMs: times.length >= T.fatigueMinTimed ? median(times) : null };
}

function fatigueOf(day: SessionDay, attempts: readonly ReportAttempt[]): FatigueReport {
	const times = [
		...day.sessions.flatMap((s) => [s.createdAt, s.updatedAt]).filter((at) => onDay(at, day.day)),
		...attempts.map((a) => a.createdAt),
	]
		.map((at) => Date.parse(at))
		.filter((t) => !Number.isNaN(t))
		.sort((a, b) => a - b);
	const activeMs = activeTime(times);
	const overLimit = activeMs >= day.limitMinutes * MINUTE_MS * T.overLimitFactor;
	const base = { answers: attempts.length, activeMs, limitMinutes: day.limitMinutes, overLimit };
	if (attempts.length < T.fatigueMinAnswers) {
		return { ...base, first: null, last: null, accuracyDropped: false, slowedDown: false };
	}
	const size = Math.floor(attempts.length / 3);
	const first = third(attempts.slice(0, size));
	const last = third(attempts.slice(-size));
	const drop = (rateOf(first.score) ?? 0) - (rateOf(last.score) ?? 0);
	const slowedDown =
		first.medianResponseMs !== null &&
		last.medianResponseMs !== null &&
		first.medianResponseMs > 0 &&
		last.medianResponseMs / first.medianResponseMs >= T.fatigueSlowdown;
	const enough = attempts.length >= T.fatigueFlagMinAnswers;
	return {
		...base,
		first,
		last,
		accuracyDropped: enough && atLeast(drop, T.fatigueAccuracyDrop),
		slowedDown: enough && slowedDown,
	};
}

function confidenceOf(day: SessionDay, attempts: readonly ReportAttempt[]): ConfidenceReport[] {
	return day.sessions.flatMap((s) => {
		const after = s.confidence?.after;
		if (after === undefined || !onDay(s.createdAt, day.day) || !onDay(s.updatedAt, day.day)) return [];
		const mode: EvidenceMode = s.kind === "review" ? "review" : "independent";
		const own = attempts.filter((a) => a.sessionId === s.id && a.mode === mode);
		if (own.length < T.confidenceMinAnswers) return [];
		const score = scoreOf(own);
		const gap = (rateOf(score) ?? 0) - (after - 1) / 4;
		return [
			{
				sessionId: s.id,
				code: s.objectiveCode,
				title: titleOf(s.objectiveCode),
				kind: s.kind,
				before: s.confidence?.before ?? null,
				after,
				score,
				gap: atLeast(-gap, T.confidenceGap) ? "over" : atLeast(gap, T.confidenceGap) ? "under" : null,
			},
		];
	});
}

const versionsOf = (day: SessionDay, attempts: readonly ReportAttempt[]) => {
	const used = new Set(attempts.map((a) => a.sessionId));
	return [...new Set(day.sessions.filter((s) => used.has(s.id)).map((s) => s.appVersion))].sort();
};

function perObjective(attempts: readonly ReportAttempt[]): Map<string, Score> {
	const out = new Map<string, Score>();
	for (const a of attempts) {
		const s = out.get(a.objectiveCode) ?? { right: 0, total: 0 };
		out.set(a.objectiveCode, { right: s.right + (a.correct ? 1 : 0), total: s.total + 1 });
	}
	return out;
}

function sinceLastOf(
	today: readonly ReportAttempt[],
	versions: string[],
	previous: SessionDay,
	prevAttempts: readonly ReportAttempt[],
): SinceLast {
	const prevVersions = versionsOf(previous, prevAttempts);
	const now = perObjective(today);
	const before = perObjective(prevAttempts);
	const changes: (StepChange & { delta: number })[] = [];
	for (const [code, score] of now) {
		const prev = before.get(code);
		if (!prev || score.total < T.changeMinAnswers || prev.total < T.changeMinAnswers) continue;
		const delta = (rateOf(score) ?? 0) - (rateOf(prev) ?? 0);
		changes.push({ code, title: titleOf(code), today: score, previous: prev, delta });
	}
	const strip = ({ delta: _, ...c }: StepChange & { delta: number }): StepChange => c;
	return {
		day: previous.day,
		versions: prevVersions,
		versionChanged: versions.join() !== prevVersions.join(),
		accuracy: { today: scoreOf(today), previous: scoreOf(prevAttempts) },
		improved: changes
			.filter((c) => atLeast(c.delta, T.changeRate))
			.sort((a, b) => b.delta - a.delta)
			.map(strip),
		worse: changes
			.filter((c) => atLeast(-c.delta, T.changeRate))
			.sort((a, b) => a.delta - b.delta)
			.map(strip),
	};
}

/** Rule-based report on one day of practice, compared with the previous day that has evidence. No model call. */
export function sessionReport(today: SessionDay, previous: SessionDay | null): SessionReport {
	const attempts = dayAttempts(today);
	const prevAttempts = previous ? dayAttempts(previous) : null;
	const comparable = previous && prevAttempts && prevAttempts.length > 0 ? previous : null;
	const versions = versionsOf(today, attempts);
	const events = today.events.filter((e) => onDay(e.createdAt, today.day));
	const count = (name: LearningEventName) => events.filter((e) => e.name === name).length;
	return {
		day: today.day,
		versions,
		answers: attempts.length,
		accuracy: scoreOf(attempts),
		steps: stepsOf(today, attempts),
		mistakes: mistakesOf(attempts, comparable ? prevAttempts : null),
		fatigue: fatigueOf(today, attempts),
		confidence: confidenceOf(today, attempts),
		feeling: today.feeling,
		nova: { chatOpened: count("chat_opened"), quietMode: today.quietMode },
		lessonExits: count("lesson_exit"),
		audioReplays: count("audio_replayed"),
		sinceLast: comparable && prevAttempts ? sinceLastOf(attempts, versions, comparable, prevAttempts) : null,
	};
}
