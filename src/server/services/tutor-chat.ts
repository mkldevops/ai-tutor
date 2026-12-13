import { NUM, type Operation, parseOperation } from "#/ai/arithmetic-check";
import { type GuardEvent, guardReply, leaksAnswer, ReplyCutError } from "#/ai/reply-guard";
import { getObjective } from "#/curriculum/england-nc";
import { currentItem } from "#/learning-engine/lesson";
import { keptRoundingTail } from "#/learning-engine/misconception-feedback";
import { rateLimit } from "../rate-limit";
import type { AttemptRecord, DataStore, LearningSessionRecord } from "../store/types";
import { AppError, notFound } from "./errors";
import { type Actor, audit } from "./family";
import { missionTimeFor } from "./learning";

export const TUTOR_CHAT_LIMITS = {
	messageChars: 500,
	historyMessages: 12,
	replyChars: 1500,
	perMinute: 8,
} as const;

export const TUTORING_PHASES = new Set(["instruction", "guided"]);

export type ChatTurn = { role: "user" | "assistant"; content: string };
export type TutorStreamer = (
	turns: ChatTurn[],
	context: string,
	abortSignal?: AbortSignal,
) => Promise<AsyncIterable<string>>;
export type TutorChatScope = { studentId: string; objectiveCode: string };

export type TutorChatDeps = {
	store: DataStore;
	dailyCallsPerFamily: number;
	retentionDays: number;
	createStreamer: (scope: TutorChatScope) => TutorStreamer | null;
	now?: () => Date;
};

export type TutorChatEvent = GuardEvent | { type: "failed"; text: string };

export const UNAVAILABLE_TEXT = "The AI tutor is not switched on for this family.";
export const PAUSE_TEXT = "Okay, we can stop here. You can take a break or continue on your own.";
export const HIDE_HISTORY_TEXT =
	"You can use Hide Nova to close this chat. Saved messages will still be here when you open Nova again; hiding does not delete them.";

export const ANSWER_BOX_TEXT = "That's it. Type it in the answer box.";

const HIDE_HISTORY_REQUEST = /^(?:(?:please|nova) )?delete (?:the )?chat(?: please)?$/;

function normaliseControlRequest(message: string): string {
	return message
		.toLowerCase()
		.replace(/[’]/g, "'")
		.replace(/[.!?,]/g, "")
		.trim();
}

// Match complete, unambiguous requests only: e.g. not ‘stop the digits moving’.
export function isPauseRequest(message: string): boolean {
	const text = normaliseControlRequest(message);
	return (
		HIDE_HISTORY_REQUEST.test(text) ||
		/^(?:(?:please|nova) )?(?:stop|pause|stop please|stop nova|stop explaining|stop asking questions|stop talking(?: and more working)?|let stop chat|lets stop|let's stop|i (?:want|need) (?:to stop|a break)|can (?:we|i) (?:stop|take a break)|(?:i want to )?continue (?:alone|on my own)|no more questions)(?: please)?$/.test(
			text,
		)
	);
}

export const CUT_TEXT = "Oops, I lost my words there. Can you ask me again?";
export const FAILED_TEXT = "Sorry, I can't answer right now. Please try again in a moment.";

async function requireTutoringSession(store: DataStore, actor: Actor, sessionId: string) {
	const session = await store.learning_sessions.get(sessionId);
	if (!session || session.familyId !== actor.familyId) throw notFound("Session");
	return session;
}

export function forbiddenAnswers(session: LearningSessionRecord): string[] {
	if (session.state.phase !== "guided") return [];
	const item = currentItem(session.state);
	if (!item) return [];
	if (!Number.isFinite(Number(item.answer))) return textAnswerForms(item.answer, item.prompt);
	return [item.answer].filter((a) => !leaksAnswer(item.prompt, [a]));
}

const GIVE_AWAY = ["answer is", "answer:", "word", "it is", "it's", "use", "choose", "pick", "write"];

