import { checkRequestSize } from "./request-size";
import { AppError, type AppErrorCode } from "./services/errors";

export const STATUS: Record<AppErrorCode, number> = {
	unauthenticated: 401,
	forbidden: 403,
	not_found: 404,
	invalid: 400,
	conflict: 409,
	rate_limited: 429,
	paused: 409,
	off_programme: 409,
	time_up: 409,
	parent_locked: 403,
};

export const textResponse = (status: number, message: string) =>
	new Response(message, {
		status,
		headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
	});

export class BodyRejected extends Error {
	constructor(readonly response: Response) {
		super("Request body rejected.");
	}
}

export async function readJsonBody(request: Request, maxBytes: number): Promise<unknown> {
	const rejected = checkRequestSize(request, maxBytes);
	if (rejected) throw new BodyRejected(rejected);
	if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
		throw new AppError("invalid", "Expected JSON.");
	}
	const raw = await request.text();
	if (new TextEncoder().encode(raw).byteLength > maxBytes) {
		throw new BodyRejected(new Response("Payload Too Large", { status: 413 }));
	}
	try {
		return JSON.parse(raw);
	} catch {
		throw new AppError("invalid", "Expected JSON.");
	}
}
