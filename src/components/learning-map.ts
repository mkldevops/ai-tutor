import type { TodayStep } from "#/server/services/mission";
import { STATUS_LABELS } from "./status";

export { FLIGHT_STEPS, flightStep } from "#/learning-engine/flight";

export type PlanetKind = "lasting" | "secure" | "active" | "review" | "unreached";

export type StepChip = { label: string; kind: PlanetKind };

export function stepChip(step: Pick<TodayStep, "finished" | "status" | "progress">): StepChip {
	if (!step.finished) {
		const p = step.progress;
		return p
			? { label: `${p.done} of ${p.total} · keep going`, kind: "active" }
			: { label: "Carries on next time", kind: "active" };
	}
	if (step.status === "mastered") return { label: "Lasting", kind: "lasting" };
	if (step.status === "secure") return { label: "Secure", kind: "secure" };
	return { label: STATUS_LABELS[step.status], kind: step.status === "needs_review" ? "review" : "active" };
}
