import type { EvidenceMode, ItemType, LessonPhase, SessionKind } from "#/domain/types";
import { normaliseNumeric, normaliseText } from "./grading";
import { DEFAULT_POLICY, type MasteryPolicy, summariseSessions } from "./mastery";
import { countFailedAssessments, STUCK_AFTER_FAILED_ASSESSMENTS } from "./programme";

export const UNKNOWN_TEMPLATE = "unknown";

/** Every rule threshold and sample floor; a rule never fires below its floor. */
export const INSIGHT_THRESHOLDS = {
	lowAccuracy: { below: 0.6, minAttempts: 20 },
	slow: { ratio: 2, minTimed: 10 },
	dropOff: { above: 0.3, minEntered: 10 },
	repeatedWrong: { share: 0.25, minErrors: 8 },
	topWrongAnswers: 5,
} as const;

export type InsightThresholds = typeof INSIGHT_THRESHOLDS;

export type InsightAttempt = {
	studentId: string;
	sessionId: string;
	objectiveCode: string;
	mode: EvidenceMode;
	itemType: ItemType;
	templateKey: string | null;
	prompt: string;
	expected: string;
	response: string;
	correct: boolean;
	hintsUsed: number;
	responseMs: number | null;
	createdAt: string;
};

export type InsightSession = {
	id: string;
	objectiveCode: string;
	kind: SessionKind;
	phase: string;
	completedAt: string | null;
};

export type InsightEvent = {
	name: "lesson_exit" | "chat_opened";
	sessionId: string | null;
	objectiveCode: string | null;
	templateKey: string | null;
	phase: string | null;
};

export type InsightReview = { objectiveCode: string; dueAt: string };

export type InsightInput = {
	/** Evidence attempts created in the window. */
	attempts: readonly InsightAttempt[];
	/** Sessions created in the window: they feed the lesson funnel. */
	sessions: readonly InsightSession[];
	/** Sessions started before the window that its attempts or events belong to. */
	attemptSessions: readonly InsightSession[];
	events: readonly InsightEvent[];
	/** Pending reviews as of `now`, not windowed. */
	pendingReviews: readonly InsightReview[];
	now: Date;
	policy?: MasteryPolicy;
	thresholds?: InsightThresholds;
};

export type WrongAnswer = { answer: string; count: number };

export type ItemStats = {
	attempts: number;
	correct: number;
	accuracy: number | null;
	meanHints: number | null;
	/** Over timed attempts only; `null` when none was timed. */
	medianResponseMs: number | null;
	timed: number;
	errors: number;
	topWrongAnswers: WrongAnswer[];
	chatOpens: number;
};

export type TemplateInsight = ItemStats & { templateKey: string; objectiveCode: string };

export const FUNNEL_STAGES = ["started", "instruction", "guided", "independent", "completed"] as const;
export type FunnelStage = (typeof FUNNEL_STAGES)[number];

export type ObjectiveInsight = ItemStats & {
	objectiveCode: string;
	/** Lesson sessions only: review and extra sessions skip phases. */
	funnel: { stage: FunnelStage; sessions: number }[];
	exits: { phase: string; count: number }[];
	/** Learners whose last independent checks in the window failed at least twice in a row. */
	stuckLearners: number;
	/** As of `now`, not windowed. */
	reviewBacklog: { pending: number; due: number };
};

export type FiredRule =
	| { rule: "low_accuracy"; accuracy: number; attempts: number; severity: number }
	| { rule: "slow"; medianResponseMs: number; objectiveMedianMs: number; ratio: number; severity: number }
	| { rule: "drop_off"; from: FunnelStage; to: FunnelStage; rate: number; entered: number; severity: number }
	| { rule: "repeated_wrong"; answer: string; count: number; errors: number; share: number; severity: number };

export type CandidateTarget =
	| { kind: "template"; templateKey: string; objectiveCode: string }
	| { kind: "objective"; objectiveCode: string };

export type ImprovementCandidate = {
	target: CandidateTarget;
	rules: FiredRule[];
	/** Largest relative excess over a threshold among the fired rules. */
	severity: number;
	volume: number;
};

export type InsightsReport = {
	objectives: ObjectiveInsight[];
	templates: TemplateInsight[];
	candidates: ImprovementCandidate[];
};

const PHASE_RANK: Partial<Record<LessonPhase, number>> = {
	diagnostic: 0,
	instruction: 1,
	guided: 2,
	independent: 3,
	complete: 4,
};

export const templateKeyOf = (a: Pick<InsightAttempt, "templateKey">) => a.templateKey || UNKNOWN_TEMPLATE;