export function textAnswerForms(answer: string, prompt: string): string[] {
	const word = answer.trim();
	if (/\s/.test(word)) return [word];
	const forms = [`"${word}"`, `'${word}'`, `*${word}*`, ...GIVE_AWAY.map((g) => `${g} ${word}`)];
	const gap = prompt.match(/(\S+)\s+_{3,}\s+(\S+)/);
	if (gap) forms.push(`${gap[1]} ${word} ${gap[2]}`);
	return forms;
}

export function currentOperation(session: LearningSessionRecord): Operation | null {
	if (session.state.phase !== "guided") return null;
	const item = currentItem(session.state);
	return item ? parseOperation(item.prompt) : null;
}

const SIGNED_NUMBERS = new RegExp(String.raw`(?<![\d.])[-−]?(?:${NUM})`, "g");
const numbersIn = (text: string) =>
	[...text.matchAll(SIGNED_NUMBERS)].map((m) => Number(m[0].replace(/,/g, "").replace("−", "-")));
const SUBMISSION_WORDS = new Set(
	"so is it it's its i think the answer maybe then ok okay that would be equals makes get got my".split(" "),
);

const isSubmission = (rest: string) =>
	rest
		.toLowerCase()
		.replace(/[’]/g, "'")
		.replace(/[×÷*+\-−=?.!,☐]/g, " ")
		.split(/\s+/)
		.every((word) => word === "" || word === "x" || SUBMISSION_WORDS.has(word));

// Only a short submission of the answer counts: not "is it 90 or 95?", "95 is wrong" or "Will you help me?".
export function childGaveAnswer(session: LearningSessionRecord, message: string, forbidden: string[]): boolean {
	const item = session.state.phase === "guided" ? currentItem(session.state) : null;
	if (!item || forbidden.length === 0 || !leaksAnswer(message, [item.answer])) return false;
	const answer = Number(item.answer.replace(/,/g, ""));
	if (Number.isFinite(answer)) {
		const given = new Set(numbersIn(message).filter((n) => !numbersIn(item.prompt).includes(n)));
		return given.size === 1 && given.has(answer) && isSubmission(message.replace(SIGNED_NUMBERS, " "));
	}
	const others = (item.choices ?? []).filter((c) => c !== item.answer && !item.answer.includes(c));
	const escaped = item.answer.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const rest = message.replace(new RegExp(escaped, "gi"), " ");
	return !leaksAnswer(message, others) && isSubmission(rest);
}

const DESCRIBE_OPERATION: Record<Operation["op"], string> = {
	"×": "It is a multiplication (×), not a division: the number gets bigger.",
	"÷": "It is a division (÷), not a multiplication: the number gets smaller.",
};

const quote = (text: string, max = 40) => `"${text.replace(/\s+/g, " ").trim().slice(0, max)}"`;

export type MissionTime = "open" | "finishing" | "over";

export type LessonContextExtras = {
	previous?: AttemptRecord | null;
	repeatedRequest?: string | null;
	missionTime?: MissionTime;
};

const MISSION_TIME_LINES: Record<Exclude<MissionTime, "open">, string> = {
	finishing:
		"Today's mission time is up. The child may still finish the question on screen, then the mission stops for today. If they ask, say so in one short, friendly sentence and that extra practice stays open.",
	over: "Today's mission time is up, so the child cannot answer more mission questions today. This is not a technical fault. If they ask why they cannot answer or carry on, explain it in one short, friendly sentence and point them to extra practice.",
};

