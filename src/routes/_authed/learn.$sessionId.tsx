import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { AnswerFeedback, AnswerSaved } from "#/components/answer-feedback";
import { moveChoiceFocus } from "#/components/choice-focus";
import { ConceptMotion } from "#/components/concept-motion";
import { ConfidenceScale } from "#/components/confidence-scale";
import { DigitSlide } from "#/components/digit-slide";
import { ExplanationStepper } from "#/components/explanation-stepper";
import { FeelingCheck } from "#/components/feeling-check";
import { FlightPlan } from "#/components/flight-plan";
import { ErrorBox, useAction } from "#/components/form";
import { sendLearningEvent } from "#/components/learning-events";
import { flightStep } from "#/components/learning-map";
import { answerFormat, LessonSummary, PHASE_SUPPORT } from "#/components/lesson-support";
import { BLANK, numberLineFor } from "#/components/missing-number";
import { NumberLine, PromptText } from "#/components/missing-number-view";
import { useMissionClock } from "#/components/mission-clock";
import { Confetti, RateConfidence } from "#/components/mission-complete";
import { recallUnlock } from "#/components/mission-day";
import { Nova } from "#/components/nova";
import { AskNovaPill, FocusStreakBar } from "#/components/nova-quiet";
import { novaStateForLesson } from "#/components/nova-state";
import { useResponseTimer } from "#/components/response-timer";
import { formatDate, formatWeekday, StatusBadge } from "#/components/status";
import { TutorChat } from "#/components/tutor-chat";
import { TIME_UP_MESSAGE } from "#/domain/mission-time";
import type { Feedback } from "#/learning-engine/lesson";
import { askTutorFn, getSessionFn, sessionActionFn } from "#/server/functions";
import { firstSpokenNumber, questionSpeech } from "#/voice/spoken";
import { useListener, useSpeaker } from "#/voice/use-voice";

export const Route = createFileRoute("/_authed/learn/$sessionId")({
	loader: ({ params }) => getSessionFn({ data: { sessionId: params.sessionId } }),
	component: LessonPage,
});

type Session = Awaited<ReturnType<typeof getSessionFn>>;
type SessionAction =
	| { action: "answer"; response: string; responseMs?: number }
	| { action: "hint" | "continue" }
	| { action: "confidence"; moment: "before" | "after"; value: number };

const STREAK_PHASES = new Set(["guided", "independent"]);
const CHAT_PHASES = new Set(["instruction", "guided"]);

const PHASE_LABEL: Record<string, string> = {
	diagnostic: "Quick check",
	instruction: "Lesson",
	guided: "Practise together",
	independent: "Show what you know",
	review: "Review check",
	complete: "Finished",
};

