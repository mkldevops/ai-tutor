import type { CompetencyStatus } from "#/domain/types";
import { WALL_TIME_FACTOR } from "#/learning-engine/time-box";
import type { FocusDay, MissionMoveView, MissionResponse, NextRecall } from "#/server/services/mission";
import { SprintButton } from "./bonus-sprint";
import { Nova } from "./nova";
import { formatDate, formatWeekday } from "./status";

const NUMBER_WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];

export const countWord = (n: number) => NUMBER_WORDS[n] ?? String(n);

export const usedMinutes = (activeMs: number) => Math.floor(activeMs / 60_000);

export function waitingLabel(move: Pick<MissionMoveView, "kind" | "waitingDays">): string | null {
	if (move.kind !== "review" || move.waitingDays === null) return null;
	if (move.waitingDays === 0) return "Due today";
	return `Waiting ${move.waitingDays} ${move.waitingDays === 1 ? "day" : "days"}`;
}

export function MissionMoves({ moves }: { moves: MissionMoveView[] }) {
	return (
		<ol className="space-y-2" aria-label="Today's moves" data-testid="mission-moves">
			{moves.map((move, i) => {
				const waiting = waitingLabel(move);
				return (
					<li
						key={`${move.kind}:${move.code}`}
						className="flex items-center gap-3 rounded-[10px] border px-3 py-2.5"
						style={
							move.kind === "review"
								? { borderColor: "rgb(255 181 71 / 0.35)", background: "rgb(255 181 71 / 0.08)" }
								: { borderColor: "rgb(255 255 255 / 0.10)", background: "rgb(255 255 255 / 0.05)" }
						}
						data-testid="mission-move"
						data-kind={move.kind}
						data-objective={move.code}
					>
						<span
							className={`grid size-9 shrink-0 place-items-center rounded-lg border font-display font-bold ${
								move.kind === "review" ? "border-hint text-hint" : "border-accent text-accent"
							}`}
							aria-hidden="true"
						>
							{i + 1}
						</span>
						<div className="min-w-0 flex-1">
							<p className="font-semibold">
								{move.kind === "review" ? "Recall · " : "New step · "}
								{move.title}
							</p>
							{move.kind === "review" && move.dueAt && (
								<p className="text-sm text-soft">Was due {formatDate(move.dueAt)}</p>
							)}
						</div>
						{waiting && (
							<span
								className="chip shrink-0"
								style={{ background: "rgb(255 181 71 / 0.16)", color: "var(--color-hint)" }}
								data-testid="waiting-chip"
							>
								{waiting}
							</span>
						)}
					</li>
				);
			})}
		</ol>
	);
}

export function FocusWeek({ days }: { days: FocusDay[] }) {
	const count = days.filter((d) => d.focused).length;
	return (
		<ul
			className="flex justify-center gap-2"
			aria-label={`${count} focus ${count === 1 ? "day" : "days"} in the last 7 days`}
			data-testid="focus-week"
		>
			{days.map((d) => (
				<li
					key={d.date}
					className="flex w-9 flex-col items-center gap-1.5"
					data-focused={d.focused}
					aria-current={d.today ? "date" : undefined}
				>
					<span
						aria-hidden="true"
						className="size-3 rounded-full border"
						style={{
							background: d.focused ? "var(--color-accent)" : "transparent",
							borderColor: d.focused ? "var(--color-accent)" : d.today ? "var(--color-hint)" : "var(--color-rim)",
						}}
					/>
					<span className="font-mono text-xs text-muted">
						<span className="sr-only">{d.focused ? "Focus day, " : "No session, "}</span>
						{d.label.slice(0, 1)}
						<span className="sr-only">{d.label.slice(1)}</span>
					</span>
				</li>
			))}
		</ul>
	);
}

export function focusCount(days: FocusDay[]) {
	return days.filter((d) => d.focused).length;
}

export function recallUnlock(status: CompetencyStatus): string {
	if (status === "secure") return "Pass it and this step becomes Lasting.";
	if (status === "mastered") return "Pass it and this step stays Lasting.";
	return "Pass it and this step is back on track.";
}

export function RecallCard({ recall }: { recall: NextRecall }) {
	return (
		<div className="card flex items-center gap-5" data-testid="next-recall">
			<p className="font-display text-5xl leading-none text-hint">{formatWeekday(recall.at)}</p>
			<div>
				<p className="meta">Next recall</p>
				<p className="mt-1 text-sm">
					{recall.title}, {formatDate(recall.at)}. {recallUnlock(recall.status)}
				</p>
			</div>
		</div>
	);
}

export function MissionLanding({
	mission,
	name,
	sprintPending = false,
	onSprint,
}: {
	mission: MissionResponse;
	name: string;
	sprintPending?: boolean;
	onSprint?: () => void;
}) {
	const { timeBox, today, nextRecall, focusDays } = mission;
	const focus = focusCount(focusDays);
	return (
		<section
			aria-labelledby="landing-title"
			className="panel-space surface-space space-y-5"
			data-testid="mission"
			data-reason={mission.reason}
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<p className="meta" data-testid="landing-meta">
					Mission landed · {timeBox.limitMinutes} min
				</p>
				{focus > 0 && (
					<span className="chip" data-testid="focus-count">
						{focus} focus {focus === 1 ? "day" : "days"} this week
					</span>
				)}
			</div>
			<div className="grid items-center gap-5 sm:grid-cols-[1fr_auto]">
				<div className="space-y-3">
					<h2 id="landing-title" className="font-display text-4xl leading-none sm:text-5xl">
						Time to land. <i className="text-accent">Well flown today.</i>
					</h2>
					<p className="text-soft" data-testid="landing-copy">
						{timeBox.reason === "wall"
							? `${name} has been at it for ${timeBox.limitMinutes * WALL_TIME_FACTOR} minutes in this sitting.`
							: `${name} has done today's ${timeBox.limitMinutes} minutes.`}{" "}
						The course carries on next time. You can always do more after: extra practice below is still open.
					</p>
				</div>
				<Nova state="proud" size={160} className="mx-auto" />
			</div>
			{today.length > 0 && (
				<ul className="card space-y-2" aria-label="Done today" data-testid="landing-today">
					{today.map((t) => (
						<li key={t.id} className="flex items-center justify-between gap-3">
							<span className="font-semibold">
								{t.kind === "review" ? "Recall · " : ""}
								{t.title}
							</span>
							<span className="chip shrink-0">{t.finished ? "Finished" : "Carries on next time"}</span>
						</li>
					))}
				</ul>
			)}
			{mission.bestStreakToday > 0 && (
				<div className="card flex items-center gap-5" data-testid="landing-streak">
					<p className="font-display text-5xl leading-none text-accent tabular-nums">{mission.bestStreakToday}</p>
					<div>
						<p className="meta">Best focus streak today</p>
						<p className="mt-1 text-sm text-soft">
							Right in a row, no hint. Mistakes in practice do not count against you.
						</p>
					</div>
				</div>
			)}
			{nextRecall && <RecallCard recall={nextRecall} />}
			{mission.sprint.ready && onSprint && <SprintButton pending={sprintPending} onStart={onSprint} />}
			<FocusWeek days={focusDays} />
		</section>
	);
}
