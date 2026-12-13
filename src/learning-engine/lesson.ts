import { getObjective } from "#/curriculum/england-nc";
import { createRng, generateItem, hashSeed, supportedTypes } from "#/curriculum/generators";
import type { EvidenceMode, Item, ItemType, LessonPhase, PublicItem, SessionKind } from "#/domain/types";
import { toPublicItem } from "#/domain/types";
import { gradeResponse, isAmericanSpelling } from "./grading";
import { answerKey, questionKey } from "./mastery";
import { type KeptTail, misconceptionFeedback } from "./misconception-feedback";

export const LESSON_SIZES = {
	diagnosticPrereq: 2,
	diagnosticTarget: 2,
	guided: 5,
	independent: 6,
	review: 4,
} as const;

export type LessonLogEntry = {
	itemId: string;
	objectiveCode: string;
	mode: EvidenceMode;
	itemType: ItemType;
	correct: boolean;
	hintsUsed: number;
	prompt: string;
	expected: string;
};

export type LessonState = {
	kind: SessionKind;
	objectiveCode: string;
	prerequisiteCodes: string[];
	seed: string;
	phase: LessonPhase;
	items: Item[];
	index: number;
	difficulty: 1 | 2 | 3;
	counter: number;
	consecutiveWrong: number;
	hintsShown: number;
	weakPrerequisites: string[];
	reteachPrerequisites?: string[];
	seenQuestions?: string[];
	log: LessonLogEntry[];
	taught?: boolean;
};

export const MAX_UNIQUE_ATTEMPTS = 32;

export type Feedback = {
	correct: boolean;
	message: string;
	workedSolution?: string;
	alternativeExplanation?: string;
	question?: string;
	yourAnswer?: string;
	correctAnswer?: string;
	hint?: string;
	keptTail?: KeptTail;
};

export type LessonView = {
	kind: SessionKind;
	objectiveCode: string;
	phase: LessonPhase;
	item: PublicItem | null;
	position: number;
	total: number;
	canHint: boolean;
	explanation: string[] | null;
	explanationSteps: ExplanationStep[] | null;
};

export type ExplanationStep = { reminder: boolean; text: string };

const modeForPhase = (phase: LessonPhase): EvidenceMode => {
	switch (phase) {
		case "diagnostic":
			return "diagnostic";
		case "guided":
			return "guided";
		case "independent":
			return "independent";
		case "review":
			return "review";
		default:
			throw new Error(`Phase ${phase} has no items`);
	}
};

function generateAt(state: LessonState, objectiveCode: string, difficulty: 1 | 2 | 3, type?: ItemType): Item {
	const rng = createRng(hashSeed(`${state.seed}:${state.counter}`));
	state.counter += 1;
	return generateItem(objectiveCode, {
		rng,
		difficulty,
		...(type ? { type } : {}),
		id: `${state.phase}-${state.counter}`,
	});
}

const itemKey = (item: Item) => questionKey(item.prompt, item.answer);

function freshItem(
	state: LessonState,
	objectiveCode: string,
	difficulty: 1 | 2 | 3,
	type: ItemType | undefined,
	seen: ReadonlySet<string>,
	seenAnswers: ReadonlySet<string>,
): { best: Item | null; any: Item } {
	let any: Item | null = null;
	let newQuestion: Item | null = null;
	for (let tries = 0; tries < MAX_UNIQUE_ATTEMPTS; tries++) {
		const item = generateAt(state, objectiveCode, difficulty, type);
		any ??= item;
		if (seen.has(itemKey(item))) continue;
		if (!seenAnswers.has(answerKey(item.answer))) return { best: item, any };
		newQuestion ??= item;
	}
	return { best: newQuestion, any: any as Item };
}

function nextItem(state: LessonState, objectiveCode: string, difficulty: 1 | 2 | 3, type?: ItemType): Item {
	const seen = new Set(state.seenQuestions ?? state.items.map((i) => itemKey(i)));
	const seenAnswers = new Set([...seen].map((k) => k.split("\u0000")[1] ?? ""));
	const types = type ? [type, ...supportedTypes(objectiveCode).filter((t) => t !== type)] : [undefined];
	let first: Item | null = null;
	let item: Item | null = null;
	for (const t of types) {
		const found = freshItem(state, objectiveCode, difficulty, t, seen, seenAnswers);
		first ??= found.any;
		if (found.best) {
			item = found.best;
			break;
		}
	}
	const chosen = item ?? (first as Item);
	seen.add(itemKey(chosen));
	state.seenQuestions = [...seen];
	return chosen;
}

