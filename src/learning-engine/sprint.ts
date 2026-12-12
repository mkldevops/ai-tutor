import { createRng, generateItem, hashSeed, supportedTypes } from "#/curriculum/generators";
import type { AttemptMode, CompetencyStatus, EvidenceMode, Item, ItemType, SprintRunPreference } from "#/domain/types";
import { questionKey } from "./mastery";

export const SPRINT_SECONDS = 60;
export const SPRINT_MS = SPRINT_SECONDS * 1000;
export const SPRINT_GRACE_MS = 3000;
export const SPRINT_ANNOUNCE_AT_SECONDS = 10;
export const SPRINT_MAX_ITEMS = 120;

const SPRINT_STATUSES: ReadonlySet<CompetencyStatus> = new Set(["secure", "mastered"]);
const SPRINT_SKIPPED_TYPES: ReadonlySet<ItemType> = new Set(["digit_slide"]);
const MAX_FRESH_TRIES = 16;

export type SprintRun = SprintRunPreference;

export type SprintScore = { right: number; answered: number };

export function sprintTypes(objectiveCode: string): ItemType[] {
	return supportedTypes(objectiveCode).filter((t) => !SPRINT_SKIPPED_TYPES.has(t));
}

export function sprintSteps(
	steps: readonly { objectiveCode: string }[],
	statuses: ReadonlyMap<string, CompetencyStatus>,
	hasGenerator: (objectiveCode: string) => boolean,
): string[] {
	return steps
		.map((s) => s.objectiveCode)
		.filter((code) => SPRINT_STATUSES.has(statuses.get(code) ?? "not_started"))
		.filter((code) => hasGenerator(code) && sprintTypes(code).length > 0);
}

export function sprintItem(
	seed: string,
	position: number,
	codes: readonly string[],
	seen: ReadonlySet<string> = new Set(),
): Item {
	if (codes.length === 0) throw new Error("No step is ready for a sprint");
	let first: Item | null = null;
	for (let tries = 0; tries < MAX_FRESH_TRIES; tries++) {
		const rng = createRng(hashSeed(`${seed}:${position}:${tries}`));
		const code = codes[Math.floor(rng() * codes.length)] as string;
		const types = sprintTypes(code);
		const type = types[Math.floor(rng() * types.length)] as ItemType;
		const item = generateItem(code, { rng, difficulty: 2, type, id: `sprint-${position}` });
		first ??= item;
		if (!seen.has(questionKey(item.prompt, item.answer))) return item;
	}
	return first as Item;
}

export const sprintDeadline = (run: Pick<SprintRun, "startedAt">) => Date.parse(run.startedAt) + SPRINT_MS;

export function sprintRemainingMs(run: Pick<SprintRun, "startedAt">, now: Date): number {
	return Math.max(0, sprintDeadline(run) - now.getTime());
}

export function acceptsAnswer(run: Pick<SprintRun, "startedAt">, now: Date): boolean {
	return now.getTime() <= sprintDeadline(run) + SPRINT_GRACE_MS;
}

export function isSprintOver(run: Pick<SprintRun, "startedAt">, now: Date): boolean {
	return now.getTime() >= sprintDeadline(run);
}

export function sprintScore(attempts: readonly { correct: boolean }[]): SprintScore {
	return { right: attempts.filter((a) => a.correct).length, answered: attempts.length };
}

export const isSprintAttempt = (a: { mode: AttemptMode }) => a.mode === "sprint";

export function evidenceAttempts<T extends { mode: AttemptMode }>(
	attempts: readonly T[],
): (T & { mode: EvidenceMode })[] {
	return attempts.filter((a): a is T & { mode: EvidenceMode } => a.mode !== "sprint");
}
