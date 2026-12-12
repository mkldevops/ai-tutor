import type { EvidenceMode } from "#/domain/types";
import { utcDay } from "./time-box";

export const FOCUS_STREAK_SEGMENTS = 5;

const STREAK_MODES: ReadonlySet<EvidenceMode> = new Set(["guided", "independent"]);

export type StreakAnswer = { mode: EvidenceMode; correct: boolean; hintsUsed: number };

export type FocusStreak = { current: number; best: number };

export function focusStreak(answers: readonly StreakAnswer[], pendingHints = 0): FocusStreak {
	let current = 0;
	let best = 0;
	for (const answer of answers) {
		if (!STREAK_MODES.has(answer.mode)) continue;
		current = answer.correct && answer.hintsUsed === 0 ? current + 1 : 0;
		best = Math.max(best, current);
	}
	return { current: pendingHints > 0 ? 0 : current, best };
}

export type DatedStreakAnswer = StreakAnswer & { sessionId: string; createdAt: string };

export function bestStreakOn(answers: readonly DatedStreakAnswer[], now: Date): number {
	const day = utcDay(now);
	const bySession = new Map<string, DatedStreakAnswer[]>();
	for (const answer of answers) {
		const at = new Date(answer.createdAt);
		if (Number.isNaN(at.getTime()) || utcDay(at) !== day) continue;
		bySession.set(answer.sessionId, [...(bySession.get(answer.sessionId) ?? []), answer]);
	}
	let best = 0;
	for (const list of bySession.values()) {
		const ordered = [...list].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
		best = Math.max(best, focusStreak(ordered).best);
	}
	return best;
}

export const streakSegments = (current: number) => Math.min(current, FOCUS_STREAK_SEGMENTS);