function mixedSet(state: LessonState, count: number, difficulty: 1 | 2 | 3): Item[] {
	const types = supportedTypes(state.objectiveCode);
	return Array.from({ length: count }, (_, i) =>
		nextItem(state, state.objectiveCode, difficulty, types[i % types.length]),
	);
}

/** Guided practice opens on the digit slide where the objective has one, so the movement is seen before typed answers. */
const guidedOpening = (objectiveCode: string): ItemType | undefined =>
	supportedTypes(objectiveCode).includes("digit_slide") ? "digit_slide" : undefined;

const initialPhase = (kind: SessionKind): LessonPhase =>
	kind === "review" ? "review" : kind === "extra" ? "guided" : "instruction";

export function startLesson(args: {
	kind: SessionKind;
	objectiveCode: string;
	prerequisiteCodes: string[];
	seed: string;
	reteachPrerequisites?: string[];
}): LessonState {
	const { reteachPrerequisites = [], ...rest } = args;
	const state: LessonState = {
		...rest,
		phase: initialPhase(args.kind),
		items: [],
		index: 0,
		difficulty: 2,
		counter: 0,
		consecutiveWrong: 0,
		hintsShown: 0,
		weakPrerequisites: [],
		...(reteachPrerequisites.length > 0
			? { reteachPrerequisites: args.prerequisiteCodes.filter((c) => reteachPrerequisites.includes(c)) }
			: {}),
		seenQuestions: [],
		log: [],
	};
	if (args.kind === "review") {
		state.items = mixedSet(state, LESSON_SIZES.review, 2);
		return state;
	}
	if (args.kind === "extra") {
		state.prerequisiteCodes = [];
		state.items = [nextItem(state, state.objectiveCode, state.difficulty, guidedOpening(state.objectiveCode))];
		return state;
	}
	return state;
}

function checkItems(state: LessonState): Item[] {
	const items: Item[] = [];
	for (let i = 0; i < LESSON_SIZES.diagnosticTarget; i++) {
		items.push(nextItem(state, state.objectiveCode, 1));
	}
	for (const code of state.prerequisiteCodes) {
		for (let i = 0; i < LESSON_SIZES.diagnosticPrereq; i++) items.push(nextItem(state, code, 2));
	}
	return items;
}

const checkDone = (state: LessonState) => state.log.some((l) => l.mode === "diagnostic");

function startGuided(state: LessonState): LessonState {
	const next: LessonState = { ...state, phase: "guided", index: 0, items: [], hintsShown: 0 };
	const reteach = next.reteachPrerequisites?.[0];
	next.items = [
		reteach
			? nextItem(next, reteach, 1, guidedOpening(reteach))
			: nextItem(next, next.objectiveCode, next.difficulty, guidedOpening(next.objectiveCode)),
	];
	return next;
}

export function currentItem(state: LessonState): Item | null {
	return state.items[state.index] ?? null;
}

function totalFor(state: LessonState): number {
	if (state.phase === "guided") return LESSON_SIZES.guided;
	return state.items.length;
}

export function viewLesson(state: LessonState): LessonView {
	const item = currentItem(state);
	return {
		kind: state.kind,
		objectiveCode: state.objectiveCode,
		phase: state.phase,
		item: item && state.phase !== "instruction" && state.phase !== "complete" ? toPublicItem(item) : null,
		position: state.index + 1,
		total: totalFor(state),
		canHint: state.phase === "guided",
		explanation: state.phase === "instruction" ? buildExplanation(state) : null,
		explanationSteps: state.phase === "instruction" ? buildExplanationSteps(state) : null,
	};
}

export function buildExplanation(state: LessonState): string[] {
	const lines: string[] = [];
	for (const code of state.weakPrerequisites) {
		const prereq = getObjective(code);
		if (prereq) lines.push("First, a quick reminder:", ...prereq.explanation);
	}
	if (state.taught && lines.length > 0) return lines;
	const target = getObjective(state.objectiveCode);
	if (target) lines.push(...target.explanation);
	return lines;
}

export function buildExplanationSteps(state: LessonState): ExplanationStep[] {
	const steps: ExplanationStep[] = [];
	for (const code of state.weakPrerequisites) {
		for (const text of getObjective(code)?.explanation ?? []) steps.push({ reminder: true, text });
	}
	if (state.taught && steps.length > 0) return steps;
	for (const text of getObjective(state.objectiveCode)?.explanation ?? []) steps.push({ reminder: false, text });
	return steps;
}

