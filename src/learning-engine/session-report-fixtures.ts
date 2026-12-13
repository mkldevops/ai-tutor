import type { EvidenceMode, ItemType, SessionKind } from "#/domain/types";
import type { ReportAttempt, ReportEvent, ReportSession, SessionDay } from "./session-report";

export const ROUND = "MA-Y5-PV-ROUND";
export const POWERS = "MA-Y5-MD-POWERS10";
export const DIGIT_VALUE = "MA-Y5-PV-DIGIT-VALUE";

const SECOND = 1000;

type Answer = { prompt: string; expected: string; response: string; itemType?: ItemType };

export const KEPT_TAIL: Answer = {
	prompt: "Round 541,516 to the nearest 1,000.",
	expected: "542,000",
	response: "542,516",
};
const ROUND_RIGHT: Answer = { prompt: "Round 38,250 to the nearest 100.", expected: "38,300", response: "38,300" };
export const WRONG_WAY: Answer = { prompt: "43.3 × 10 = ?", expected: "433", response: "4.33" };
const POWERS_RIGHT: Answer = { prompt: "6.27 × 100 = ?", expected: "627", response: "627" };
const POWERS_SLIP: Answer = { prompt: "6.27 × 100 = ?", expected: "627", response: "620" };
const VALUE_RIGHT: Answer = {
	prompt: "What is the value of the 7 in 372,104?",
	expected: "70,000",
	response: "70,000",
	itemType: "numeric",
};
const VALUE_WRONG: Answer = { ...VALUE_RIGHT, response: "7,000" };

type Plan = { session: ReportSession; modes: EvidenceMode[]; answers: Answer[]; correct: boolean[]; ms: number[] };

function session(
	id: string,
	objectiveCode: string,
	kind: SessionKind,
	at: string,
	appVersion: string,
	confidence?: ReportSession["confidence"],
): ReportSession {
	return { id, objectiveCode, kind, createdAt: at, updatedAt: at, completedAt: at, appVersion, confidence };
}

