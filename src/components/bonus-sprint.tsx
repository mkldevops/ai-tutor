import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { SPRINT_SECONDS } from "#/learning-engine/sprint";
import type { SprintView } from "#/server/services/sprint";
import { secondsLeft, sprintAnnouncement, sprintVerdict } from "./bonus-sprint-text";
import { moveChoiceFocus } from "./choice-focus";
import { answerFormat } from "./lesson-support";
import { PromptText } from "./missing-number-view";
import { useResponseTimer } from "./response-timer";

export function SprintButton({ pending, onStart }: { pending: boolean; onStart: () => void }) {
	return (
		<button type="button" className="btn-secondary" disabled={pending} onClick={onStart} data-testid="sprint-start">
			<svg
				aria-hidden="true"
				width="18"
				height="18"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				strokeWidth="2"
			>
				<circle cx="12" cy="13" r="8" />
				<path d="M12 9v4l2 2M10 2h4" />
			</svg>
			Bonus · 60-second sprint
		</button>
	);
}

const TICK_MS = 250;

export function SprintScreen({
	studentId,
	sprint,
	pending,
	onAnswer,
	onTimeUp,
}: {
	studentId: string;
	sprint: SprintView;
	pending: boolean;
	onAnswer: (response: string, responseMs?: number) => void;
	onTimeUp: () => void;
}) {
	const finished = sprint.status === "finished";
	const [endsAt, setEndsAt] = useState(() => Date.now() + sprint.remainingMs);
	const [now, setNow] = useState(() => Date.now());
	const timeUpSent = useRef(false);

	useEffect(() => {
		setEndsAt(Date.now() + sprint.remainingMs);
		timeUpSent.current = false;
	}, [sprint.remainingMs]);

	useEffect(() => {
		if (finished) return;
		const id = setInterval(() => setNow(Date.now()), TICK_MS);
		return () => clearInterval(id);
	}, [finished]);

	const remaining = finished ? 0 : Math.max(0, endsAt - now);
	const seconds = secondsLeft(remaining);

	useEffect(() => {
		if (!finished && remaining === 0 && !timeUpSent.current) {
			timeUpSent.current = true;
			onTimeUp();
		}
	}, [finished, remaining, onTimeUp]);

	return (
		<section
			aria-labelledby="sprint-title"
			className="panel-space surface-space space-y-5"
			data-testid="sprint"
			data-status={sprint.status}
			data-position={sprint.position}
		>
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div>
					<p className="meta">Bonus · outside the course</p>
					<h2 id="sprint-title" className="font-display text-3xl">
						60-second sprint
					</h2>
				</div>
				<div className="text-right">
					<p
						className="font-display text-5xl leading-none tabular-nums text-accent"
						role="timer"
						aria-label={`${seconds} seconds left`}
						data-testid="sprint-timer"
						data-seconds={seconds}
					>
						{seconds}
						<span className="text-2xl text-soft"> s</span>
					</p>
					<p className="meta mt-1" data-testid="sprint-score">
						{sprint.right} right
					</p>
				</div>
			</div>
			<div
				className="h-1.5 overflow-hidden rounded-full"
				style={{ background: "rgb(255 255 255 / 0.10)" }}
				aria-hidden="true"
			>
				<div
					className="h-full rounded-full bg-accent transition-[width] duration-200"
					style={{ width: `${(remaining / (SPRINT_SECONDS * 1000)) * 100}%` }}
				/>
			</div>
			<output className="sr-only" aria-live="polite" aria-atomic="true" data-testid="sprint-announcement">
				{sprintAnnouncement(seconds, finished)}
			</output>
			{finished ? (
				<SprintResult studentId={studentId} sprint={sprint} />
			) : (
				sprint.item && (
					<SprintQuestion
						key={sprint.position}
						item={sprint.item}
						pending={pending}
						last={sprint.last}
						onAnswer={onAnswer}
					/>
				)
			)}
		</section>
	);
}

function SprintQuestion({
	item,
	pending,
	last,
	onAnswer,
}: {
	item: NonNullable<SprintView["item"]>;
	pending: boolean;
	last: SprintView["last"];
	onAnswer: (response: string, responseMs?: number) => void;
}) {
	const [answer, setAnswer] = useState("");
	const readResponseMs = useResponseTimer(item.id);
	const answerWith = (response: string) => onAnswer(response, readResponseMs());
	const inputRef = useRef<HTMLInputElement>(null);
	const choicesRef = useRef<HTMLFieldSetElement>(null);

	useEffect(() => {
		if (inputRef.current) inputRef.current.focus();
		else choicesRef.current?.querySelector("button")?.focus();
	}, []);

	return (
		<div className="card space-y-4" data-testid="question">
			<p className="font-display text-4xl leading-tight" data-testid="prompt" data-prompt={item.prompt}>
				<PromptText prompt={item.prompt} />
			</p>
			<p id="sprint-answer-format" className="text-sm text-soft">
				{answerFormat(item)}
			</p>
			{item.choices ? (
				<fieldset
					ref={choicesRef}
					className="grid min-w-0 grid-cols-2 gap-3"
					aria-label="Answer choices"
					aria-describedby="sprint-answer-format"
					onKeyDown={moveChoiceFocus}
				>
					{item.choices.map((c) => (
						<button
							key={c}
							type="button"
							className="answer"
							data-testid="choice"
							disabled={pending}
							onClick={() => answerWith(c)}
						>
							{c}
						</button>
					))}
				</fieldset>
			) : (
				<form
					className="flex gap-2"
					onSubmit={(e) => {
						e.preventDefault();
						if (answer.trim()) answerWith(answer);
					}}
				>
					<input
						ref={inputRef}
						className="input text-lg"
						{...(item.type === "written"
							? { inputMode: "text", spellCheck: false, autoCorrect: "off", autoCapitalize: "off" }
							: { inputMode: "decimal" })}
						autoComplete="off"
						aria-label="Your answer"
						aria-describedby="sprint-answer-format"
						value={answer}
						maxLength={64}
						onChange={(e) => setAnswer(e.target.value)}
					/>
					<button type="submit" className="btn" disabled={pending || !answer.trim()}>
						Check
					</button>
				</form>
			)}
			{last && (
				<p className="text-sm text-soft" data-testid="sprint-last" data-correct={last.correct}>
					Last one: {last.correct ? "right" : "not this time"}.
				</p>
			)}
		</div>
	);
}

function SprintResult({ studentId, sprint }: { studentId: string; sprint: SprintView }) {
	return (
		<div className="card flex flex-wrap items-center gap-6" data-testid="sprint-result">
			<p className="font-display text-6xl leading-none tabular-nums" data-testid="sprint-result-score">
				{sprint.right}
				<span className="text-soft">/{sprint.answered}</span>
			</p>
			<div className="min-w-0 flex-1 space-y-1">
				<p className="meta">Right / answered</p>
				<p className="text-soft">{sprintVerdict(sprint.right, sprint.best, sprint.previousBest)}</p>
				<p className="text-sm" data-testid="sprint-best">
					Best sprint: <span className="font-semibold tabular-nums">{sprint.best}</span>
				</p>
				<p className="text-sm text-muted">Sprints never change the course, recalls or the focus streak.</p>
			</div>
			<Link to="/students/$studentId" params={{ studentId }} className="btn">
				Back to the landing
			</Link>
		</div>
	);
}
