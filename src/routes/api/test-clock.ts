import { createFileRoute } from "@tanstack/react-router";

const MAX_OFFSET_MS = 60 * 24 * 60 * 60_000;

export const Route = createFileRoute("/api/test-clock")({
	server: {
		handlers: {
			POST: async ({ request }) => {
				const { setTestClockOffset, testClockEnabled } = await import("#/server/clock");
				if (!testClockEnabled()) return new Response("Not found", { status: 404 });
				const body = (await request.json().catch(() => null)) as { offsetMs?: unknown } | null;
				const offsetMs = body?.offsetMs;
				if (typeof offsetMs !== "number" || !Number.isInteger(offsetMs) || offsetMs < 0 || offsetMs > MAX_OFFSET_MS) {
					return new Response("Invalid offset", { status: 400 });
				}
				setTestClockOffset(offsetMs);
				return Response.json({ offsetMs });
			},
		},
	},
});
