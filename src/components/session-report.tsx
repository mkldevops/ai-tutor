import type { ReactNode } from "react";
import { STATUS_LABELS } from "#/components/status";
import { missionFeelingLabel } from "#/domain/learning-events";
import type { EvidenceMode } from "#/domain/types";
import type { MistakePattern } from "#/learning-engine/misconception-feedback";
import type {
	ConfidenceReport,
	FatigueReport,
	MistakeReport,
	Score,
	SessionReport,
	SinceLast,
	StepReport,
} from "#/learning-engine/session-report";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function formatDay(day: string): string {
	return new Date(`${day}T12:00:00.000Z`).toLocaleDateString("en-GB", {
		weekday: "short",
		day: "numeric",
		month: "short",
		timeZone: "UTC",
	});
}

export function scoreText(score: Score | null | undefined): string | null {
	if (!score || score.total === 0) return null;
	return `${score.right} of ${score.total} right`;
}

export function durationText(ms: number | null | undefined): string | null {
	if (ms === null || ms === undefined || !Number.isFinite(ms) || ms <= 0) return null;
	if (ms < 1000) return "under 1 s";
	const seconds = Math.round(ms / 1000);
	if (seconds < 60) return `${seconds} s`;
	const minutes = Math.round(seconds / 60);
	if (minutes < 60) return `${minutes} min`;
	return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export const PHASE_LABELS: Record<EvidenceMode, string> = {
	diagnostic: "First check",
	guided: "With help",
	independent: "On their own",
	review: "Review",
};

const PHASE_ORDER: readonly EvidenceMode[] = ["diagnostic", "guided", "independent", "review"];

export function phaseLines(step: StepReport): { mode: EvidenceMode; label: string; score: string }[] {
	return PHASE_ORDER.flatMap((mode) => {
		const score = scoreText(step.phases[mode]);
		return score ? [{ mode, label: PHASE_LABELS[mode], score }] : [];
	});
}

export function kindLabel(step: Pick<StepReport, "kind" | "sessions">): string {
	if (step.kind === "extra") return `Extra practice${step.sessions > 1 ? `, ${step.sessions} rounds` : ""}`;
	const label = step.kind === "review" ? "Review" : "Lesson";
	return step.sessions > 1 ? `${label}, ${step.sessions} sessions` : label;
}

export function stepDetailLine(step: StepReport): string {
	const parts = [step.hints === 0 ? "No hints" : plural(step.hints, "hint")];
	const median = durationText(step.medianResponseMs);
	if (median) parts.push(`typical answer ${median}`);
	if (step.status) parts.push(`${STATUS_LABELS[step.status.from]} → ${STATUS_LABELS[step.status.to]}`);
	if (!step.finished) parts.push("not finished");
	return `${parts.join(" · ")}.`;
}

export const MISTAKE_LABELS: Record<MistakePattern, string> = {
	"rounding.kept_tail": "Rounding: the right digit is rounded, but the digits after it are kept",
	"rounding.kept_number": "Rounding: the number is written back unchanged",
	"rounding.no_carry": "Rounding: should round up, but the digits are cut off instead of carrying 1",
	"rounding.wrong_place": "Rounding: rounded to the place above or below the one asked",
	"powers10.wrong_direction": "× and ÷ by 10, 100, 1,000: the answer went the wrong way",
	"powers10.too_far": "× and ÷ by 10, 100, 1,000: digits moved too many places",
	"powers10.not_far_enough": "× and ÷ by 10, 100, 1,000: digits moved too few places",
	"powers10.not_moved": "× and ÷ by 10, 100, 1,000: digits not moved",
	"powers10.decimal_point": "× and ÷ by 10, 100, 1,000: decimal point left out",
};

const TREND_LABELS: Record<MistakeReport["trend"], string> = {
	persisting: "Still there",
	new: "New",
	seen: "Seen",
	gone: "Gone",
};

export function mistakeLine(m: MistakeReport, previousDay: string | null): string {
	const before = previousDay ? formatDay(previousDay) : "last time";
	if (m.trend === "gone") return `${plural(m.previous ?? 0, "time")} on ${before}, none today on the same step.`;
	const today = `${plural(m.today, "time")} today`;
	const was =
		m.trend === "persisting" ? ` (${m.previous} on ${before})` : m.trend === "new" ? ` (none on ${before})` : "";
	const example = m.example
		? `, e.g. ${m.example.prompt.replace(/( = \?|\.)$/, "")} answered ${m.example.response}`
		: "";
	return `${today}${was}${example}.`;
}

export function fatigueLines(f: FatigueReport): { key: string; text: string; flagged: boolean }[] {
	const lines: { key: string; text: string; flagged: boolean }[] = [];
	const active = durationText(f.activeMs);
	if (active) {
		lines.push({
			key: "time",
			text: `${active} of active practice, extra practice included, against a ${f.limitMinutes} min mission limit.`,
			flagged: f.overLimit,
		});
	}
	const first = scoreText(f.first?.score);
	const last = scoreText(f.last?.score);
	if (first && last) {
		lines.push({
			key: "accuracy",
			text: f.accuracyDropped
				? `Accuracy fell in the last third of the answers: ${last}, against ${first} in the first third.`
				: `First third of the answers: ${first}. Last third: ${last}.`,
			flagged: f.accuracyDropped,
		});
	}
	const from = durationText(f.first?.medianResponseMs);
	const to = durationText(f.last?.medianResponseMs);
	if (from && to) {
		lines.push({
			key: "speed",
			text: f.slowedDown
				? `Answers slowed down: typical time ${from} at the start, ${to} at the end.`
				: `Typical answer time ${from} at the start, ${to} at the end.`,
			flagged: f.slowedDown,
		});
	}
	return lines;
}

export function confidenceLine(c: ConfidenceReport): string {
	const step = c.kind === "review" ? "the review" : "the lesson";
	const before = c.before === null ? "" : ` (${c.before} before)`;
	const result = `${c.score.right} of ${c.score.total} right ${c.kind === "review" ? "in the review" : "on their own"}`;
	const gap =
		c.gap === "over"
			? " The rating is well above the result."
			: c.gap === "under"
				? " The rating is well below the result."
				: "";
	return `Rated ${c.after} of 5 after ${step}${before}; ${result}.${gap}`;
}

export function novaLine(r: Pick<SessionReport, "nova" | "lessonExits" | "audioReplays">): string | null {
	const parts: string[] = [];
	if (r.nova.chatOpened > 0) parts.push(`Opened the chat with Nova ${plural(r.nova.chatOpened, "time")}`);
	if (r.nova.quietMode !== null) parts.push(r.nova.quietMode ? "Quiet mode on" : "Coach mode on");
	if (r.audioReplays > 0) parts.push(`replayed audio ${plural(r.audioReplays, "time")}`);
	if (r.lessonExits > 0) parts.push(`left a lesson before the end ${plural(r.lessonExits, "time")}`);
	return parts.length === 0 ? null : `${parts.join(" · ")}.`;
}

export function feelingLine(r: Pick<SessionReport, "feeling">): string | null {
	const label = missionFeelingLabel(r.feeling);
	return label ? `Said the day felt: ${label.toLowerCase()}.` : null;
}

export function versionLine(versions: readonly string[], since: SinceLast | null): string | null {
	if (versions.length === 0) return null;
	const now = versions.join(", ");
	if (!since || since.versions.length === 0) return `App version ${now}.`;
	return since.versionChanged
		? `App version ${now}; on ${formatDay(since.day)} it was ${since.versions.join(", ")}.`
		: `Same app version as on ${formatDay(since.day)} (${now}).`;
}

export function sinceLastLine(r: Pick<SessionReport, "accuracy" | "sinceLast">): string | null {
	const s = r.sinceLast;
	if (!s) return null;
	const today = scoreText(s.accuracy.today);
	const before = scoreText(s.accuracy.previous);
	if (!today || !before) return null;
	return `Overall ${today} today, against ${before} on ${formatDay(s.day)}.`;
}

function Card({ id, title, children }: { id: string; title: string; children: ReactNode }) {
	return (
		<section aria-labelledby={`${id}-title`} className="card space-y-3" data-testid={id}>
			<h3 id={`${id}-title`} className="font-display text-lg font-semibold">
				{title}
			</h3>
			{children}
		</section>
	);
}

function Flag({ on }: { on: boolean }) {
	return on ? (
		<span className="badge" data-tone="watch">
			Watch
		</span>
	) : null;
}

export function SessionReportView({ report: r, name }: { report: SessionReport; name: string }) {
	const previousDay = r.sinceLast?.day ?? null;
	const fatigue = fatigueLines(r.fatigue);
	const feeling = feelingLine(r);
	const nova = novaLine(r);
	const version = versionLine(r.versions, r.sinceLast);
	const since = sinceLastLine(r);
	return (
		<div className="space-y-4" data-testid="session-report" data-day={r.day}>
			<p className="text-ink-soft" data-testid="session-summary">
				{scoreText(r.accuracy) ?? "No answers recorded"} across{" "}
				{plural(new Set(r.steps.map((s) => s.code)).size, "step")}.{feeling && ` ${feeling}`}
			</p>

			<Card id="session-steps" title="Steps practised">
				<ul className="divide-y divide-line">
					{r.steps.map((s) => (
						<li key={s.key} className="space-y-1 py-3" data-testid={`session-step-${s.code}-${s.kind}`}>
							<p className="font-semibold">
								{s.title} <span className="text-sm font-normal text-ink-mute">· {kindLabel(s)}</span>
							</p>
							<ul className="flex flex-wrap gap-x-4 text-sm" aria-label="Scores by phase">
								{phaseLines(s).map((p) => (
									<li key={p.mode} data-testid={`phase-${p.mode}`}>
										<span className="text-ink-mute">{p.label}</span> {p.score}
									</li>
								))}
							</ul>
							<p className="text-sm text-ink-soft">{stepDetailLine(s)}</p>
						</li>
					))}
				</ul>
			</Card>

			<div className="grid gap-3 md:grid-cols-2">
				<Card id="session-mistakes" title="Mistake patterns">
					{r.mistakes.length === 0 ? (
						<p className="text-sm text-ink-soft">No recognised mistake pattern in this session.</p>
					) : (
						<ul className="space-y-3">
							{r.mistakes.map((m) => (
								<li key={m.pattern} data-testid={`mistake-${m.pattern}`} data-trend={m.trend}>
									<p className="flex flex-wrap items-center gap-2 font-semibold">
										<span className="badge" data-tone={m.trend === "gone" ? "good" : "watch"}>
											{TREND_LABELS[m.trend]}
										</span>
										{MISTAKE_LABELS[m.pattern]}
									</p>
									<p className="text-sm text-ink-soft">{mistakeLine(m, previousDay)}</p>
								</li>
							))}
						</ul>
					)}
				</Card>

				<Card id="session-fatigue" title="Time and focus">
					{fatigue.length === 0 ? (
						<p className="text-sm text-ink-soft">Too few answers to compare the start and the end.</p>
					) : (
						<ul className="space-y-2 text-sm">
							{fatigue.map((l) => (
								<li key={l.key} data-testid={`fatigue-${l.key}`} data-flagged={l.flagged}>
									<Flag on={l.flagged} /> {l.text}
								</li>
							))}
						</ul>
					)}
				</Card>

				<Card id="session-confidence" title="Confidence and results">
					{r.confidence.length === 0 ? (
						<p className="text-sm text-ink-soft">No confidence rating to compare with a result.</p>
					) : (
						<ul className="space-y-2 text-sm">
							{r.confidence.map((c) => (
								<li key={c.sessionId} data-testid={`confidence-${c.code}`} data-gap={c.gap ?? "none"}>
									<Flag on={c.gap !== null} /> <span className="font-semibold">{c.title}</span>. {confidenceLine(c)}
								</li>
							))}
						</ul>
					)}
				</Card>

				<Card id="session-since" title="Since the last session">
					{!r.sinceLast ? (
						<p className="text-sm text-ink-soft">First recorded session: nothing to compare yet.</p>
					) : (
						<div className="space-y-2 text-sm">
							{since && <p>{since}</p>}
							{r.sinceLast.improved.map((s) => (
								<p key={s.code} data-testid={`improved-${s.code}`}>
									Better: {s.title}, {scoreText(s.today)} against {scoreText(s.previous)}.
								</p>
							))}
							{r.sinceLast.worse.map((s) => (
								<p key={s.code} data-testid={`worse-${s.code}`}>
									<Flag on /> Weaker: {s.title}, {scoreText(s.today)} against {scoreText(s.previous)}.
								</p>
							))}
							{r.sinceLast.improved.length === 0 && r.sinceLast.worse.length === 0 && (
								<p className="text-ink-soft">No step changed clearly on both days.</p>
							)}
						</div>
					)}
				</Card>
			</div>

			{(nova || version) && (
				<div className="space-y-1 text-sm text-ink-soft">
					{nova && <p data-testid="session-nova">{nova}</p>}
					{version && <p data-testid="session-version">{version}</p>}
				</div>
			)}
			<p className="text-xs text-ink-mute">
				One report per UTC day, extra practice included. The bonus sprint is not counted. {name}'s report is visible
				only in this family's parent area.
			</p>
		</div>
	);
}
