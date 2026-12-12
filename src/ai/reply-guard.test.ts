import { describe, expect, it } from "vitest";
import { parseOperation } from "./arithmetic-check";
import { contradictsOperation, type GuardEvent, guardReply, leaksAnswer, STOP_NOTICES } from "./reply-guard";

async function* chunks(parts: string[]) {
	for (const p of parts) yield p;
}

async function collect(parts: string[], forbiddenAnswers: string[] = [], maxChars = 500, prompt?: string) {
	const events: GuardEvent[] = [];
	const operation = prompt ? parseOperation(prompt) : null;
	for await (const e of guardReply(chunks(parts), { forbiddenAnswers, maxChars, operation })) events.push(e);
	return events;
}

const text = (events: GuardEvent[]) => events.map((e) => e.text).join("");

describe("leaksAnswer", () => {
	it("matches numeric answers with or without thousands separators", () => {
		expect(leaksAnswer("So the answer is 4,500.", ["4500"])).toBe(true);
		expect(leaksAnswer("Try 450 first.", ["4500"])).toBe(false);
	});

	it("matches word answers as whole phrases only", () => {
		expect(leaksAnswer("It is a Triangle!", ["triangle"])).toBe(true);
		expect(leaksAnswer("Think about triangles.", ["triangle"])).toBe(false);
	});

	it("treats curly and straight quotes alike", () => {
		expect(leaksAnswer("Write “Can we go now?” asked Ella.", ['"Can we go now?" asked Ella.'])).toBe(true);
		expect(leaksAnswer("It’s ‘who’.", ["'who'"])).toBe(true);
	});
});

describe("guardReply", () => {
	it("releases a clean reply sentence by sentence", async () => {
		const events = await collect(["Good thinking! Let's", " look at tens. What", " do you notice?"]);
		expect(events.every((e) => e.type === "text")).toBe(true);
		expect(events[0]?.text).toBe("Good thinking!");
		expect(text(events)).toBe("Good thinking! Let's look at tens. What do you notice?");
	});

	it("stops before a sentence with wrong arithmetic", async () => {
		const events = await collect(["Nice. ", "Remember 6 × 7 = 48. ", "Now try."]);
		expect(events.at(-1)).toEqual({ type: "stopped", reason: "arithmetic", text: ` ${STOP_NOTICES.arithmetic}` });
		expect(text(events)).not.toContain("48");
	});

	it("stops before the pending answer is given away", async () => {
		const events = await collect(["Let's count up. ", "It makes 4,500 altogether."], ["4500"]);
		expect(events.at(-1)?.type).toBe("stopped");
		expect(events.at(-1)).toMatchObject({ reason: "answer_leak" });
		expect(text(events)).not.toContain("4,500");
	});

	it("stops a reply that runs too long, even without a sentence break", async () => {
		const events = await collect(["a".repeat(80)], [], 50);
		expect(events).toEqual([{ type: "stopped", reason: "too_long", text: STOP_NOTICES.too_long }]);
	});
});

describe("contradictsOperation", () => {
	const times = parseOperation("72 × 1,000 = ?")!;
	const divide = parseOperation("4,500 ÷ 100 = ?")!;

	it("flags a reply that turns the current multiplication into a division", () => {
		expect(contradictsOperation("The question is dividing by 1000.", times)).toBe(true);
		expect(contradictsOperation("So 72 becomes 0.072.", times)).toBe(true);
		expect(contradictsOperation("72 ÷ 1,000 = 0.072, so move the digits right.", times)).toBe(true);
		expect(contradictsOperation("72 becomes 720.", times)).toBe(true);
		expect(contradictsOperation("Do not worry; this question is dividing by 1000.", times)).toBe(true);
		expect(contradictsOperation("We need to divide 72 by 1000.", times)).toBe(true);
	});

	it("allows the place count in the method for a factor of 10", () => {
		const tens = parseOperation("10 × 10 = ?")!;
		expect(contradictsOperation("Multiplying by 10 moves every digit 1 place to the left.", tens)).toBe(false);
	});

	it("flags a reply that turns the current division into a multiplication", () => {
		expect(contradictsOperation("Multiply 4,500 by 100.", divide)).toBe(true);
		expect(contradictsOperation("4500 becomes 450000.", divide)).toBe(true);
	});

	it("allows teaching the method, the other question and the contrast", () => {
		for (const sentence of [
			"Multiplying by 1,000 moves every digit 3 places to the left.",
			"The question before was dividing by 1,000, but this one multiplies.",
			"It is not dividing by 1000.",
			"Dividing by 10 is the opposite.",
			"What happens to 72 when it gets bigger?",
			"Multiplying by 1,000 will not give 0.072.",
			"It isn't dividing by 1000.",
			"Dividing by 1,000 would make it smaller.",
			"If you divided by 1000, the number would get smaller.",
			"72 becomes 720 after multiplying by 10; then multiply by 100.",
		]) {
			expect(contradictsOperation(sentence, times)).toBe(false);
		}
	});
});

describe("guardReply operation check", () => {
	it("stops the 72 × 1,000 reply that claimed it was a division", async () => {
		const events = await collect(
			["Nice try. ", "The question is dividing by 1000, so 72 becomes 0.072."],
			["72000"],
			500,
			"72 × 1,000 = ?",
		);
		expect(events.at(-1)).toMatchObject({ type: "stopped", reason: "operation" });
		expect(text(events)).not.toContain("0.072");
	});
});