function LessonPage() {
	const initial = Route.useLoaderData();
	const [session, setSession] = useState<Session>(initial);
	const [answer, setAnswer] = useState("");
	const [tutorText, setTutorText] = useState<string | null>(null);
	const [gate, setGate] = useState<Feedback | null>(null);
	const [saved, setSaved] = useState(false);
	const [novaOpen, setNovaOpen] = useState(false);
	const novaPanelId = useId();
	const inputRef = useRef<HTMLInputElement>(null);
	const choicesRef = useRef<HTMLFieldSetElement>(null);
	const slideRef = useRef<HTMLFieldSetElement>(null);
	const { view } = session;
	const { confidence } = session;
	const quiet = session.novaMode === "quiet";
	const extra = view.kind === "extra";
	const step = extra ? null : flightStep(gate ? "guided" : view.phase);
	const askCheckIn =
		confidence.before === undefined &&
		(view.phase === "instruction" || view.phase === "diagnostic" || view.phase === "review");
	const [heard, setHeard] = useState<{ said: string; number: string | null } | null>(null);
	const narration = session.narration && !quiet;
	const speaker = useSpeaker(narration);
	const listener = useListener(session.voice, (alternatives) => {
		const number = firstSpokenNumber(alternatives);
		setHeard({ said: alternatives[0] ?? "", number });
		if (number) {
			setAnswer(number);
			inputRef.current?.focus();
		}
	});
	const spokenKey = view.item ? `${view.item.id}:${view.position}` : view.phase;
	const readResponseMs = useResponseTimer(view.item && !gate && !saved ? spokenKey : null);
	const lastSpoken = useRef<string | null>(null);
	const lastHint = useRef<string | null>(null);

	const exitSent = useRef(false);
	const exitState = useRef({ sessionId: session.sessionId, phase: view.phase });
	exitState.current = { sessionId: session.sessionId, phase: view.phase };
	const sendExit = useCallback(() => {
		const { sessionId, phase } = exitState.current;
		if (exitSent.current || phase === "complete") return;
		exitSent.current = true;
		sendLearningEvent({ sessionId, name: "lesson_exit" }, { beacon: true });
	}, []);
	useEffect(() => {
		const onShow = (event: PageTransitionEvent) => {
			if (event.persisted) exitSent.current = false;
		};
		window.addEventListener("pagehide", sendExit);
		window.addEventListener("pageshow", onShow);
		return () => {
			window.removeEventListener("pagehide", sendExit);
			window.removeEventListener("pageshow", onShow);
		};
	}, [sendExit]);
	const replayed = (item: "question" | "feedback") =>
		sendLearningEvent({ sessionId: session.sessionId, name: "audio_replayed", item });
	const chatOpened = () => sendLearningEvent({ sessionId: session.sessionId, name: "chat_opened" });
	const feedbackShownAt = useRef<number | null>(null);
	useEffect(() => {
		feedbackShownAt.current = gate && !gate.correct ? performance.now() : null;
	}, [gate]);

	const navigate = useNavigate();
	const clock = useMissionClock(session);
	const questionOpen = view.item !== null && !gate && !saved;
	const finishing = clock.limitPassed && !clock.graceOver && questionOpen;
	const landing = clock.limitPassed && !finishing && view.phase !== "complete" && !gate && !saved;
	useEffect(() => setSession(initial), [initial]);
	const landed = useRef(false);
	useEffect(() => {
		if (!landing || landed.current) return;
		landed.current = true;
		speaker.stop();
		listener.stop();
		void navigate({ to: "/students/$studentId", params: { studentId: session.studentId } });
	}, [landing, navigate, session.studentId, speaker, listener]);
	useEffect(() => {
		if (!view.item || gate || saved) return;
		if (choicesRef.current) choicesRef.current.querySelector("button")?.focus();
		else if (slideRef.current) slideRef.current.focus();
		else inputRef.current?.focus();
	}, [view.item, gate, saved]);
	useEffect(() => {
		const key = gate ? `feedback:${spokenKey}` : spokenKey;
		if (quiet || !speaker.supported || saved || lastSpoken.current === key) return;
		lastSpoken.current = key;
		const parts: (string | undefined)[] = [];
		if (gate) parts.push(gate.correct ? `Bravo! ${gate.message}` : `${gate.message} ${gate.workedSolution ?? ""}`);
		else if (view.item) parts.push(questionSpeech(view.item));
		else if (view.phase === "complete")
			parts.push(extra ? "Extra practice done. Well done!" : "Mission complete. Well done for finishing!");
		speaker.speak(parts.filter(Boolean).join(" "));
	}, [quiet, speaker, spokenKey, gate, saved, view.item, view.phase, extra]);
	useEffect(() => {
		if (quiet || !speaker.supported || !session.hint || lastHint.current === session.hint) return;
		lastHint.current = session.hint;
		speaker.speak(`Hint: ${session.hint}`);
	}, [quiet, speaker, session.hint]);

	const act = useAction(async (data: SessionAction) => {
		listener.stop();
		let next: Session;
		try {
			next = await sessionActionFn({ data: { ...data, sessionId: session.sessionId } });
		} catch (e) {
			if (!(e instanceof Error) || e.message !== TIME_UP_MESSAGE) throw e;
			setSession((current) => ({ ...current, timeUp: true, timeLeftMs: 0, answerLeftMs: null }));
			return;
		}
		setSession(next);
		if (data.action === "answer") {
			setAnswer("");
			setHeard(null);
			setGate(next.feedback);
			setSaved(!next.feedback && next.view.item !== null);
		}
		if (data.action === "continue") setTutorText(null);
	});

	const tutor = useAction(async () => {
		const res = await askTutorFn({ data: { sessionId: session.sessionId } });
		setTutorText(res.available ? res.text : "The AI tutor is not switched on for this family.");
	});

	const submit = (value: string) => {
		if (!value.trim() || act.pending) return;
		void act.run({ action: "answer", response: value.trim(), responseMs: readResponseMs() });
	};

	const chatAvailable = CHAT_PHASES.has(view.phase) && !gate && !saved;
	const narrate = speaker.supported ? speaker.speak : undefined;
	const pauseNarration = speaker.supported ? speaker.stop : undefined;
	const checkIn = (
		<ConfidenceScale
			label="Before we start: how sure do you feel about this?"
			onChange={(value) => void act.run({ action: "confidence", moment: "before", value })}
		/>
	);

	const hintLine = session.hint && view.item ? numberLineFor(view.item.prompt) : null;

	const novaState = novaStateForLesson({
		phase: view.phase,
		thinking: tutor.pending,
		feedbackCorrect: gate ? gate.correct : null,
		hasHint: Boolean(session.hint),
		listening: listener.status === "listening",
		speaking: speaker.speaking,
	});

	return (
		<div className="surface-space min-h-screen">
			<main className="page max-w-2xl space-y-6">
				<div className="flex flex-wrap items-center justify-between gap-3">
					<Link
						to="/students/$studentId"
						params={{ studentId: session.studentId }}
						className="link inline-flex min-h-11 items-center text-sm"
						data-testid="lesson-break"
						aria-disabled={act.pending}
						onClick={(event) => {
							if (act.pending) event.preventDefault();
							else {
								sendExit();
								speaker.stop();
								listener.stop();
							}
						}}
					>
						{view.phase === "complete" ? "← Back to missions" : "← Take a break"}
					</Link>
					<span className="chip" data-testid="phase" data-phase={view.phase}>
						{gate ? "Your feedback" : extra && view.phase !== "complete" ? "Extra practice" : PHASE_LABEL[view.phase]}
						{view.item && !gate ? ` · ${view.position}/${view.total}` : ""}
					</span>
				</div>
				{(STREAK_PHASES.has(view.phase) || (quiet && view.phase !== "complete")) && (
					<div className="flex flex-wrap items-center justify-between gap-3" data-testid="lesson-header-extras">
						{STREAK_PHASES.has(view.phase) ? <FocusStreakBar current={session.streak.current} /> : <span />}
						{quiet && view.phase !== "complete" && chatAvailable && (
							<AskNovaPill
								open={novaOpen}
								controls={novaPanelId}
								onToggle={() => {
									if (!novaOpen) chatOpened();
									setNovaOpen(!novaOpen);
								}}
							/>
						)}
						{quiet && view.phase !== "complete" && !chatAvailable && (
							<span className="chip" data-testid="nova-quiet-chip">
								Nova · Quiet
							</span>
						)}
					</div>
				)}
				{view.phase !== "complete" && (
					<p className="text-xs text-muted" data-testid="break-reassurance">
						Checked answers are saved. Return from your missions to carry on.
						{answer.trim() && " An answer you have not checked is not saved yet."}
					</p>
				)}

				{step !== null && <FlightPlan current={step} />}

				{view.phase !== "complete" && quiet && (
					<div data-testid="quiet-objective">
						<p className="meta">Today's mission</p>
						<p className="mt-1 font-display text-2xl leading-tight font-bold sm:text-3xl" data-testid="objective-title">
							{session.objective.title}
						</p>
					</div>
				)}

				{view.phase !== "complete" && !quiet && (
					<div className="flex items-center gap-4">
						<Nova state={novaState} size={160} priority className="w-28 shrink-0 sm:w-40" />
						<div className="bubble">
							<p className="meta">Today's mission</p>
							<p
								className="mt-1 font-display text-2xl leading-tight font-bold sm:text-3xl"
								data-testid="objective-title"
							>
								{session.objective.title}
							</p>
							<p className="mt-3 text-sm text-soft" data-testid="phase-support">
								{gate ? "Take a moment with your feedback. You choose when to continue." : PHASE_SUPPORT[view.phase]}
							</p>
						</div>
					</div>
				)}

				{askCheckIn && !(view.phase === "instruction" && narration) && <section className="card">{checkIn}</section>}

				{gate && (
					<AnswerFeedback
						key={spokenKey}
						feedback={gate}
						onNext={() => {
							const shownAt = feedbackShownAt.current;
							if (!gate.correct && shownAt !== null) {
								sendLearningEvent({
									sessionId: session.sessionId,
									name: "feedback_viewed",
									value: performance.now() - shownAt,
								});
							}
							setGate(null);
							setTutorText(null);
						}}
						extras={
							<>
								{view.phase === "guided" && (
									<button
										type="button"
										className="link min-h-11"
										disabled={tutor.pending}
										onClick={() => void tutor.run()}
									>
										{tutor.pending ? "Thinking…" : "Explain it another way"}
									</button>
								)}
								{speaker.supported && (
									<button
										type="button"
										className="link min-h-11"
										onClick={() => {
											replayed("feedback");
											speaker.speak([gate.message, gate.workedSolution, tutorText].filter(Boolean).join(" "));
										}}
									>
										Hear it again
									</button>
								)}
							</>
						}
					>
						{tutorText && (
							<div className="bubble text-sm" data-testid="tutor-text">
								{tutorText}
							</div>
						)}
						<ErrorBox error={tutor.error} />
					</AnswerFeedback>
				)}

				{view.phase === "instruction" && view.explanationSteps && view.explanationSteps.length > 0 && (
					<ExplanationStepper
						key={`explain:${session.sessionId}`}
						steps={view.explanationSteps}
						title={session.objective.title}
						intro={narration}
						introExtra={askCheckIn ? checkIn : null}
						motion={
							<ConceptMotion
								objectiveCode={session.objective.code}
								onNarrate={narrate}
								onPauseNarration={pauseNarration}
							/>
						}
						narrate={narrate}
						stopNarration={speaker.stop}
						onReady={() => void act.run({ action: "continue" })}
						readyPending={act.pending}
						onHear={
							speaker.supported
								? (text) => {
										replayed("question");
										speaker.speak([text, tutorText ?? ""].join(" "));
									}
								: undefined
						}
						extras={
							<button type="button" className="link min-h-11" disabled={tutor.pending} onClick={() => void tutor.run()}>
								{tutor.pending ? "Thinking…" : "Explain it another way"}
							</button>
						}
					>
						{tutorText && (
							<div className="bubble text-sm" data-testid="tutor-text">
								{tutorText}
							</div>
						)}
						<ErrorBox error={tutor.error} />
					</ExplanationStepper>
				)}

				{saved && <AnswerSaved key={spokenKey} onNext={() => setSaved(false)} />}

				{finishing && (
					<output className="bubble block text-sm" data-testid="time-up-note">
						Today's mission time is up. Finish this question, then the mission lands.
					</output>
				)}

				{view.item && !gate && !saved && (
					<section className="card space-y-4" data-testid="question">
						{view.item.prompt.includes(BLANK) && <p className="meta">Find the missing number</p>}
						<p className="font-display text-4xl leading-tight" data-testid="prompt" data-prompt={view.item.prompt}>
							<PromptText prompt={view.item.prompt} />
						</p>
						<p id="answer-format" className="text-sm text-soft" data-testid="answer-format">
							{answerFormat(view.item)}
						</p>
						{view.item.choices ? (
							<fieldset
								ref={choicesRef}
								className="grid min-w-0 grid-cols-2 gap-3"
								aria-label="Answer choices"
								aria-describedby="answer-format"
								onKeyDown={moveChoiceFocus}
							>
								{view.item.choices.map((c) => (
									<button
										key={c}
										type="button"
										className="answer"
										data-testid="choice"
										disabled={act.pending}
										onClick={() => submit(c)}
									>
										{c}
									</button>
								))}
							</fieldset>
						) : view.item.type === "digit_slide" ? (
							<DigitSlide
								key={spokenKey}
								prompt={view.item.prompt}
								disabled={act.pending}
								gridRef={slideRef}
								onCheck={submit}
							/>
						) : (
							<form
								className="flex gap-2"
								onSubmit={(e) => {
									e.preventDefault();
									submit(answer);
								}}
							>
								<input
									ref={inputRef}
									className="input text-lg"
									{...(view.item.type === "written"
										? { inputMode: "text", spellCheck: false, autoCorrect: "off", autoCapitalize: "off" }
										: { inputMode: "decimal" })}
									autoComplete="off"
									aria-label="Your answer"
									aria-describedby="answer-format"
									value={answer}
									maxLength={64}
									onChange={(e) => setAnswer(e.target.value)}
								/>
								<button type="submit" className="btn" disabled={act.pending || !answer.trim()}>
									Check
								</button>
							</form>
						)}
						{(session.voice || speaker.supported) && (
							<VoiceControls
								item={view.item}
								speaker={speaker}
								listener={listener}
								heard={heard}
								typed={!view.item.choices && view.item.type !== "digit_slide"}
								onReplay={() => replayed("question")}
							/>
						)}
						{view.canHint && (
							<button
								type="button"
								className="link min-h-11 text-sm"
								disabled={act.pending}
								onClick={() => void act.run({ action: "hint" })}
							>
								Show a hint
							</button>
						)}
						{session.hint && (
							<div className="note-hint" data-testid="hint">
								<p>Hint: {session.hint}</p>
								{hintLine && <NumberLine line={hintLine} />}
							</div>
						)}
						{(view.phase === "independent" || view.phase === "review" || view.phase === "diagnostic") && (
							<p className="meta">Your answers are saved. We will look at them after the check.</p>
						)}
					</section>
				)}

				{view.phase === "guided" && !gate && !saved && (
					<ConceptMotion
						objectiveCode={session.objective.code}
						compact
						onNarrate={narrate}
						onPauseNarration={pauseNarration}
					/>
				)}

				{chatAvailable && !quiet && (
					<TutorChat
						key={`chat:${session.sessionId}`}
						sessionId={session.sessionId}
						question={view.item?.prompt}
						onOpen={chatOpened}
					/>
				)}
				{quiet && (
					<div id={novaPanelId} hidden={!(chatAvailable && novaOpen)}>
						{chatAvailable && novaOpen && (
							<TutorChat
								key={`chat:${session.sessionId}`}
								sessionId={session.sessionId}
								question={view.item?.prompt}
								onHide={() => setNovaOpen(false)}
							/>
						)}
					</div>
				)}

				{view.phase === "complete" && !gate && extra && (
					<section className="space-y-6" data-testid="extra-result">
						<div className="grid items-center gap-6 sm:grid-cols-[1fr_auto]">
							<div className="space-y-3">
								<p className="meta">Extra practice done</p>
								<h2 className="font-display text-5xl leading-none sm:text-6xl">
									Nice <i className="text-accent">practice!</i>
								</h2>
								<p className="text-soft">{session.objective.statement}</p>
							</div>
							<Nova state="proud" size={200} className="mx-auto" />
						</div>
						<p className="card text-sm text-soft">
							Extra practice keeps skills fresh. It does not change the course: the next mission is still waiting.
						</p>
						<FeelingCheck studentId={session.studentId} sessionId={session.sessionId} feeling={session.feeling} />
						<Link to="/students/$studentId" params={{ studentId: session.studentId }} className="btn">
							Back to missions
						</Link>
					</section>
				)}

				{view.phase === "complete" && !gate && !extra && session.result && (
					<section className="space-y-6" data-testid="result">
						<Confetti />
						<div className="grid items-center gap-6 sm:grid-cols-[1fr_auto]">
							<div className="space-y-3">
								<p className="meta">Mission complete</p>
								<h2 className="font-display text-5xl leading-none sm:text-6xl">
									Well done for <i className="text-accent">finishing!</i>
								</h2>
								<p className="text-soft">{session.objective.statement}</p>
							</div>
							<Nova state="proud" size={200} className="mx-auto" />
						</div>

						<LessonSummary title={session.objective.title} status={session.result.status} />
						{session.streak.best > 0 && (
							<div className="card flex items-center gap-5" data-testid="result-streak">
								<p className="font-display text-5xl leading-none text-accent tabular-nums">{session.streak.best}</p>
								<div>
									<p className="meta">Best focus streak</p>
									<p className="mt-1 text-sm text-soft">Right in a row, no hint.</p>
								</div>
							</div>
						)}
						<details className="card space-y-3">
							<summary className="min-h-11 cursor-pointer py-3 text-sm">Check details</summary>
							<p className="flex flex-wrap items-center gap-2">
								<span className="text-soft">Status now:</span> <StatusBadge status={session.result.status} />
							</p>
							<ul className="space-y-2 text-sm text-soft">
								{session.result.reasons.map((r) => (
									<li key={r} className="flex gap-2">
										<span aria-hidden="true" className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" />
										{r}
									</li>
								))}
							</ul>
						</details>

						<RateConfidence
							before={confidence.before}
							after={confidence.after}
							onRate={(value) => void act.run({ action: "confidence", moment: "after", value })}
						/>

						{session.result.nextReviewAt && (
							<div className="card flex items-center gap-5">
								<p className="font-display text-5xl leading-none text-hint">
									{formatWeekday(session.result.nextReviewAt)}
								</p>
								<div>
									<p className="meta">Next review check</p>
									<p className="mt-1 text-sm">
										{formatDate(session.result.nextReviewAt)}. A short check to see what you remember then.{" "}
										{recallUnlock(session.result.status)}
									</p>
								</div>
							</div>
						)}

						<Link to="/students/$studentId" params={{ studentId: session.studentId }} className="btn">
							Back to course
						</Link>
					</section>
				)}

				<ErrorBox error={act.error} />
			</main>
		</div>
	);
}

