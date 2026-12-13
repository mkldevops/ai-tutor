import { useState } from "react";
import { MISSION_FEELING_VALUE, MISSION_FEELINGS } from "#/domain/learning-events";
import { missionFeelingFn } from "#/server/functions";
import type { FeelingToday } from "#/server/services/learning-events";
import { ErrorBox, useAction } from "./form";

export function FeelingCheck({
	studentId,
	sessionId,
	feeling,
}: {
	studentId: string;
	sessionId?: string;
	feeling: FeelingToday;
}) {
	const [value, setValue] = useState<number | null>(feeling.value);
	const save = useAction(async (next: number) => {
		const res = await missionFeelingFn({ data: { studentId, value: next, sessionId } });
		setValue(res.value ?? next);
	});
	if (!feeling.ask && feeling.value === null) return null;
	if (value === MISSION_FEELING_VALUE.skipped) return null;
	const answered = value !== null;
	return (
		<fieldset className="card space-y-3" data-testid="feeling-check">
			<legend className="mb-3 font-display text-xl font-semibold">How was today?</legend>
			<div className="flex flex-wrap gap-2">
				{MISSION_FEELINGS.map((f) => (
					<button
						key={f.feeling}
						type="button"
						className="min-h-11 rounded-md border px-4 text-[15px] transition-colors aria-disabled:cursor-not-allowed"
						style={
							value === f.value
								? {
										borderColor: "var(--color-accent)",
										background: "rgb(94 227 216 / 0.16)",
										color: "var(--color-accent)",
										fontWeight: 600,
									}
								: { borderColor: "rgb(255 255 255 / 0.14)", color: "var(--color-mist)" }
						}
						aria-pressed={value === f.value}
						aria-disabled={save.pending || answered}
						onClick={() => {
							if (!save.pending && !answered) void save.run(f.value);
						}}
					>
						{f.label}
					</button>
				))}
			</div>
			{answered ? (
				<output className="block text-sm text-soft" data-testid="feeling-thanks">
					Thanks. Your grown-up can see this too.
				</output>
			) : (
				<button
					type="button"
					className="min-h-11 text-sm text-muted underline underline-offset-4 disabled:cursor-not-allowed"
					disabled={save.pending}
					onClick={() => void save.run(MISSION_FEELING_VALUE.skipped)}
				>
					Skip for today
				</button>
			)}
			<ErrorBox error={save.error} />
		</fieldset>
	);
}
