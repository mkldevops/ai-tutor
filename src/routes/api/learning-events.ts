import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/learning-events")({
	server: {
		handlers: {
			POST: async ({ request }) => {
				const { handleLearningEvent } = await import("#/server/learning-events-http");
				const { requireActor } = await import("#/server/session");
				const { getServerContext } = await import("#/server/context");
				return handleLearningEvent(request, { requireActor, store: getServerContext().store });
			},
		},
	},
});
