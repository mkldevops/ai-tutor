import { type ReactNode, useEffect, useRef, useState } from "react";
import type { ExplanationStep } from "#/learning-engine/lesson";
import { AUTO_ADVANCE_PAUSE_MS, afterNarration, splitStep } from "./explanation-step";

type Props = {
	steps: ExplanationStep[];
	title: string;
	intro?: boolean;
	introExtra?: ReactNode;
	narrate?: (text: string) => Promise<boolean>;
	stopNarration?: () => void;
	onReady: () => void;
	onHear?: (text: string) => void;
	readyPending: boolean;
	extras: ReactNode;
	motion?: ReactNode;
	children?: ReactNode;
};

export function ExplanationStepper({
	steps,
	title,
	intro = false,
	introExtra,
	narrate,
	stopNarration,
	onReady,
	onHear,
	readyPending,
	extras,
	motion,
	children,
}: Props) {
	const [index, setIndex] = useState(0);
	const [started, setStarted] = useState(!intro);
	const [autoPlay, setAutoPlay] = useState(true);
	const [play, setPlay] = useState(0);
	const [invite, setInvite] = useState(false);
	const heading = useRef<HTMLHeadingElement>(null);
	const introSaid = useRef(false);
	const auto = useRef(autoPlay);
	auto.current = autoPlay;
	const step = steps[index];
	const stepText = step?.text;
	const reminderOnly = steps.every((s) => s.reminder);
	const moved = useRef(false);

	useEffect(() => {
		if (started && intro) heading.current?.focus({ preventScroll: true });
	}, [started, intro]);

	useEffect(() => {
		if (!moved.current || !stepText) return;
		moved.current = false;
		heading.current?.focus({ preventScroll: true });
	}, [stepText]);

	useEffect(() => {
		if (!started || !narrate || !stepText || play === 0 || !auto.current) return;
		let live = true;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const intro = introSaid.current
			? ""
			: reminderOnly
				? "Let's have a quick reminder first."
				: `Today we learn: ${title}.`;
		void narrate([intro, stepText].filter(Boolean).join(" ")).then((finished) => {
			if (finished) introSaid.current = true;
			if (!live) return;
			const next = afterNarration({ index, total: steps.length, finished, autoPlay: auto.current });
			if (next.kind === "next") timer = setTimeout(() => setIndex(next.index), AUTO_ADVANCE_PAUSE_MS);
			if (next.kind === "ready") setInvite(true);
		});
		return () => {
			live = false;
			clearTimeout(timer);
		};
	}, [started, narrate, stepText, index, play, steps.length, title, reminderOnly]);

	if (!step) return null;

	if (!started) {
		return (
			<section className="card space-y-4 p-5 sm:p-6" data-testid="lesson-intro">
				<h2 className="h2">{reminderOnly ? "A quick reminder first" : "Nova explains the lesson"}</h2>
				<p className="text-lg leading-relaxed">
					{reminderOnly
						? "Nova will go over something that helps with today's mission. Then you practise."
						: "Listen and watch while Nova explains. Next, a few quick questions check what you understood. Then you practise."}
				</p>
				<div className="flex flex-wrap items-center gap-2">
					<button
						type="button"
						className="btn min-h-11"
						data-testid="start-lesson"
						onClick={() => {
							setStarted(true);
							setPlay(1);
						}}
					>
						Start the lesson
					</button>
					<button
						type="button"
						className="link min-h-11"
						data-testid="read-lesson"
						onClick={() => {
							setAutoPlay(false);
							setStarted(true);
						}}
					>
						I'd rather read it myself
					</button>
				</div>
				{introExtra && <div className="border-t pt-4">{introExtra}</div>}
			</section>
		);
	}

	const last = index === steps.length - 1;
	const { lead, figures } = splitStep(step.text);
	const go = (next: number) => {
		moved.current = true;
		setInvite(false);
		setIndex(next);
		if (narrate && autoPlay) setPlay((p) => p + 1);
		else stopNarration?.();
	};
	const togglePlay = () => {
		if (autoPlay) {
			setAutoPlay(false);
			stopNarration?.();
			return;
		}
		setAutoPlay(true);
		setPlay((p) => p + 1);
	};

	return (
		<>
			{motion}
			<section className="card space-y-5 p-5 sm:p-6" data-testid="explanation" aria-live="polite">
				<h2 ref={heading} tabIndex={-1} className="meta" data-testid="explanation-step">
					{step.reminder ? "Quick reminder · " : ""}Step {index + 1} of {steps.length}
				</h2>
				<div className="min-h-40 space-y-4 sm:min-h-44">
					{figures.length > 0 && (
						<div className="space-y-1">
							{figures.map((figure) => (
								<p key={figure} className="explain-figure">
									{figure}
								</p>
							))}
						</div>
					)}
					<p className={figures.length > 0 ? "text-lg leading-relaxed text-soft" : "text-xl leading-relaxed"}>{lead}</p>
				</div>
				{children}
				{invite && (
					<p className="bubble text-sm" data-testid="ready-invite">
						That's the lesson. When you feel ready, let's check what you understood.
					</p>
				)}
				<div className="flex flex-wrap items-center gap-2">
					{index > 0 && (
						<button type="button" className="btn-secondary" onClick={() => go(index - 1)}>
							Back
						</button>
					)}
					{!last && (
						<button type="button" className="btn-secondary min-h-11" onClick={() => go(index + 1)}>
							Next
						</button>
					)}
					<button
						type="button"
						className="btn min-h-11"
						data-invite={invite || undefined}
						disabled={readyPending}
						onClick={onReady}
					>
						I'm ready to practise
					</button>
					<ol className="ml-auto flex gap-1.5" aria-hidden="true">
						{steps.map((s, i) => (
							<li key={s.text} className="explain-dot" data-on={i <= index || undefined} />
						))}
					</ol>
				</div>
				<div className="flex flex-wrap gap-x-4 gap-y-1 border-t pt-3 text-sm explain-extras">
					{extras}
					{narrate && (
						<button
							type="button"
							className="link min-h-11"
							data-testid="narration-toggle"
							aria-pressed={autoPlay}
							onClick={togglePlay}
						>
							{autoPlay ? "Pause Nova" : "Let Nova explain"}
						</button>
					)}
					{onHear && (
						<button type="button" className="link min-h-11" data-testid="hear-again" onClick={() => onHear(step.text)}>
							Hear it again
						</button>
					)}
				</div>
			</section>
		</>
	);
}
