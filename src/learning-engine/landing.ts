import type { CompetencyStatus, EvidenceMode, LessonPhase } from "#/domain/types";
import { FLIGHT_STEPS, flightStep } from "./flight";
import { keptRoundingTail } from "./misconception-feedback";
import { utcDay } from "./time-box";

export type TodayScore = { right: number; answered: number };
export type ConfidenceChange = { before: number; after: number };
export type StepProgress = { done: number; total: number };

type ScoredAttempt = { mode: EvidenceMode; correct: boolean; createdAt: string };

const onDay = (iso: string, day: string) => {
	const at = new Date(iso);
	return !Number.isNaN(at.getTime()) && utcDay(at) === day;
};

/** Right / answered across today's course sessions; sprint rows are never evidence, so they never reach here. */
export function todayScore(attempts: readonly ScoredAttempt[], now: Date): TodayScore | null {
	const day = utcDay(now);
	const today = attempts.filter((a) => onDay(a.createdAt, day));
	if (today.length === 0) return null;
	return { right: today.filter((a) => a.correct).length, answered: today.length };
}

type RatedSession = { updatedAt: string; confidence?: { before?: number; after?: number } | null };

/** The latest session today with both a check-in and a check-out; mixing sessions would compare different steps. */
export function todayConfidence(sessions: readonly RatedSession[]): ConfidenceChange | null {
	const rated = sessions
		.filter((s) => s.confidence?.before !== undefined && s.confidence?.after !== undefined)
		.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
		.at(-1);
	if (!rated?.confidence) return null;
	const { before, after } = rated.confidence;
	return before === undefined || after === undefined ? null : { before, after };
}

type ProgressState = { kind: string; phase: string; index: number; items: readonly unknown[] };

/** Lessons count flight steps passed; a review counts its questions answered. */
export function stepProgress(state: ProgressState | null | undefined): StepProgress | null {
	if (!state) return null;
	if (state.kind === "review") {
		const done = Math.min(state.index, state.items.length);
		return done > 0 ? { done, total: state.items.length } : null;
	}
	const done = flightStep(state.phase as LessonPhase);
	return done === null || done === 0 || done >= FLIGHT_STEPS.length ? null : { done, total: FLIGHT_STEPS.length };
}

type WellAttempt = ScoredAttempt & {
	objectiveCode: string;
	prompt: string;
	expected: string;
	response: string;
	hintsUsed: number;
};

type SecuredEvent = {
	objectiveCode: string;
	fromStatus: CompetencyStatus;
	toStatus: CompetencyStatus;
	actor: "system" | "parent";
	createdAt: string;
};

export type WentWellInput = {
	attempts: readonly WellAttempt[];
	secured: readonly SecuredEvent[];
	titleOf: (objectiveCode: string) => string;
	now: Date;
};

const MIN_CLEAN_AFTER_SLIP = 2;
const MIN_SOLO_ANSWERS = 3;
const ADVANCED: ReadonlySet<CompetencyStatus> = new Set(["secure", "mastered"]);

function slipNotRepeated(attempts: readonly WellAttempt[]): string | null {
	let lastSlip = -1;
	attempts.forEach((a, i) => {
		if (!a.correct && keptRoundingTail(a) !== null) lastSlip = i;
	});
	if (lastSlip < 0) return null;
	const code = attempts[lastSlip]?.objectiveCode;
	const after = attempts.slice(lastSlip + 1).filter((a) => a.objectiveCode === code);
	if (after.length < MIN_CLEAN_AFTER_SLIP || after.some((a) => keptRoundingTail(a) !== null)) return null;
	const right = after.filter((a) => a.correct).length;
	if (right < MIN_CLEAN_AFTER_SLIP) return null;
	return `Keeping the digits after the rounding place did not come back: ${right} of the next ${after.length} rounding answers were right.`;
}

function newlySecured(secured: readonly SecuredEvent[], day: string, titleOf: (code: string) => string) {
	const latest = secured
		.filter(
			(e) => e.actor === "system" && ADVANCED.has(e.toStatus) && !ADVANCED.has(e.fromStatus) && onDay(e.createdAt, day),
		)
		.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
		.at(-1);
	if (!latest) return null;
	return `${titleOf(latest.objectiveCode)} is now ${latest.toStatus === "mastered" ? "Lasting" : "Secure"}.`;
}

function cleanSolo(attempts: readonly WellAttempt[]): string | null {
	const solo = attempts.filter((a) => a.mode === "independent");
	if (solo.length < MIN_SOLO_ANSWERS || solo.some((a) => !a.correct)) return null;
	return `All ${solo.length} solo-flight answers were right.`;
}

/** One factual sentence on what went well today, or null when the data says nothing worth saying. */
export function wentWell({ attempts, secured, titleOf, now }: WentWellInput): string | null {
	const day = utcDay(now);
	const today = attempts.filter((a) => onDay(a.createdAt, day)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
	return slipNotRepeated(today) ?? newlySecured(secured, day, titleOf) ?? cleanSolo(today);
}