export function requestHint(state: LessonState): { state: LessonState; hint: string } {
	if (state.phase !== "guided") throw new LessonError("Hints are only available during guided practice.");
	const item = currentItem(state);
	if (!item) throw new LessonError("No current question.");
	return { state: { ...state, hintsShown: state.hintsShown + 1 }, hint: item.hint };
}

export function continueToPractice(state: LessonState): LessonState {
	if (state.phase !== "instruction") throw new LessonError("Not in instruction phase.");
	if (state.kind !== "lesson" || checkDone(state)) return startGuided({ ...state, taught: true });
	const next: LessonState = { ...state, taught: true, phase: "diagnostic", index: 0, items: [], hintsShown: 0 };
	next.items = checkItems(next);
	return next;
}

export class LessonError extends Error {}

export function submitAnswer(
	prev: LessonState,
	response: string,
): { state: LessonState; entry: LessonLogEntry; feedback: Feedback | null } {
	const item = currentItem(prev);
	if (!item || prev.phase === "instruction" || prev.phase === "complete") {
		throw new LessonError("No question is waiting for an answer.");
	}
	const state: LessonState = structuredClone(prev);
	const mode = modeForPhase(state.phase);
	const { correct } = gradeResponse(item, response);
	const entry: LessonLogEntry = {
		itemId: item.id,
		objectiveCode: item.objectiveCode,
		mode,
		itemType: item.type,
		correct,
		hintsUsed: mode === "guided" ? state.hintsShown : 0,
		prompt: item.prompt,
		expected: item.answer,
	};
	state.log.push(entry);
	state.hintsShown = 0;

	if (state.phase === "diagnostic") {
		state.index += 1;
		if (state.index >= state.items.length) {
			const diag = state.log.filter((l) => l.mode === "diagnostic");
			const reteach = state.reteachPrerequisites ?? [];
			state.weakPrerequisites = state.prerequisiteCodes.filter(
				(code) => reteach.includes(code) || diag.some((l) => l.objectiveCode === code && !l.correct),
			);
			const targetAllCorrect = diag.filter((l) => l.objectiveCode === state.objectiveCode).every((l) => l.correct);
			state.difficulty = targetAllCorrect && state.weakPrerequisites.length === 0 ? 2 : 1;
			if (state.taught && state.weakPrerequisites.length === 0) {
				return { state: startGuided(state), entry, feedback: null };
			}
			state.phase = "instruction";
			state.items = [];
			state.index = 0;
		}
		return { state, entry, feedback: null };
	}

	if (state.phase === "guided") {
		let feedback: Feedback;
		if (correct) {
			state.consecutiveWrong = 0;
			state.difficulty = Math.min(3, state.difficulty + 1) as 1 | 2 | 3;
			feedback = {
				correct: true,
				message:
					entry.hintsUsed > 0 ? "Well done, the hint helped you get there." : "Well done! Next one is a bit harder.",
			};
		} else {
			state.consecutiveWrong += 1;
			state.difficulty = Math.max(1, state.difficulty - 1) as 1 | 2 | 3;
			const target = getObjective(item.objectiveCode);
			const support = misconceptionFeedback(item, response);
			feedback = {
				correct: false,
				message: isAmericanSpelling(item, response)
					? "Close! That is the American spelling. In British English we write –ise."
					: (support?.message ?? "Not quite. Let's look at it together."),
				question: item.prompt,
				yourAnswer: response.trim(),
				correctAnswer: item.answer,
				hint: item.hint,
				workedSolution: support?.workedSolution ?? item.workedSolution,
				...(target?.explanation[1] ? { alternativeExplanation: target.explanation[1] } : {}),
				...(support?.keptTail ? { keptTail: support.keptTail } : {}),
			};
		}
		state.index += 1;
		if (state.index >= LESSON_SIZES.guided && state.kind === "extra") {
			state.phase = "complete";
		} else if (state.index >= LESSON_SIZES.guided) {
			state.phase = "independent";
			state.index = 0;
			state.items = mixedSet(state, LESSON_SIZES.independent, 2);
		} else {
			const prereq = state.prerequisiteCodes[0];
			const usePrereq = state.consecutiveWrong >= 2 && prereq !== undefined;
			const isLast = state.index === LESSON_SIZES.guided - 1;
			state.items.push(
				usePrereq
					? nextItem(state, prereq, 1)
					: nextItem(state, state.objectiveCode, state.difficulty, isLast && correct ? "word_problem" : undefined),
			);
			if (usePrereq) state.consecutiveWrong = 0;
		}
		return { state, entry, feedback };
	}

	state.index += 1;
	if (state.index >= state.items.length) state.phase = "complete";
	return { state, entry, feedback: null };
}