export function median(values: readonly number[]): number | null {
	if (values.length === 0) return null;
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	return sorted.length % 2 === 1
		? (sorted[mid] as number)
		: ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

function countBy<T>(rows: readonly T[], key: (row: T) => string | null): Map<string, number> {
	const out = new Map<string, number>();
	for (const r of rows) {
		const k = key(r);
		if (k !== null) out.set(k, (out.get(k) ?? 0) + 1);
	}
	return out;
}

function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
	const out = new Map<string, T[]>();
	for (const r of rows) {
		const k = key(r);
		const list = out.get(k);
		if (list) list.push(r);
		else out.set(k, [r]);
	}
	return out;
}

const byCountThenKey = (a: [string, number], b: [string, number]) => b[1] - a[1] || a[0].localeCompare(b[0]);

/** Groups answers the grader treats as equal: "1,000" and "1000" are one wrong answer. */
export function wrongAnswerKey(response: string): string {
	const n = normaliseNumeric(response);
	return n === null ? normaliseText(response) : String(n);
}

function wrongAnswers(attempts: readonly InsightAttempt[]): WrongAnswer[] {
	return [
		...countBy(
			attempts.filter((a) => !a.correct),
			(a) => wrongAnswerKey(a.response),
		),
	]
		.sort(byCountThenKey)
		.map(([answer, count]) => ({ answer, count }));
}

function itemStats(attempts: readonly InsightAttempt[], chatOpens: number, top: number): ItemStats {
	const correct = attempts.filter((a) => a.correct).length;
	const times = attempts.flatMap((a) => (a.responseMs === null ? [] : [a.responseMs]));
	const n = attempts.length;
	return {
		attempts: n,
		correct,
		accuracy: n === 0 ? null : correct / n,
		meanHints: n === 0 ? null : attempts.reduce((s, a) => s + a.hintsUsed, 0) / n,
		medianResponseMs: median(times),
		timed: times.length,
		errors: n - correct,
		topWrongAnswers: wrongAnswers(attempts).slice(0, top),
		chatOpens,
	};
}

function funnelOf(sessions: readonly InsightSession[]): ObjectiveInsight["funnel"] {
	const lessons = sessions.filter((s) => s.kind === "lesson");
	const rank = (s: InsightSession) => PHASE_RANK[s.phase as LessonPhase] ?? 0;
	const reached: Record<FunnelStage, number> = {
		started: lessons.length,
		instruction: lessons.filter((s) => rank(s) >= 1).length,
		guided: lessons.filter((s) => rank(s) >= 2).length,
		independent: lessons.filter((s) => rank(s) >= 3).length,
		completed: lessons.filter((s) => s.completedAt !== null).length,
	};
	return FUNNEL_STAGES.map((stage) => ({ stage, sessions: reached[stage] }));
}

function stuckLearners(
	attempts: readonly InsightAttempt[],
	completed: ReadonlySet<string>,
	policy: MasteryPolicy,
): number {
	const byLearner = groupBy(
		attempts.filter((a) => completed.has(a.sessionId)),
		(a) => a.studentId,
	);
	return [...byLearner.values()].filter(
		(rows) => countFailedAssessments(summariseSessions(rows), policy) >= STUCK_AFTER_FAILED_ASSESSMENTS,
	).length;
}

function templateRules(t: TemplateInsight, objectiveMedianMs: number | null, th: InsightThresholds): FiredRule[] {
	const rules: FiredRule[] = [];
	if (t.accuracy !== null && t.attempts >= th.lowAccuracy.minAttempts && t.accuracy < th.lowAccuracy.below) {
		rules.push({
			rule: "low_accuracy",
			accuracy: t.accuracy,
			attempts: t.attempts,
			severity: (th.lowAccuracy.below - t.accuracy) / th.lowAccuracy.below,
		});
	}
	if (t.medianResponseMs !== null && objectiveMedianMs && t.timed >= th.slow.minTimed) {
		const ratio = t.medianResponseMs / objectiveMedianMs;
		if (ratio > th.slow.ratio) {
			rules.push({
				rule: "slow",
				medianResponseMs: t.medianResponseMs,
				objectiveMedianMs,
				ratio,
				severity: (ratio - th.slow.ratio) / th.slow.ratio,
			});
		}
	}
	const top = t.topWrongAnswers[0];
	if (top && t.errors >= th.repeatedWrong.minErrors) {
		const share = top.count / t.errors;
		if (share >= th.repeatedWrong.share) {
			rules.push({
				rule: "repeated_wrong",
				answer: top.answer,
				count: top.count,
				errors: t.errors,
				share,
				severity: (share - th.repeatedWrong.share) / th.repeatedWrong.share,
			});
		}
	}
	return rules;
}

function dropOffRule(funnel: ObjectiveInsight["funnel"], th: InsightThresholds): FiredRule | null {
	let worst: FiredRule | null = null;
	for (let i = 0; i < funnel.length - 1; i++) {
		const from = funnel[i] as ObjectiveInsight["funnel"][number];
		const to = funnel[i + 1] as ObjectiveInsight["funnel"][number];
		if (from.sessions < th.dropOff.minEntered) continue;
		const rate = (from.sessions - to.sessions) / from.sessions;
		if (rate <= th.dropOff.above) continue;
		const severity = (rate - th.dropOff.above) / th.dropOff.above;
		if (!worst || severity > worst.severity) {
			worst = { rule: "drop_off", from: from.stage, to: to.stage, rate, entered: from.sessions, severity };
		}
	}
	return worst;
}

