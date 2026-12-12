import { useState } from "react";
import { MISSION_MINUTES_OPTIONS } from "#/domain/types";
import { setMissionMinutesFn } from "#/server/functions";
import { ErrorBox, useAction } from "./form";

export function MissionTimeSettings({
	studentId,
	displayName,
	minutes,
}: {
	studentId: string;
	displayName: string;
	minutes: number;
}) {
	const [value, setValue] = useState(minutes);
	const [saved, setSaved] = useState(false);
	const save = useAction(async (next: number) => {
		const previous = value;
		setValue(next);
		setSaved(false);
		try {
			const res = await setMissionMinutesFn({ data: { studentId, missionMinutes: next } });
			setValue(res.missionMinutes);
			setSaved(true);
		} catch (e) {
			setValue(previous);
			throw e;
		}
	});

	return (
		<section className="card space-y-3" data-testid="mission-time-settings" data-minutes={value}>
			<div>
				<h2 className="h2">Mission length</h2>
				<p className="mt-1 text-sm text-soft">
					Today's mission stops by itself once {displayName} has worked this many minutes. Pauses longer than two
					minutes between answers do not count as work. A sitting also closes once twice that time has passed since it
					began, so long breaks cannot stretch it out. After 30 minutes away, coming back starts a new sitting. The
					current question can always be finished, and extra practice stays open. Days follow UTC.
				</p>
			</div>
			<label className="flex flex-wrap items-center gap-3 text-sm">
				Minutes a day
				<select
					className="input w-24"
					value={value}
					disabled={save.pending}
					onChange={(e) => void save.run(Number(e.target.value))}
				>
					{MISSION_MINUTES_OPTIONS.map((n) => (
						<option key={n} value={n}>
							{n}
						</option>
					))}
				</select>
				{saved && !save.pending && <output className="text-ink-mute">Saved</output>}
			</label>
			<ErrorBox error={save.error} />
		</section>
	);
}
