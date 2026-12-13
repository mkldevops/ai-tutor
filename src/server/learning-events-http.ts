import { AuthError } from "./auth/provider";
import { BodyRejected, readJsonBody, STATUS, textResponse } from "./http-json";
import { rateLimit } from "./rate-limit";
import { AppError } from "./services/errors";
import type { Actor } from "./services/family";
import { recordClientLearningEvent } from "./services/learning-events";
import type { DataStore } from "./store/types";

export const MAX_EVENT_BODY_BYTES = 512;
export const LEARNING_EVENTS_PER_HOUR = 300;

export async function handleLearningEvent(
	request: Request,
	ctx: { requireActor: () => Promise<{ actor: Actor }>; store: DataStore },
): Promise<Response> {
	if (request.headers.get("sec-fetch-site") === "cross-site") return textResponse(403, "Cross-site request refused.");
	try {
		const { actor } = await ctx.requireActor();
		const body = await readJsonBody(request, MAX_EVENT_BODY_BYTES);
		await rateLimit(`learning-events:${actor.familyId}`, LEARNING_EVENTS_PER_HOUR, 60 * 60_000);
		await recordClientLearningEvent(ctx.store, actor, body as never);
		return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
	} catch (e) {
		if (e instanceof BodyRejected) return e.response;
		if (e instanceof AppError) return textResponse(STATUS[e.code], e.message);
		if (e instanceof AuthError) return textResponse(401, e.message);
		console.error("[ai-tutor] learning event request failed", e instanceof Error ? e.message : e);
		return textResponse(500, "Learning event not recorded.");
	}
}
