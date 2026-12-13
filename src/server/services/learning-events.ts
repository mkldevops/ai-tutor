import {
	type ClientLearningEvent,
	clientLearningEventSchema,
	LEARNING_EVENT_VALUE_MAX,
	type LearningEventName,
	MISSION_FEELING_VALUE,
	missionFeelingValueSchema,
} from "#/domain/learning-events";
import type { Item } from "#/domain/types";
import { feelingDue } from "#/learning-engine/feeling";
import { currentItem } from "#/learning-engine/lesson";
import { utcDay } from "#/learning-engine/time-box";
import type { DataStore, LearningEventRecord, LearningSessionRecord, NewRecord } from "../store/types";
import { AppError, notFound } from "./errors";
import { type Actor, requireStudent } from "./family";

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

export type FeelingToday = { ask: boolean; value: number | null };

export const MISSION_FEELING_DAYS = 14;

const NOT_ASKED: FeelingToday = { ask: false, value: null };

async function latestFeeling(store: DataStore, studentId: string): Promise<LearningEventRecord | undefined> {
	const { rows } = await store.learning_events.listLatest({ studentId, name: "mission_feeling" }, 1);
	return rows.at(-1);
}

function todayOf(last: LearningEventRecord | undefined, now: Date): FeelingToday {
	if (!last || feelingDue(last.createdAt, now)) return { ask: true, value: null };
	return { ask: false, value: last.value };
}

export async function missionFeelingToday(store: DataStore, studentId: string, now: Date): Promise<FeelingToday> {
	try {
		return todayOf(await latestFeeling(store, studentId), now);
	} catch (e) {
		console.error("[ai-tutor] mission feeling not read", e instanceof Error ? e.message : e);
		return NOT_ASKED;
	}
}

export async function recordMissionFeeling(
	store: DataStore,
	actor: Actor,
	input: { studentId: string; value: number; sessionId?: string },
	now: Date,
): Promise<FeelingToday> {
	const value = missionFeelingValueSchema.safeParse(input.value);
	if (!value.success) throw new AppError("invalid", "Invalid feeling.");
	const student = await requireStudent(store, actor, input.studentId);
	const session = input.sessionId ? await store.learning_sessions.get(input.sessionId) : null;
	if (input.sessionId && (!session || session.studentId !== student.id || session.familyId !== actor.familyId)) {
		throw notFound("Session");
	}
	const today = todayOf(await latestFeeling(store, student.id), now);
	if (!today.ask) return today;
	const event = session
		? sessionEvent(session, "mission_feeling", { value: value.data })
		: learningEvent({ familyId: student.familyId, studentId: student.id }, "mission_feeling", { value: value.data });
	const row = await store.learning_events.create(event);
	return { ask: false, value: row.value };
}

export type DayFeeling = { day: string; value: number };

export async function recentMissionFeelings(store: DataStore, studentId: string): Promise<DayFeeling[]> {
	try {
		const { rows } = await store.learning_events.listLatest(
			{ studentId, name: "mission_feeling" },
			MISSION_FEELING_DAYS,
		);
		return rows
			.filter((r) => r.value !== null && r.value !== MISSION_FEELING_VALUE.skipped)
			.map((r) => ({ day: utcDay(new Date(r.createdAt)), value: r.value as number }))
			.reverse();
	} catch (e) {
		console.error("[ai-tutor] mission feelings not read", e instanceof Error ? e.message : e);
		return [];
	}
}
