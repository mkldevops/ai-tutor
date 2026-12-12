import { findArithmeticErrors, NUM, type Operation } from "./arithmetic-check";

export type GuardStop = "arithmetic" | "operation" | "answer_leak" | "too_long";
export type GuardEvent = { type: "text"; text: string } | { type: "stopped"; reason: GuardStop; text: string };

export const STOP_NOTICES: Record<GuardStop, string> = {
	arithmetic: "Hmm, I muddled my maths there, so I will stop. Look at the explanation again or ask me another way.",
	operation: "Hmm, I mixed up what this question asks, so I will stop. Read the question again or ask me another way.",
	answer_leak:
		"I can't give you the answer to this question, but you can do it! Try a hint, or tell me your first step.",
	too_long: "That's a lot of talking from me. What do you think so far?",
};

export class ReplyCutError extends Error {
	constructor(readonly finishReason: string) {
		super(`reply cut: ${finishReason}`);
	}
}

const BOUNDARY = /[.!?](?=\s)|\n/g;
const NUMBER = new RegExp(NUM, "g");

const normalise = (s: string) =>
	s
		.normalize("NFKC")
		.replace(/[\u201C\u201D\u201E\u00AB\u00BB]/g, '"')
		.replace(/[\u2018\u2019]/g, "'")
		.trim()
		.toLowerCase()
		.replace(/,/g, "")
		.replace(/\s+/g, " ");

export function leaksAnswer(sentence: string, answers: string[]): boolean {
	const numbers = new Set([...sentence.matchAll(NUMBER)].map((m) => Number(m[0].replace(/,/g, ""))));
	const text = normalise(sentence);
	return answers.some((raw) => {
		const answer = normalise(raw);
		if (answer === "") return false;
		const asNumber = Number(answer);
		if (Number.isFinite(asNumber)) return numbers.has(asNumber);
		const escaped = answer.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		return new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`).test(text);
	});
}

const DIGITS = String.raw`\d+(?:\.\d+)?`;
const OPPOSITE: Record<Operation["op"], RegExp> = {
	"×": new RegExp(
		String.raw`(?:÷|\bdivid\w*|\bshar\w*)(?:\s+${DIGITS})?(?:\s+(?:by|between|into))?\s*(${DIGITS})`,
		"g",
	),
	"÷": new RegExp(String.raw`(?:×|\*|\bx\b|\bmultipl\w*|\btimes)(?:\s+${DIGITS})?(?:\s+by)?\s*(${DIGITS})`, "g"),
};
const OTHER_QUESTION = /\b(?:before|previous|last|earlier|other)\b/;
const HYPOTHETICAL = /\b(?:would|could|if|opposite|undo|instead of|rather than)\b/;
const NEGATED = /(?:\bnot|\bnever|n't)\s+(?:\w+\s+)?$/;
const CLAIMS = new RegExp(
	String.raw`(\bnot\s+|\bnever\s+|n't\s+)?(?:=|\b(?:becomes|turns into|changes to|goes to|gives?|makes?|equals|gets?|is)\b)\s*(${DIGITS})`,
	"g",
);
const BECOMES = new RegExp(
	String.raw`(${DIGITS})\s+(?:becomes|turns into|changes to|goes to|gives|makes)\s+(${DIGITS})`,
	"g",
);
const BY = new RegExp(String.raw`\bby\s+(${DIGITS})`, "g");
const same = (a: number, b: number) => Math.abs(a - b) < 1e-9;
const clauseBefore = (text: string, index: number) =>
	text
		.slice(0, index)
		.split(/[;:,]|\bbut\b/)
		.at(-1) ?? "";
const clauseAfter = (text: string, index: number) => text.slice(index).split(/[;:,.]|\bbut\b/)[0] ?? "";

export function contradictsOperation(sentence: string, operation: Operation): boolean {
	const text = normalise(sentence);
	const { op, left, right, result } = operation;
	if (right !== null) {
		const inverse = op === "×" ? left / right : left * right;
		const claimsInverse = [...text.matchAll(CLAIMS)].some((m) => !m[1] && same(Number(m[2]), inverse));
		if (!same(inverse, result) && claimsInverse) return true;
		const flipped = [...text.matchAll(OPPOSITE[op])].some((m) => {
			const clause = clauseBefore(text, m.index);
			const after = clauseAfter(text, m.index + m[0].length);
			return (
				same(Number(m[1]), right) &&
				!NEGATED.test(clause) &&
				!OTHER_QUESTION.test(clause) &&
				!HYPOTHETICAL.test(clause) &&
				!HYPOTHETICAL.test(after)
			);
		});
		if (flipped) return true;
	}
	const otherStep = [...text.matchAll(BY)].some((m) => right === null || !same(Number(m[1]), right));
	return !otherStep && [...text.matchAll(BECOMES)].some((m) => same(Number(m[1]), left) && !same(Number(m[2]), result));
}

function check(sentence: string, answers: string[], operation?: Operation | null): GuardStop | null {
	if (findArithmeticErrors(sentence).length > 0) return "arithmetic";
	if (operation && contradictsOperation(sentence, operation)) return "operation";
	if (leaksAnswer(sentence, answers)) return "answer_leak";
	return null;
}

export async function* guardReply(
	source: AsyncIterable<string>,
	opts: { forbiddenAnswers: string[]; maxChars: number; operation?: Operation | null },
): AsyncGenerator<GuardEvent> {
	let buffer = "";
	let sent = 0;
	const stop = (reason: GuardStop): GuardEvent => ({
		type: "stopped",
		reason,
		text: `${sent > 0 ? " " : ""}${STOP_NOTICES[reason]}`,
	});
	const release = function* (sentence: string): Generator<GuardEvent, boolean> {
		if (sentence.trim() === "") {
			if (sent > 0) yield { type: "text", text: sentence };
			return true;
		}
		const problem = check(sentence, opts.forbiddenAnswers, opts.operation);
		if (problem) {
			yield stop(problem);
			return false;
		}
		if (sent + sentence.length > opts.maxChars) {
			yield stop("too_long");
			return false;
		}
		sent += sentence.length;
		yield { type: "text", text: sentence };
		return true;
	};
	for await (const chunk of source) {
		buffer += chunk;
		let cut = 0;
		for (const m of buffer.matchAll(BOUNDARY)) cut = m.index + m[0].length;
		if (cut === 0) {
			if (buffer.length > opts.maxChars) {
				yield stop("too_long");
				return;
			}
			continue;
		}
		const ready = buffer.slice(0, cut);
		buffer = buffer.slice(cut);
		if (!(yield* release(ready))) return;
	}
	yield* release(buffer);
}