export function lessonContext(session: LearningSessionRecord, extras: LessonContextExtras = {}): string {
	const objective = getObjective(session.objectiveCode);
	const lines = [
		"This is the current lesson context for this turn. Earlier chat may refer to previous questions or examples; do not treat them as the current question.",
		`Subject: ${objective?.subject === "english" ? "English (spelling, grammar and punctuation)" : "Maths"}`,
		`Objective: ${objective?.statement ?? session.objectiveCode}`,
	];
	const item = session.state.phase === "instruction" ? null : currentItem(session.state);
	if (session.state.phase === "instruction") {
		lines.push("The child is reading the explanation before practice.");
	} else if (item) {
		lines.push(`The child is working on this practice question: "${item.prompt}".`);
		const operation = parseOperation(item.prompt);
		if (operation) lines.push(DESCRIBE_OPERATION[operation.op]);
		if (item.choices) lines.push(`The choices are: ${item.choices.map((c) => `"${c}"`).join(", ")}.`);
		lines.push("Do not give its answer or the final result. Guide with one small step or a question.");
	}
	const { previous, repeatedRequest, missionTime = "open" } = extras;
	if (missionTime !== "open") lines.push(MISSION_TIME_LINES[missionTime]);
	if (previous) {
		const forbidden = forbiddenAnswers(session);
		const showExpected =
			previous.prompt !== item?.prompt &&
			previous.expected !== item?.answer &&
			!leaksAnswer(previous.expected, forbidden);
		lines.push(
			`The question just before, already answered in this lesson, was "${previous.prompt}". The child answered ${quote(
				previous.response,
			)}, which was ${previous.correct ? "correct" : "incorrect"}.${
				showExpected ? ` Its expected answer was "${previous.expected}".` : ""
			}`,
			"When the child seems to disagree, first check whether they mean the question just before or the current one. Say which question you are talking about; do not tell them they are wrong about the other one.",
		);
		const keptTail = previous.correct ? null : keptRoundingTail(previous);
		if (keptTail) {
			lines.push(
				keptTail.higherRight
					? "In that answer the child rounded the right digit but kept every digit after it. Focus on turning those digits into zeros; keep the higher digits as they are."
					: "In that answer the child left the number unrounded. First help them decide whether the rounding digit stays or goes up, then turn every digit after it into zeros.",
			);
		}
	}
	if (repeatedRequest) {
		lines.push(
			`The child has asked ${quote(repeatedRequest)} again, so your last reply did not help. Do not give another example of the same kind: switch mode, for example walk through the place value columns one step at a time, or explain what the question asks.`,
		);
	}
	return lines.join("\n");
}

async function pruneExpired(store: DataStore, studentId: string, now: Date) {
	for (;;) {
		const rows = await store.session_messages.list({ studentId }, { limit: 50 });
		const expired = rows.filter((r) => r.expiresAt <= now.toISOString());
		for (const r of expired) await store.session_messages.delete(r.id);
		if (expired.length < rows.length || rows.length === 0) return;
	}
}

export async function listTutorMessages(store: DataStore, actor: Actor, sessionId: string, now = new Date()) {
	const session = await requireTutoringSession(store, actor, sessionId);
	const rows = await store.session_messages.list(
		{ sessionId: session.id, familyId: actor.familyId },
		{ limit: TUTOR_CHAT_LIMITS.historyMessages * 2, latest: true },
	);
	return rows
		.filter((r) => r.expiresAt > now.toISOString())
		.map((r) => ({ id: r.id, role: r.role === "child" ? ("user" as const) : ("assistant" as const), text: r.text }));
}

