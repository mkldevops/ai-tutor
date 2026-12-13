import type { CompetencyStatus } from "#/domain/types";
import { WALL_TIME_FACTOR } from "#/learning-engine/time-box";
import type { FocusDay, MissionMoveView, MissionResponse, NextRecall, TodayStep } from "#/server/services/mission";
import { SprintButton } from "./bonus-sprint";
import { FeelingCheck } from "./feeling-check";
import { type StepChip, stepChip } from "./learning-map";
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

const CHIP_STYLE: Partial<Record<StepChip["kind"], React.CSSProperties>> = {
	lasting: { background: "var(--color-star)", color: "var(--color-space-800)" },
	secure: { background: "transparent", color: "var(--color-star)", boxShadow: "inset 0 0 0 1px var(--color-star)" },
	active: { background: "transparent", color: "var(--color-hint)", boxShadow: "inset 0 0 0 1px var(--color-hint)" },
};

export function TodaySteps({ steps }: { steps: TodayStep[] }) {
	return (
		<ul className="card space-y-2" aria-label="Done today" data-testid="landing-today">
			{steps.map((t) => {
				const chip = stepChip(t);
				return (
					<li key={t.id} className="flex items-center justify-between gap-3" data-testid="landing-step">
						<span className="min-w-0 font-semibold">
							{t.kind === "review" ? "Recall · " : ""}
							{t.title}
						</span>
						<span className="chip shrink-0" style={CHIP_STYLE[chip.kind]} data-kind={chip.kind}>
							{chip.label}
						</span>
					</li>
				);
			})}
		</ul>
	);
}

function StatTile({
	label,
	caption,
	testId,
	valueLabel,
	children,
}: {
	label: string;
	caption: string;
	testId: string;
	valueLabel: string;
	children: React.ReactNode;
}) {
	return (
		<div className="card min-w-0 space-y-1.5" data-testid={testId}>
			<p className="meta">{label}</p>
			<p className="font-display text-4xl leading-none font-bold tabular-nums sm:text-5xl">
				<span className="sr-only">{valueLabel}</span>
				<span aria-hidden="true" data-testid={`${testId}-value`}>
					{children}
				</span>
			</p>
			<p className="text-sm text-soft">{caption}</p>
		</div>
	);
}

export function LandingTiles({
	mission,
}: {
	mission: Pick<MissionResponse, "score" | "bestStreakToday" | "confidence">;
}) {
	const { score, bestStreakToday: streak, confidence } = mission;
	if (!score && streak === 0 && !confidence) return null;
	return (
		<div className="grid grid-cols-2 gap-3 sm:grid-cols-3" data-testid="landing-tiles">
			{score && (
				<StatTile
					label="Today"
					caption="answers right"
					testId="tile-score"
					valueLabel={`${score.right} of ${score.answered}`}
				>
					{score.right}
					<span className="text-xl text-muted">/{score.answered}</span>
				</StatTile>
			)}
			{streak > 0 && (
				<StatTile
					label="Best focus streak"
					caption="right in a row, no hint"
					testId="landing-streak"
					valueLabel={String(streak)}
				>
					<span className="text-accent">{streak}</span>
				</StatTile>
			)}
			{confidence && (
				<StatTile
					label="Confidence"
					caption="before and after"
					testId="tile-confidence"
					valueLabel={`${confidence.before} of 5 before, ${confidence.after} of 5 after`}
				>
					{confidence.before} → {confidence.after}
				</StatTile>
			)}
		</div>
	);
}

export function MissionLanding({
	mission,
	name,
	studentId,
	sprintPending = false,
	onSprint,
}: {
	mission: MissionResponse;
	name: string;
	studentId: string;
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
					{mission.wentWell && (
						<p className="text-soft" data-testid="went-well">
							{mission.wentWell}
						</p>
					)}
				</div>
				<Nova state="proud" size={160} className="mx-auto" />
			</div>
			<LandingTiles mission={mission} />
			<FeelingCheck studentId={studentId} feeling={mission.feeling} />
			{mission.bestStreakToday > 0 && (
				<p className="text-sm text-soft">Mistakes in practice do not count against you.</p>
			)}
			{today.length > 0 && <TodaySteps steps={today} />}
			{nextRecall && <RecallCard recall={nextRecall} />}
			{mission.sprint.ready && onSprint && <SprintButton pending={sprintPending} onStart={onSprint} />}
			<FocusWeek days={focusDays} />
		</section>
	);
}
