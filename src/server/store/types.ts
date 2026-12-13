import type { LearningEventName } from "#/domain/learning-events";
import type {
	AttemptMode,
	CompetencyStatus,
	Confidence,
	FamilyRole,
	ItemType,
	ProgrammeSettings,
	SessionKind,
	StudentPreferences,
	YearGroup,
} from "#/domain/types";
import type { LessonState } from "#/learning-engine/lesson";

export type BaseRecord = { id: string; createdAt: string; updatedAt: string };

export type FamilyRecord = BaseRecord & {
	name: string;
	ownerUserId: string;
	parentPinHash?: string | null;
	parentPinSetAt?: string | null;
};
export type FamilyMemberRecord = BaseRecord & { familyId: string; userId: string; role: FamilyRole };
export type StudentRecord = BaseRecord & {
	familyId: string;
	displayName: string;
	yearGroup: YearGroup;
	preferences: StudentPreferences;
	programme?: ProgrammeSettings | null;
};
export type LearningSessionRecord = BaseRecord & {
	familyId: string;
	studentId: string;
	objectiveCode: string;
	kind: SessionKind;
	phase: string;
	state: LessonState;
	completedAt: string | null;
	confidence?: Confidence | null;
	appVersion?: string | null;
};
export type AttemptRecord = BaseRecord & {
	familyId: string;
	studentId: string;
	objectiveCode: string;
	sessionId: string;
	mode: AttemptMode;
	itemType: ItemType;
	prompt: string;
	expected: string;
	response: string;
	correct: boolean;
	hintsUsed: number;
	templateKey?: string | null;
	responseMs?: number | null;
};
export type CompetencyRecord = BaseRecord & {
	familyId: string;
	studentId: string;
	objectiveCode: string;
	status: CompetencyStatus;
	computedStatus: CompetencyStatus;
	reasons: string[];
	securedAt: string | null;
	override: { status: CompetencyStatus; reason: string; byUserId: string; at: string } | null;
};
export type MasteryEventRecord = BaseRecord & {
	familyId: string;
	studentId: string;
	objectiveCode: string;
	fromStatus: CompetencyStatus;
	toStatus: CompetencyStatus;
	actor: "system" | "parent";
	actorUserId: string | null;
	reason: string;
};
export type RevisionScheduleRecord = BaseRecord & {
	familyId: string;
	studentId: string;
	objectiveCode: string;
	dueAt: string;
	status: "pending" | "done" | "superseded";
};
export type AuditLogRecord = BaseRecord & {
	familyId: string | null;
	actorUserId: string | null;
	action: string;
	target: string;
	detail: Record<string, unknown>;
};

export type KnowledgeStatus = "staged" | "approved" | "rejected" | "superseded";

export type KnowledgeSourceRecord = BaseRecord & {
	sourceKey: string;
	publisher: string;
	title: string;
	pageUrl: string;
	licence: string;
	redistribution: "allowed" | "link_only";
	status: "active" | "disabled";
	checkIntervalDays: number;
	lastCheckedAt: string | null;
	lastChangedAt: string | null;
};
export type KnowledgeVersionRecord = BaseRecord & {
	sourceId: string;
	version: number;
	checksum: string;
	title: string;
	upstreamUpdatedAt: string | null;
	fetchedAt: string;
	status: KnowledgeStatus;
	chunkCount: number;
	added: number;
	removed: number;
	flaggedCount: number;
	reviewedByUserId: string | null;
	reviewedAt: string | null;
	reviewNote: string | null;
};
export type LearningResourceRecord = BaseRecord & {
	sourceId: string;
	versionId: string;
	ordinal: number;
	subject: string;
	yearGroups: number[];
	kind: "statutory" | "guidance" | "context";
	heading: string;
	text: string;
	checksum: string;
	objectiveCodes: string[];
	flags: string[];
	status: KnowledgeStatus;
};
export type IngestionJobRecord = BaseRecord & {
	sourceId: string;
	trigger: "manual" | "scheduled";
	status: "running" | "staged" | "unchanged" | "failed";
	actorUserId: string | null;
	versionId: string | null;
	finishedAt: string | null;
	error: string | null;
	stats: Record<string, number>;
};

export type WorksheetItem = {
	question: string;
	childAnswer: string;
	legibility: "clear" | "unsure" | "illegible";
	verdict: "correct" | "incorrect" | "unchecked";
	expected: string | null;
	editedByParent: boolean;
};
export type WorksheetCheckRecord = BaseRecord & {
	familyId: string;
	studentId: string;
	objectiveCode: string;
	imageSha256: string;
	mimeType: string;
	bytes: number;
	model: string;
	imageQuality: "good" | "poor" | "unreadable";
	items: WorksheetItem[];
	handwriting: { note: string; confidence: "low" | "medium" | "high" };
	flags: string[];
	status: "pending_review" | "reviewed";
	reviewedByUserId: string | null;
	reviewedAt: string | null;
	parentNote: string | null;
};

export type SessionMessageRecord = BaseRecord & {
	familyId: string;
	studentId: string;
	sessionId: string;
	role: "child" | "tutor";
	text: string;
	expiresAt: string;
};

export type LearningEventRecord = BaseRecord & {
	familyId: string;
	studentId: string;
	sessionId: string | null;
	objectiveCode: string | null;
	templateKey: string | null;
	phase: string | null;
	name: LearningEventName;
	value: number | null;
};

export type TableMap = {
	families: FamilyRecord;
	family_members: FamilyMemberRecord;
	students: StudentRecord;
	learning_sessions: LearningSessionRecord;
	assessment_attempts: AttemptRecord;
	student_competencies: CompetencyRecord;
	mastery_events: MasteryEventRecord;
	revision_schedules: RevisionScheduleRecord;
	audit_logs: AuditLogRecord;
	knowledge_sources: KnowledgeSourceRecord;
	knowledge_versions: KnowledgeVersionRecord;
	learning_resources: LearningResourceRecord;
	ingestion_jobs: IngestionJobRecord;
	worksheet_checks: WorksheetCheckRecord;
	session_messages: SessionMessageRecord;
	learning_events: LearningEventRecord;
};
export type TableName = keyof TableMap;

export type NewRecord<T extends BaseRecord> = Omit<T, keyof BaseRecord>;
export type Filter<T> = Partial<
	Pick<T, { [K in keyof T]: T[K] extends string | number | boolean | null ? K : never }[keyof T]>
>;

export type ListOptions = { limit?: number; latest?: boolean; createdBefore?: string };

export interface Table<T extends BaseRecord> {
	get(id: string): Promise<T | null>;
	list(filter: Filter<T>, opts?: ListOptions): Promise<T[]>;
	listAll(filter: Filter<T>): Promise<T[]>;
	listLatest(filter: Filter<T>, max: number): Promise<{ rows: T[]; truncated: boolean }>;
	create(data: NewRecord<T>): Promise<T>;
	update(id: string, patch: Partial<NewRecord<T>>): Promise<T>;
	delete(id: string): Promise<void>;
}

export type DataStore = { [K in TableName]: Table<TableMap[K]> };

export const JSON_COLUMNS: { [K in TableName]?: (keyof TableMap[K])[] } = {
	students: ["preferences", "programme"],
	learning_sessions: ["state", "confidence"],
	student_competencies: ["reasons", "override"],
	audit_logs: ["detail"],
	learning_resources: ["yearGroups", "objectiveCodes", "flags"],
	ingestion_jobs: ["stats"],
	worksheet_checks: ["items", "handwriting", "flags"],
};