export async function startTutorChat(
	deps: TutorChatDeps,
	actor: Actor,
	input: { sessionId: string; message: string },
	abortSignal?: AbortSignal,
): Promise<AsyncIterable<TutorChatEvent>> {
	const { store } = deps;
	const now = deps.now?.() ?? new Date();
	const message = input.message.replace(/\s+/g, " ").trim();
	if (message.length === 0 || message.length > TUTOR_CHAT_LIMITS.messageChars) {
		throw new AppError("invalid", `Please write a message of up to ${TUTOR_CHAT_LIMITS.messageChars} characters.`);
	}
	const session = await requireTutoringSession(store, actor, input.sessionId);
	const target = `learning_sessions/${session.id}`;
	if (!TUTORING_PHASES.has(session.state.phase)) {
		await audit(store, actor, "tutor.chat_refused", target, { phase: session.state.phase });
		throw new AppError("forbidden", "Nova can't help during a check. Show what you know on your own!");
	}
	const streamer = deps.createStreamer({ studentId: session.studentId, objectiveCode: session.objectiveCode });
	if (!streamer) throw new AppError("forbidden", UNAVAILABLE_TEXT);
	await rateLimit(`tutor-chat:${actor.userId}`, TUTOR_CHAT_LIMITS.perMinute, 60_000, now.getTime());
	await rateLimit(`ai:${actor.familyId}`, deps.dailyCallsPerFamily, 24 * 60 * 60_000, now.getTime());
	abortSignal?.throwIfAborted();

	await pruneExpired(store, session.studentId, now);
	const history = await listTutorMessages(store, actor, session.id, now);
	const expiresAt = new Date(now.getTime() + deps.retentionDays * 24 * 60 * 60_000).toISOString();
	const owner = { familyId: session.familyId, studentId: session.studentId, sessionId: session.id, expiresAt };
	await store.session_messages.create({ ...owner, role: "child", text: message });

	const turns: ChatTurn[] = [
		...history.slice(-TUTOR_CHAT_LIMITS.historyMessages).map((m) => ({ role: m.role, content: m.text })),
		{ role: "user", content: message },
	];
	const forbidden = forbiddenAnswers(session);
	const operation = currentOperation(session);
	const [previous] = await store.assessment_attempts.list(
		{ sessionId: session.id, familyId: session.familyId },
		{ limit: 1, latest: true },
	);
	const lastAsked = history.filter((m) => m.role === "user").at(-1)?.text;
	const repeatedRequest = lastAsked && lastAsked.trim().toLowerCase() === message.toLowerCase() ? message : null;
	const clock = await missionTimeFor(store, session, now);
	const missionTime: MissionTime = !clock.timeUp ? "open" : clock.open ? "finishing" : "over";
	const context = lessonContext(session, { previous: previous ?? null, repeatedRequest, missionTime });
	const started = Date.now();
	const controller = new AbortController();
	const signal = abortSignal ? AbortSignal.any([abortSignal, controller.signal]) : controller.signal;

	const events = (async function* (): AsyncGenerator<TutorChatEvent, void> {
		let reply = "";
		let outcome = "ok";
		try {
			signal.throwIfAborted();
			const paused = isPauseRequest(message);
			const answered = !paused && childGaveAnswer(session, message, forbidden);
			if (paused) outcome = "paused";
			if (answered) outcome = "answer_in_chat";
			const canned = paused
				? HIDE_HISTORY_REQUEST.test(normaliseControlRequest(message))
					? HIDE_HISTORY_TEXT
					: PAUSE_TEXT
				: answered
					? ANSWER_BOX_TEXT
					: null;
			const source =
				canned !== null
					? (async function* () {
							yield canned;
						})()
					: await streamer(turns, context, signal);
			for await (const event of guardReply(source, {
				forbiddenAnswers: canned === null ? forbidden : [],
				maxChars: TUTOR_CHAT_LIMITS.replyChars,
				operation: canned === null ? operation : null,
			})) {
				if (signal.aborted) break;
				reply += event.text;
				if (event.type === "stopped") outcome = event.reason;
				yield event;
			}
		} catch (e) {
			if (signal.aborted) return;
			const cut = e instanceof ReplyCutError;
			outcome = cut ? "cut" : "error";
			console.error("[ai-tutor] tutor chat failed", e instanceof Error ? e.message : e);
			const notice = cut ? CUT_TEXT : FAILED_TEXT;
			const text = reply ? ` ${notice}` : notice;
			reply += text;
			yield { type: "failed", text };
		} finally {
			if (signal.aborted) outcome = "cancelled";
			// Also release model work when a guard or the iterator consumer ends the reply early.
			controller.abort();
			const text = reply.trim().slice(0, 2000);
			if (text) await store.session_messages.create({ ...owner, role: "tutor", text });
			await audit(store, actor, "tutor.chat", target, {
				phase: session.state.phase,
				outcome,
				ms: Date.now() - started,
				childChars: message.length,
				replyChars: text.length,
			});
		}
	})();
	return {
		[Symbol.asyncIterator]() {
			return {
				next: () => events.next(),
				return: () => {
					controller.abort();
					return events.return();
				},
			};
		},
	};
}
