import type { EvidenceMode, ItemType, SessionKind } from "#/domain/types";
import { LESSON_SIZES } from "./lesson";
import type { ReportAttempt, ReportEvent, ReportSession, SessionDay } from "./session-report";

export const ROUND = "MA-Y5-PV-ROUND";
export const POWERS = "MA-Y5-MD-POWERS10";
export const DIGIT_VALUE = "MA-Y5-PV-DIGIT-VALUE";

const SECOND = 1000;

export type Answer = { prompt: string; expected: string; response: string; itemType?: ItemType };

export const KEPT_TAIL: Answer = {
	prompt: "Round 541,516 to the nearest 1,000.",
	expected: "542,000",
	response: "542,516",
};
/** The five rounding slips seen in prod on 2026-12-13: three missed carries, then two answers at the wrong place. */
export const PROD_ROUNDING_SLIPS = {
	noCarry: [
		{ prompt: "Round 341,986 to the nearest 100.", expected: "342,000", response: "341,900" },
		{ prompt: "Round 298,854 to the nearest 10,000.", expected: "300,000", response: "290,000" },
		{ prompt: "Round 997,082 to the nearest 10,000.", expected: "1,000,000", response: "997,000" },
	],
	wrongPlace: [
		{ prompt: "Round 644,976 to the nearest 10,000.", expected: "640,000", response: "600,000" },
		{ prompt: "Round 56,456 to the nearest 10.", expected: "56,460", response: "56,500" },
	],
} as const satisfies Record<string, readonly Answer[]>;
const ROUND_RIGHT: Answer = { prompt: "Round 38,250 to the nearest 100.", expected: "38,300", response: "38,300" };
export const WRONG_WAY: Answer = { prompt: "43.3 × 10 = ?", expected: "433", response: "4.33" };
const POWERS_RIGHT: Answer = { prompt: "6.27 × 100 = ?", expected: "627", response: "627" };
const POWERS_SLIP: Answer = { prompt: "6.27 × 100 = ?", expected: "627", response: "620" };
const VALUE: Answer = { prompt: "What is the value of the 7 in 372,104?", expected: "70,000", response: "7,000" };

const LESSON_MODES: EvidenceMode[] = [
	...Array<EvidenceMode>(LESSON_SIZES.diagnosticPrereq + LESSON_SIZES.diagnosticTarget).fill("diagnostic"),
	...Array<EvidenceMode>(LESSON_SIZES.guided).fill("guided"),
	...Array<EvidenceMode>(LESSON_SIZES.independent).fill("independent"),
];
const REVIEW_MODES = Array<EvidenceMode>(LESSON_SIZES.review).fill("review");
const EXTRA_MODES = Array<EvidenceMode>(LESSON_SIZES.guided).fill("guided");
const MODES: Record<SessionKind, EvidenceMode[]> = { lesson: LESSON_MODES, review: REVIEW_MODES, extra: EXTRA_MODES };

export type Block = { id: string; code: string; kind: SessionKind; confidence?: ReportSession["confidence"] };

/** What the learner answered: `i` counts every answer of the day, in order. */
type Decide = (i: number, block: Block) => { answer: Answer; correct: boolean; ms: number };

export function buildDay(
	day: string,
	start: string,
	gapMs: number,
	appVersion: string,
	blocks: readonly Block[],
	decide: Decide,
	extra: Partial<SessionDay> = {},
): SessionDay {
	let t = Date.parse(start);
	let i = 0;
	const attempts: ReportAttempt[] = [];
	const sessions: ReportSession[] = [];
	for (const block of blocks) {
		const createdAt = new Date(t).toISOString();
		for (const mode of MODES[block.kind]) {
			const { answer, correct, ms } = decide(i, block);
			attempts.push({
				sessionId: block.id,
				objectiveCode: block.code,
				mode,
				itemType: answer.itemType ?? "numeric",
				prompt: answer.prompt,
				expected: answer.expected,
				response: correct ? answer.expected : answer.response,
				correct,
				hintsUsed: !correct && mode === "guided" ? 1 : 0,
				responseMs: ms,
				createdAt: new Date(t).toISOString(),
			});
			i += 1;
			t += gapMs;
		}
		const end = new Date(t - gapMs).toISOString();
		sessions.push({
			id: block.id,
			objectiveCode: block.code,
			kind: block.kind,
			createdAt,
			updatedAt: end,
			completedAt: end,
			confidence: block.confidence ?? null,
			appVersion,
		});
	}
	return {
		day,
		sessions,
		attempts,
		events: [],
		statusChanges: [],
		feeling: null,
		quietMode: null,
		limitMinutes: 15,
		...extra,
	};
}

const extras = (prefix: string, code: string, n: number): Block[] =>
	Array.from({ length: n }, (_, k) => ({ id: `${prefix}-${k}`, code, kind: "extra" as const }));

