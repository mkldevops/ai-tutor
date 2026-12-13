import type { Item } from "#/domain/types";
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

export const UNKNOWN_TEMPLATE_KEY = "unknown";

export const templateKeyOrUnknown = (attempt: Pick<AttemptRecord, "templateKey">): string =>
	attempt.templateKey || UNKNOWN_TEMPLATE_KEY;
