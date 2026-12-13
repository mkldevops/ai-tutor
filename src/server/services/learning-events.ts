import {
	type ClientLearningEvent,
	clientLearningEventSchema,
	LEARNING_EVENT_VALUE_MAX,
	type LearningEventName,
} from "#/domain/learning-events";
import type { Item } from "#/domain/types";
import { currentItem } from "#/learning-engine/lesson";
import { utcDay } from "#/learning-engine/time-box";
import type { DataStore, LearningEventRecord, LearningSessionRecord, NewRecord } from "../store/types";
import { AppError, notFound } from "./errors";
import type { Actor } from "./family";

export type LearningEventInput = NewRecord<LearningEventRecord>;

type Owner = { familyId: string; studentId: string };

const clampValue = (value: number | null | undefined) =>
	value === null || value === undefined || !Number.isFinite(value)
		? null
		: Math.min(LEARNING_EVENT_VALUE_MAX, Math.max(0, Math.round(value)));

export function learningEvent(
	owner: Owner,
	name: LearningEventName,
	fields: Partial<Omit<LearningEventInput, "familyId" | "studentId" | "name">> = {},
): LearningEventInput {
	return {
		familyId: owner.familyId,
		studentId: owner.studentId,
		sessionId: fields.sessionId ?? null,
		objectiveCode: fields.objectiveCode ?? null,
		templateKey: fields.templateKey ?? null,
		phase: fields.phase ?? null,
		name,
		value: clampValue(fields.value),
	};
}

export function sessionEvent(
	session: Pick<LearningSessionRecord, "id" | "familyId" | "studentId" | "objectiveCode" | "phase">,
	name: LearningEventName,
	fields: { item?: Pick<Item, "objectiveCode" | "templateKey"> | null; value?: number | null } = {},
): LearningEventInput {
	return learningEvent(session, name, {
		sessionId: session.id,
		objectiveCode: fields.item?.objectiveCode ?? session.objectiveCode,
		templateKey: fields.item?.templateKey ?? null,
		phase: session.phase,
		value: fields.value,
	});
}

export async function recordLearningEvent(store: DataStore, event: LearningEventInput): Promise<void> {
	try {
		await store.learning_events.create(event);
	} catch (e) {
		console.error("[ai-tutor] learning event not recorded", event.name, e instanceof Error ? e.message : e);
	}
}

export async function recordMissionLanded(
	store: DataStore,
	student: { id: string; familyId: string },
	now: Date,
): Promise<void> {
	try {
		const { rows } = await store.learning_events.listLatest({ studentId: student.id, name: "mission_landed" }, 1);
		const last = rows[0];
		if (last && utcDay(new Date(last.createdAt)) === utcDay(now)) return;
		await store.learning_events.create(
			learningEvent({ familyId: student.familyId, studentId: student.id }, "mission_landed"),
		);
	} catch (e) {
		console.error("[ai-tutor] learning event not recorded", "mission_landed", e instanceof Error ? e.message : e);
	}
}

async function answeredItem(store: DataStore, session: LearningSessionRecord) {
	const { rows } = await store.assessment_attempts.listLatest({ sessionId: session.id }, 1);
	const attempt = rows[0];
	return attempt ? { objectiveCode: attempt.objectiveCode, templateKey: attempt.templateKey ?? undefined } : null;
}

export async function recordClientLearningEvent(
	store: DataStore,
	actor: Actor,
	input: ClientLearningEvent,
): Promise<LearningEventRecord> {
	const parsed = clientLearningEventSchema.safeParse(input);
	if (!parsed.success) throw new AppError("invalid", "Invalid learning event.");
	const event = parsed.data;
	const session = await store.learning_sessions.get(event.sessionId);
	if (!session || session.familyId !== actor.familyId) throw notFound("Session");
	const onFeedback = event.item === "feedback" || (event.item === undefined && event.name === "feedback_viewed");
	const item = onFeedback ? await answeredItem(store, session) : currentItem(session.state);
	const value = event.name === "lesson_exit" ? session.state.index + 1 : event.value;
	return store.learning_events.create(sessionEvent(session, event.name, { item, value }));
}
