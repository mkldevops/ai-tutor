import { describe, expect, it } from "vitest";
import { continueToPractice, currentItem, LESSON_SIZES, type LessonState, startLesson, submitAnswer } from "./lesson";

const POWERS = "MA-Y5-MD-POWERS10";
const DIV = "MA-Y4-FR-DIV10-100";

function toInstruction(seed: string, objectiveCode = POWERS, prerequisiteCodes = [DIV]): LessonState {
	let state = startLesson({ kind: "lesson", objectiveCode, prerequisiteCodes, seed });
	while (state.phase === "diagnostic") state = submitAnswer(state, currentItem(state)?.answer ?? "").state;
	return state;
}

describe("digit slide in lessons", () => {
	it.each(["a", "b", "c", "d"])("opens guided practice on a digit slide (seed %s)", (seed) => {
		const guided = continueToPractice(toInstruction(seed));
		expect(currentItem(guided)).toMatchObject({ objectiveCode: POWERS, type: "digit_slide" });
		const extra = startLesson({ kind: "extra", objectiveCode: DIV, prerequisiteCodes: [], seed });
		expect(currentItem(extra)?.type).toBe("digit_slide");
	});

	it("reteaches the prerequisite with a digit slide too", () => {
		const state = startLesson({
			kind: "lesson",
			objectiveCode: POWERS,
			prerequisiteCodes: [DIV],
			seed: "reteach",
			reteachPrerequisites: [DIV],
		});
		let s = state;
		while (s.phase === "diagnostic") s = submitAnswer(s, currentItem(s)?.answer ?? "").state;
		expect(currentItem(continueToPractice(s))).toMatchObject({ objectiveCode: DIV, type: "digit_slide" });
	});

	it("is one of the independent question types", () => {
		let s = continueToPractice(toInstruction("independent"));
		for (let i = 0; i < LESSON_SIZES.guided; i++) s = submitAnswer(s, currentItem(s)?.answer ?? "").state;
		expect(s.phase).toBe("independent");
		const types = s.items.map((i) => i.type);
		expect(types).toHaveLength(LESSON_SIZES.independent);
		expect(types).toContain("digit_slide");
		expect(new Set(types).size).toBeGreaterThanOrEqual(4);
	});

	it("logs the slid number as the response so attempts stay numeric", () => {
		const s = continueToPractice(toInstruction("log"));
		const item = currentItem(s);
		const { entry, feedback } = submitAnswer(s, item?.answer ?? "");
		expect(entry).toMatchObject({ itemType: "digit_slide", correct: true, expected: item?.answer });
		expect(feedback?.correct).toBe(true);
	});
});
