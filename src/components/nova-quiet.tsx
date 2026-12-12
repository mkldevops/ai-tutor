import type { NovaMode } from "#/domain/types";
import { FOCUS_STREAK_SEGMENTS, streakSegments } from "#/learning-engine/focus-streak";

const MODE_LABEL: Record<NovaMode, string> = { coach: "Coach me", quiet: "Quiet — just questions" };

export function NovaModeSwitch({
	mode,
	pending,
	onChange,
}: {
	mode: NovaMode;
	pending: boolean;
	onChange: (mode: NovaMode) => void;
}) {
	return (
		<fieldset className="flex flex-wrap items-center gap-3" data-testid="nova-mode" data-mode={mode}>
			<legend className="meta float-left mr-1">Nova today</legend>
			<div className="flex flex-wrap gap-1 rounded-lg border p-1" style={{ borderColor: "rgb(255 255 255 / 0.14)" }}>
				{(Object.keys(MODE_LABEL) as NovaMode[]).map((m) => (
					<button
						key={m}
						type="button"
						className="min-h-11 rounded-md px-4 text-[15px] transition-colors disabled:cursor-not-allowed"
						style={
							m === mode
								? { background: "rgb(94 227 216 / 0.16)", color: "var(--color-accent)", fontWeight: 600 }
								: { color: "var(--color-mist)" }
						}
						aria-pressed={m === mode}
						disabled={pending}
						onClick={() => {
							if (m !== mode) onChange(m);
						}}
					>
						{MODE_LABEL[m]}
					</button>
				))}
			</div>
		</fieldset>
	);
}

export function FocusStreakBar({ current }: { current: number }) {
	const filled = streakSegments(current);
	return (
		<div className="flex items-center gap-3" data-testid="focus-streak" data-streak={current}>
			<span className="meta">Focus streak</span>
			<span className="flex gap-1.5" aria-hidden="true">
				{Array.from({ length: FOCUS_STREAK_SEGMENTS }, (_, i) => (
					<span
						// biome-ignore lint/suspicious/noArrayIndexKey: fixed segments
						key={i}
						className="h-2 w-5 rounded-full border sm:w-7"
						data-filled={i < filled}
						style={
							i < filled
								? { background: "var(--color-accent)", borderColor: "var(--color-accent)" }
								: { borderColor: "var(--color-rim)" }
						}
					/>
				))}
			</span>
			<span className="font-display text-xl font-bold text-accent tabular-nums">
				{current}
				<span className="sr-only"> right in a row without a hint</span>
			</span>
		</div>
	);
}

export function AskNovaPill({ open, controls, onToggle }: { open: boolean; controls: string; onToggle: () => void }) {
	return (
		<div className="flex items-center gap-2">
			<span className="chip" data-testid="nova-quiet-chip">
				Nova · Quiet
			</span>
			<button
				type="button"
				className="btn-secondary rounded-full py-1 pr-4 pl-1.5"
				data-testid="ask-nova"
				aria-expanded={open}
				aria-controls={controls}
				onClick={onToggle}
			>
				<img src="/mascot/nova-avatar.webp" alt="" width={32} height={32} className="size-8" />
				{open ? "Hide Nova" : "Ask Nova"}
			</button>
		</div>
	);
}
