import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/test-learning-events")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				const { testClockEnabled } = await import("#/server/clock");
				if (!testClockEnabled()) return new Response("Not found", { status: 404 });
				const { currentUser, requireActor } = await import("#/server/session");
				if (!(await currentUser())) return new Response("Unauthorized", { status: 401 });
				const sessionId = new URL(request.url).searchParams.get("sessionId") ?? "";
				if (!/^[A-Za-z0-9_-]{1,36}$/.test(sessionId)) return new Response("Invalid session", { status: 400 });
				const { getServerContext } = await import("#/server/context");
				const { actor } = await requireActor();
				const events = await getServerContext().store.learning_events.list({ familyId: actor.familyId, sessionId });
				return Response.json(
					events.map((e) => ({ name: e.name, phase: e.phase, templateKey: e.templateKey, value: e.value })),
				);
			},
		},
	},
});
