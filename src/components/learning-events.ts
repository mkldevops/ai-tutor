import { type ClientLearningEvent, LEARNING_EVENT_VALUE_MAX, LEARNING_EVENTS } from "#/domain/learning-events";

export const LEARNING_EVENTS_URL = "/api/learning-events";

export function sendLearningEvent(event: ClientLearningEvent, { beacon = false } = {}): void {
	if (typeof window === "undefined") return;
	const max = (LEARNING_EVENTS[event.name] as { max?: number }).max ?? LEARNING_EVENT_VALUE_MAX;
	const value = event.value === undefined ? undefined : Math.min(max, Math.max(0, Math.round(event.value)));
	const body = JSON.stringify({ ...event, value });
	try {
		if (beacon && typeof navigator.sendBeacon === "function") {
			if (navigator.sendBeacon(LEARNING_EVENTS_URL, new Blob([body], { type: "application/json" }))) return;
		}
		void fetch(LEARNING_EVENTS_URL, {
			method: "POST",
			headers: { "content-type": "application/json" },
			credentials: "same-origin",
			keepalive: true,
			body,
		}).catch(() => undefined);
	} catch {
		// Learning events are best effort; the lesson never waits for them.
	}
}
