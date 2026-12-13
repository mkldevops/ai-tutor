import { z } from "zod";

export const LEARNING_EVENT_VALUE_MAX = 86_400_000;

type EventSpec = {
	origin: "client" | "server";
	value: "none" | "required";
	max?: number;
};

export const LEARNING_EVENTS = {
	lesson_exit: { origin: "client", value: "none" },
	hint_opened: { origin: "server", value: "none" },
	audio_replayed: { origin: "client", value: "none" },
	chat_opened: { origin: "client", value: "none" },
	nova_mode_changed: { origin: "server", value: "none" },
	feedback_viewed: { origin: "client", value: "required", max: 60 * 60_000 },
	mission_landed: { origin: "server", value: "none" },
	sprint_started: { origin: "server", value: "none" },
	mission_feeling: { origin: "server", value: "required", max: 4 },
} as const satisfies Record<string, EventSpec>;

export type LearningEventName = keyof typeof LEARNING_EVENTS;

export const LEARNING_EVENT_NAMES = Object.keys(LEARNING_EVENTS) as [LearningEventName, ...LearningEventName[]];

export const learningEventNameSchema = z.enum(LEARNING_EVENT_NAMES);

export type ClientLearningEventName = {
	[K in LearningEventName]: (typeof LEARNING_EVENTS)[K]["origin"] extends "client" ? K : never;
}[LearningEventName];

export const CLIENT_LEARNING_EVENT_NAMES = LEARNING_EVENT_NAMES.filter(
	(n) => LEARNING_EVENTS[n].origin === "client",
) as [ClientLearningEventName, ...ClientLearningEventName[]];

export const NOVA_MODE_EVENT_VALUE = { coach: 0, quiet: 1 } as const;

export const MISSION_FEELING_VALUE = { skipped: 0, too_easy: 1, just_right: 2, too_hard: 3, boring: 4 } as const;

export type MissionFeeling = Exclude<keyof typeof MISSION_FEELING_VALUE, "skipped">;

export const MISSION_FEELINGS: readonly { feeling: MissionFeeling; value: number; label: string }[] = [
	{ feeling: "too_easy", value: MISSION_FEELING_VALUE.too_easy, label: "Too easy" },
	{ feeling: "just_right", value: MISSION_FEELING_VALUE.just_right, label: "Just right" },
	{ feeling: "too_hard", value: MISSION_FEELING_VALUE.too_hard, label: "Too hard" },
	{ feeling: "boring", value: MISSION_FEELING_VALUE.boring, label: "Boring" },
];

export const missionFeelingValueSchema = z.number().int().min(0).max(4);

export function missionFeelingLabel(value: number | null | undefined): string | null {
	return MISSION_FEELINGS.find((f) => f.value === value)?.label ?? null;
}

export const learningEventItemSchema = z.enum(["question", "feedback"]);
export type LearningEventItem = z.infer<typeof learningEventItemSchema>;

export const clientLearningEventSchema = z
	.object({
		sessionId: z.string().regex(/^[A-Za-z0-9_-]{1,36}$/),
		name: z.enum(CLIENT_LEARNING_EVENT_NAMES),
		value: z.number().int().min(0).max(LEARNING_EVENT_VALUE_MAX).optional(),
		item: learningEventItemSchema.optional(),
	})
	.strict()
	.superRefine((event, ctx) => {
		const spec: EventSpec = LEARNING_EVENTS[event.name];
		if (spec.value === "none" && event.value !== undefined) {
			ctx.addIssue({ code: "custom", path: ["value"], message: `${event.name} takes no value` });
		}
		if (spec.value === "required" && event.value === undefined) {
			ctx.addIssue({ code: "custom", path: ["value"], message: `${event.name} needs a value` });
		}
		if (spec.max !== undefined && event.value !== undefined && event.value > spec.max) {
			ctx.addIssue({ code: "custom", path: ["value"], message: `${event.name} value is too large` });
		}
	});

export type ClientLearningEvent = z.input<typeof clientLearningEventSchema>;