function build(day: string, start: string, plans: Plan[], gapMs: number, extra: Partial<SessionDay> = {}): SessionDay {
	let t = Date.parse(start);
	const attempts: ReportAttempt[] = [];
	const sessions: ReportSession[] = [];
	for (const plan of plans) {
		const createdAt = new Date(t).toISOString();
		plan.answers.forEach((answer, i) => {
			attempts.push({
				sessionId: plan.session.id,
				objectiveCode: plan.session.objectiveCode,
				mode: plan.modes[i] as EvidenceMode,
				itemType: answer.itemType ?? "numeric",
				prompt: answer.prompt,
				expected: answer.expected,
				response: plan.correct[i] ? answer.expected : answer.response,
				correct: plan.correct[i] as boolean,
				hintsUsed: plan.correct[i] ? 0 : 1,
				responseMs: plan.ms[i] ?? null,
				createdAt: new Date(t).toISOString(),
			});
			t += gapMs;
		});
		const end = new Date(t - gapMs).toISOString();
		sessions.push({ ...plan.session, createdAt, updatedAt: end, completedAt: end });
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

const lessonModes = (n: number): EvidenceMode[] =>
	Array.from({ length: n }, (_, i) => (i < 4 ? "diagnostic" : i < 14 ? "guided" : "independent"));

/** Year 5, 11 Dec: a short rounding lesson that already keeps the tail twice. */
export function december11(): SessionDay {
	const n = 20;
	const correct = Array.from({ length: n }, (_, i) => i !== 6 && i !== 15);
	return build(
		"2026-12-11",
		"2026-12-11T16:00:00.000Z",
		[
			{
				session: session("s11-round", ROUND, "lesson", "", "a1b2c3d4e5f6"),
				modes: lessonModes(n),
				answers: Array.from({ length: n }, (_, i) => (i === 6 || i === 15 ? KEPT_TAIL : ROUND_RIGHT)),
				correct,
				ms: Array.from({ length: n }, () => 9 * SECOND),
			},
		],
		40 * SECOND,
	);
}

/**
 * Year 5, 12 Dec, modelled on a real session: about 90 minutes, rounding that keeps the tail, ×/÷ 10 answers that
 * move the digits the wrong way, accuracy falling in the last third, and a 1 / 4 review rated 5 after a 1 before.
 */
export function december12(): SessionDay {
	const roundN = 60;
	const powersN = 71;
	const late = (i: number) => i >= 90;
	const lateRight = (i: number) => i % 2 === 0;
	const roundCorrect = Array.from({ length: roundN }, (_, i) => i % 10 !== 3);
	const powersCorrect = Array.from({ length: powersN }, (_, j) => {
		const i = roundN + j;
		return late(i) ? lateRight(i) : j % 10 !== 5;
	});
	const ms = (offset: number, n: number) =>
		Array.from({ length: n }, (_, i) => (late(offset + i) ? 21 * SECOND : 8 * SECOND));
	return build(
		"2026-12-12",
		"2026-12-12T15:00:00.000Z",
		[
			{
				session: session("s12-round", ROUND, "lesson", "", "f6e5d4c3b2a1"),
				modes: lessonModes(roundN),
				answers: roundCorrect.map((ok) => (ok ? ROUND_RIGHT : KEPT_TAIL)),
				correct: roundCorrect,
				ms: ms(0, roundN),
			},
			{
				session: session("s12-powers", POWERS, "lesson", "", "f6e5d4c3b2a1"),
				modes: lessonModes(powersN),
				answers: powersCorrect.map((ok, j) => (ok ? POWERS_RIGHT : late(roundN + j) ? POWERS_SLIP : WRONG_WAY)),
				correct: powersCorrect,
				ms: ms(roundN, powersN),
			},
			{
				session: session("s12-review", DIGIT_VALUE, "review", "", "f6e5d4c3b2a1", { before: 1, after: 5 }),
				modes: ["review", "review", "review", "review"],
				answers: [VALUE_WRONG, VALUE_RIGHT, VALUE_WRONG, VALUE_WRONG],
				correct: [false, true, false, false],
				ms: ms(roundN + powersN, 4),
			},
		],
		40 * SECOND,
		{
			feeling: 3,
			quietMode: false,
			events: [
				{ sessionId: "s12-powers", name: "chat_opened", createdAt: "2026-12-12T15:50:00.000Z" },
				{ sessionId: "s12-powers", name: "chat_opened", createdAt: "2026-12-12T16:10:00.000Z" },
				{ sessionId: "s12-powers", name: "lesson_exit", createdAt: "2026-12-12T16:15:00.000Z" },
			] satisfies ReportEvent[],
			statusChanges: [
				{
					objectiveCode: ROUND,
					fromStatus: "emerging",
					toStatus: "developing",
					createdAt: "2026-12-12T15:40:00.000Z",
				},
			],
		},
	);
}

/** 13 Dec: rounding still keeps the tail; ×/÷ 10 practised again without moving the wrong way. */
export function december13(): SessionDay {
	const n = 20;
	return build(
		"2026-12-13",
		"2026-12-13T16:00:00.000Z",
		[
			{
				session: session("s13-round", ROUND, "lesson", "", "f6e5d4c3b2a1"),
				modes: lessonModes(n),
				answers: Array.from({ length: n }, (_, i) => (i === 5 ? KEPT_TAIL : ROUND_RIGHT)),
				correct: Array.from({ length: n }, (_, i) => i !== 5),
				ms: Array.from({ length: n }, () => 8 * SECOND),
			},
			{
				session: session("s13-powers", POWERS, "lesson", "", "f6e5d4c3b2a1"),
				modes: lessonModes(n),
				answers: Array.from({ length: n }, () => POWERS_RIGHT),
				correct: Array.from({ length: n }, () => true),
				ms: Array.from({ length: n }, () => 7 * SECOND),
			},
		],
		40 * SECOND,
	);
}