const targetKey = (t: CandidateTarget) =>
	t.kind === "template" ? `template:${t.templateKey}` : `objective:${t.objectiveCode}`;

export function rankCandidates(candidates: readonly ImprovementCandidate[]): ImprovementCandidate[] {
	return [...candidates].sort(
		(a, b) => b.severity - a.severity || b.volume - a.volume || targetKey(a.target).localeCompare(targetKey(b.target)),
	);
}

/** Rule-based aggregates over one window; no model reads the data (roadmap D3). */
export function buildInsights(input: InsightInput): InsightsReport {
	const th = input.thresholds ?? INSIGHT_THRESHOLDS;
	const policy = input.policy ?? DEFAULT_POLICY;
	const top = th.topWrongAnswers;
	const now = input.now.toISOString();
	const allSessions = [...input.sessions, ...input.attemptSessions];
	const completed = new Set(allSessions.filter((s) => s.completedAt !== null).map((s) => s.id));
	const sessionObjective = new Map(allSessions.map((s) => [s.id, s.objectiveCode]));
	const exitObjective = (e: InsightEvent) =>
		(e.sessionId ? sessionObjective.get(e.sessionId) : undefined) ?? e.objectiveCode;
	const chats = input.events.filter((e) => e.name === "chat_opened");
	const chatsByTemplate = countBy(chats, (e) => e.templateKey ?? UNKNOWN_TEMPLATE);
	const chatsByObjective = countBy(chats, (e) => e.objectiveCode);
	const exits = input.events.filter((e) => e.name === "lesson_exit" && exitObjective(e) !== null);
	const exitsByObjective = groupBy(exits, (e) => exitObjective(e) as string);
	const attemptsByObjective = groupBy(input.attempts, (a) => a.objectiveCode);
	const sessionsByObjective = groupBy(input.sessions, (s) => s.objectiveCode);
	const reviewsByObjective = groupBy(input.pendingReviews, (r) => r.objectiveCode);

	const codes = [
		...new Set([...attemptsByObjective.keys(), ...sessionsByObjective.keys(), ...reviewsByObjective.keys()]),
	].sort();

	const objectives: ObjectiveInsight[] = codes.map((code) => {
		const attempts = attemptsByObjective.get(code) ?? [];
		const reviews = reviewsByObjective.get(code) ?? [];
		return {
			objectiveCode: code,
			...itemStats(attempts, chatsByObjective.get(code) ?? 0, top),
			funnel: funnelOf(sessionsByObjective.get(code) ?? []),
			exits: [...countBy(exitsByObjective.get(code) ?? [], (e) => e.phase ?? "unknown")]
				.sort(byCountThenKey)
				.map(([phase, count]) => ({ phase, count })),
			stuckLearners: stuckLearners(attempts, completed, policy),
			reviewBacklog: { pending: reviews.length, due: reviews.filter((r) => r.dueAt <= now).length },
		};
	});

	const templates: TemplateInsight[] = [
		...groupBy(input.attempts, (a) => `${a.objectiveCode}\u0000${templateKeyOf(a)}`),
	]
		.map(([, attempts]) => {
			const first = attempts[0] as InsightAttempt;
			const templateKey = templateKeyOf(first);
			return {
				templateKey,
				objectiveCode: first.objectiveCode,
				...itemStats(attempts, templateKey === UNKNOWN_TEMPLATE ? 0 : (chatsByTemplate.get(templateKey) ?? 0), top),
			};
		})
		.sort((a, b) => a.objectiveCode.localeCompare(b.objectiveCode) || a.templateKey.localeCompare(b.templateKey));

	const objectiveMedian = new Map(objectives.map((o) => [o.objectiveCode, o.medianResponseMs]));
	const candidates: ImprovementCandidate[] = [];
	for (const t of templates) {
		if (t.templateKey === UNKNOWN_TEMPLATE) continue;
		const rules = templateRules(t, objectiveMedian.get(t.objectiveCode) ?? null, th);
		if (rules.length === 0) continue;
		candidates.push({
			target: { kind: "template", templateKey: t.templateKey, objectiveCode: t.objectiveCode },
			rules,
			severity: Math.max(...rules.map((r) => r.severity)),
			volume: t.attempts,
		});
	}
	for (const o of objectives) {
		const rule = dropOffRule(o.funnel, th);
		if (!rule) continue;
		candidates.push({
			target: { kind: "objective", objectiveCode: o.objectiveCode },
			rules: [rule],
			severity: rule.severity,
			volume: o.funnel[0]?.sessions ?? 0,
		});
	}

	return { objectives, templates, candidates: rankCandidates(candidates) };
}
