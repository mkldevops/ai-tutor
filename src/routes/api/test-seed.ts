import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/test-seed")({
	server: {
		handlers: {
			POST: async ({ request }) => {
				const { testClockEnabled } = await import("#/server/clock");
				const { setNextTestSeed } = await import("#/server/test-seed");
				if (!testClockEnabled()) return new Response("Not found", { status: 404 });
				const body = (await request.json().catch(() => null)) as { seed?: unknown } | null;
				const seed = body?.seed;
				if (typeof seed !== "string" || !/^[\w-]{1,64}$/.test(seed)) {
					return new Response("Invalid seed", { status: 400 });
				}
				setNextTestSeed(seed);
				return Response.json({ seed });
			},
		},
	},
});
