import type { Item } from "#/domain/types";
import { UNKNOWN_TEMPLATE } from "#/learning-engine/insights";
import type { AttemptRecord } from "../store/types";

export type ItemAttemptFields = Pick<AttemptRecord, "itemType" | "prompt" | "expected" | "templateKey">;

export function itemAttemptFields(item: Item): ItemAttemptFields {
	return {
		itemType: item.type,
		prompt: item.prompt,
		expected: item.answer,
		...(item.templateKey ? { templateKey: item.templateKey } : {}),
	};
}

export const MAX_RESPONSE_MS = 600_000;

export function clampResponseMs(value: number | undefined): number | undefined {
	if (value === undefined || !Number.isFinite(value)) return undefined;
	return Math.min(MAX_RESPONSE_MS, Math.max(0, Math.round(value)));
}

export function responseTimeFields(value: number | undefined): Pick<AttemptRecord, "responseMs"> {
	const responseMs = clampResponseMs(value);
	return responseMs === undefined ? {} : { responseMs };
}

export const UNKNOWN_TEMPLATE_KEY = UNKNOWN_TEMPLATE;

export const templateKeyOrUnknown = (attempt: Pick<AttemptRecord, "templateKey">): string =>
	attempt.templateKey || UNKNOWN_TEMPLATE_KEY;
