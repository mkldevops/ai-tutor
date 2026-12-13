export const UNKNOWN_APP_VERSION = "unknown";
const MAX_LENGTH = 40;
const SHORT_SHA = 12;

type VersionEnv = Partial<Record<"SOURCE_COMMIT" | "APP_VERSION", string | undefined>>;

export function appVersion(env: VersionEnv = process.env): string {
	const raw = [env.SOURCE_COMMIT, env.APP_VERSION].map((v) => v?.trim()).find(Boolean);
	if (!raw) return "dev";
	if (/^[0-9a-f]{13,}$/i.test(raw)) return raw.slice(0, SHORT_SHA).toLowerCase();
	return raw.slice(0, MAX_LENGTH);
}

export const versionOf = (row: { appVersion?: string | null }) => row.appVersion || UNKNOWN_APP_VERSION;