function VoiceControls({
	item,
	speaker,
	listener,
	heard,
	typed,
	onReplay,
}: {
	item: { prompt: string; choices?: string[] | null };
	speaker: ReturnType<typeof useSpeaker>;
	listener: ReturnType<typeof useListener>;
	heard: { said: string; number: string | null } | null;
	typed: boolean;
	onReplay: () => void;
}) {
	const { status } = listener;
	return (
		<div className="space-y-2" data-testid="voice-controls">
			<div className="flex flex-wrap items-center gap-2">
				{speaker.supported && (
					<button
						type="button"
						className="btn-secondary"
						data-testid="hear-again"
						onClick={() => {
							onReplay();
							speaker.speak(questionSpeech(item));
						}}
					>
						Hear it again
					</button>
				)}
				{typed && status === "ready" && (
					<button
						type="button"
						className="btn-secondary"
						data-testid="say-it"
						onClick={() => {
							speaker.stop();
							listener.listen();
						}}
					>
						Say my answer
					</button>
				)}
				{typed && status === "listening" && (
					<button type="button" className="btn" data-testid="listening" onClick={listener.stop}>
						Listening… tap to stop
					</button>
				)}
			</div>
			{typed && status === "unavailable" && (
				<p className="meta" data-testid="voice-unavailable">
					Speaking answers does not work on this device yet. Type your answer instead.
				</p>
			)}
			{heard && (
				<p className="text-sm text-soft" data-testid="heard" aria-live="polite">
					I heard “{heard.said}”.{" "}
					{heard.number
						? `That is ${heard.number}. Press Check if it is right.`
						: "I could not find a number in that. Try again or type it."}
				</p>
			)}
			{listener.error && <p className="text-sm text-soft">{listener.error}</p>}
		</div>
	);
}