/** Year 5, 11 Dec: the rounding lesson, where the tail is already kept twice. */
export function december11(): SessionDay {
	return buildDay(
		"2026-12-11",
		"2026-12-11T16:00:00.000Z",
		40 * SECOND,
		"a1b2c3d4e5f6",
		[{ id: "s11-round", code: ROUND, kind: "lesson" }, ...extras("s11-extra", ROUND, 2)],
		(i) => {
			const slip = i === 6 || i === 17;
			return { answer: slip ? KEPT_TAIL : ROUND_RIGHT, correct: !slip, ms: 9 * SECOND };
		},
	);
}

export const DECEMBER_12_BLOCKS: readonly Block[] = [
	{ id: "s12-round", code: ROUND, kind: "lesson" },
	{ id: "s12-review", code: DIGIT_VALUE, kind: "review", confidence: { before: 1, after: 5 } },
	{ id: "s12-powers", code: POWERS, kind: "lesson" },
	...extras("s12-round-extra", ROUND, 6),
	...extras("s12-powers-extra", POWERS, 9),
];

/**
 * Year 5, 12 Dec, modelled on a real day: two mission lessons and a review, then extra practice to about 90
 * minutes. Rounding keeps the tail, ×/÷ 10 answers move the digits the wrong way, accuracy falls in the last
 * third, and a 1 / 4 review is rated 5 after a 1 before.
 */
export function december12(): SessionDay {
	const LATE_FROM = 75;
	return buildDay(
		"2026-12-12",
		"2026-12-12T15:00:00.000Z",
		52 * SECOND,
		"f6e5d4c3b2a1",
		DECEMBER_12_BLOCKS,
		(i, block) => {
			const late = i >= LATE_FROM;
			const ms = late ? 21 * SECOND : 8 * SECOND;
			if (block.kind === "review") return { answer: VALUE, correct: i === 16, ms };
			if (block.code === ROUND) {
				const slip = i % 7 === 3;
				return { answer: slip ? KEPT_TAIL : ROUND_RIGHT, correct: !slip, ms };
			}
			if (late) return { answer: POWERS_SLIP, correct: i % 2 === 0, ms };
			const slip = i % 9 === 5;
			return { answer: slip ? WRONG_WAY : POWERS_RIGHT, correct: !slip, ms };
		},
		{
			feeling: 3,
			quietMode: false,
			events: [
				{ sessionId: "s12-powers", name: "chat_opened", createdAt: "2026-12-12T15:30:00.000Z" },
				{ sessionId: "s12-powers-extra-3", name: "chat_opened", createdAt: "2026-12-12T16:10:00.000Z" },
				{ sessionId: "s12-powers-extra-6", name: "lesson_exit", createdAt: "2026-12-12T16:20:00.000Z" },
			] satisfies ReportEvent[],
			statusChanges: [
				{ objectiveCode: ROUND, fromStatus: "emerging", toStatus: "developing", createdAt: "2026-12-12T15:12:00.000Z" },
			],
		},
	);
}

/** 13 Dec: rounding still keeps the tail; ×/÷ 10 practised again without moving the wrong way. */
export function december13(): SessionDay {
	return buildDay(
		"2026-12-13",
		"2026-12-13T16:00:00.000Z",
		40 * SECOND,
		"f6e5d4c3b2a1",
		[
			{ id: "s13-round", code: ROUND, kind: "lesson" },
			{ id: "s13-powers", code: POWERS, kind: "lesson" },
		],
		(i, block) => {
			if (block.code === ROUND) return { answer: i === 5 ? KEPT_TAIL : ROUND_RIGHT, correct: i !== 5, ms: 8 * SECOND };
			return { answer: POWERS_RIGHT, correct: true, ms: 7 * SECOND };
		},
	);
}

/** An ordinary day: one lesson, two solo slips, slower solo answers, a middle rating. Nothing should be flagged. */
export function ordinaryDay(): SessionDay {
	return buildDay(
		"2026-12-10",
		"2026-12-10T16:00:00.000Z",
		40 * SECOND,
		"f6e5d4c3b2a1",
		[{ id: "s10-round", code: ROUND, kind: "lesson", confidence: { before: 2, after: 3 } }],
		(i) => ({ answer: ROUND_RIGHT, correct: i !== 10 && i !== 13, ms: i >= 9 ? 12 * SECOND : 6 * SECOND }),
	);
}

/** 13 Dec in prod: the kept tail is gone, rounding up over a 9 is cut off three times, two late answers use the wrong place. */
export function december13Rounding(): SessionDay {
	const slips = new Map<number, Answer>([
		[4, PROD_ROUNDING_SLIPS.noCarry[0]],
		[9, PROD_ROUNDING_SLIPS.noCarry[1]],
		[14, PROD_ROUNDING_SLIPS.noCarry[2]],
		[22, PROD_ROUNDING_SLIPS.wrongPlace[0]],
		[25, PROD_ROUNDING_SLIPS.wrongPlace[1]],
	]);
	return buildDay(
		"2026-12-13",
		"2026-12-13T16:00:00.000Z",
		40 * SECOND,
		"f6e5d4c3b2a1",
		[{ id: "s13-round", code: ROUND, kind: "lesson" }, ...extras("s13-round-extra", ROUND, 3)],
		(i) => {
			const slip = slips.get(i);
			return { answer: slip ?? ROUND_RIGHT, correct: !slip, ms: 9 * SECOND };
		},
	);
}
