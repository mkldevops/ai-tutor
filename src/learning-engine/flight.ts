import type { LessonPhase } from "#/domain/types";

export const FLIGHT_STEPS = ["Lesson", "Check", "Practise", "Solo flight"] as const;

const STEP_INDEX: Partial<Record<LessonPhase, number>> = {
	instruction: 0,
	diagnostic: 1,
	guided: 2,
	independent: 3,
	complete: FLIGHT_STEPS.length,
};

export function flightStep(phase: LessonPhase): number | null {
	return STEP_INDEX[phase] ?? null;
}
