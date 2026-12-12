import type { EvidenceMode } from "#/domain/types";
import { evidenceAttempts } from "#/learning-engine/sprint";
import type { AttemptRecord, DataStore, Filter } from "../store/types";

export type EvidenceRecord = AttemptRecord & { mode: EvidenceMode };

const PAGE = 500;
const EXTRA_PAGES = 10;

/** Latest `max` attempts that count as evidence; sprint rows never use up the window. */
export async function latestEvidence(
	store: DataStore,
	filter: Filter<AttemptRecord>,
	max: number,
): Promise<{ rows: EvidenceRecord[]; truncated: boolean }> {
	let kept: EvidenceRecord[] = [];
	const seen = new Set<string>();
	let before: string | undefined;
	const pages = Math.ceil((max + 1) / PAGE) + EXTRA_PAGES;
	for (let page = 0; page < pages; page++) {
		const rows = await store.assessment_attempts.list(filter, {
			limit: PAGE,
			latest: true,
			...(before ? { createdBefore: before } : {}),
		});
		const fresh = rows.filter((r) => !seen.has(r.id));
		for (const r of fresh) seen.add(r.id);
		kept = [...evidenceAttempts(fresh), ...kept];
		if (kept.length > max) return { rows: kept.slice(-max), truncated: true };
		if (rows.length < PAGE) return { rows: kept, truncated: false };
		const oldest = rows[0]?.createdAt ?? "";
		before = fresh.length === 0 ? oldest : new Date(Date.parse(oldest) + 1).toISOString();
	}
	return { rows: kept.slice(-max), truncated: true };
}
