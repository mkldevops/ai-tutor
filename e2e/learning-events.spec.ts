import { expect, test } from "@playwright/test";
import { addLearner, answerCurrent, placeOnStep, signUp, startMission } from "./lesson-helpers";

test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.131" } });
test.skip(
	!!process.env.E2E_BASE_URL || process.env.E2E_DATA_BACKEND === "appwrite",
	"Reads rows through the memory-backend test endpoint",
);

type Event = { name: string; phase: string | null; templateKey: string | null; value: number | null };

test("a lesson records the hint it opened and the exit", async ({ page }) => {
	await signUp(page, `events-${Date.now()}@example.test`);
	await addLearner(page, "Eli", "5");
	await page.getByRole("link", { name: "Open Eli" }).click();
	await placeOnStep(page, "MA-Y5-MD-POWERS10");
	await startMission(page, "MA-Y5-MD-POWERS10");
	await expect(page).toHaveURL(/\/learn\//);
	const sessionId = new URL(page.url()).pathname.split("/").pop() ?? "";
	await page
		.getByTestId("confidence")
		.getByRole("button", { name: /^3 of 5/ })
		.click();

	for (let n = 0; n < 12; n++) {
		if ((await page.getByTestId("phase").getAttribute("data-phase")) === "instruction") break;
		const position = await page.getByTestId("phase").textContent();
		await answerCurrent(page);
		await expect(page.getByTestId("phase")).not.toHaveText(position ?? "");
	}
	await page.getByRole("button", { name: "I'm ready to practise" }).click();
	await expect(page.getByTestId("phase")).toHaveAttribute("data-phase", "guided");

	await page.getByRole("button", { name: "Show a hint" }).click();
	await expect(page.getByTestId("hint")).toBeVisible();
	await page.getByTestId("lesson-break").click();
	await expect(page).toHaveURL(/\/students\//);

	const events = async () => {
		const res = await page.request.get(`/api/test-learning-events?sessionId=${sessionId}`);
		expect(res.ok()).toBe(true);
		return (await res.json()) as Event[];
	};
	await expect.poll(async () => (await events()).map((e) => e.name).sort()).toEqual(["hint_opened", "lesson_exit"]);
	for (const e of await events()) {
		expect(e.phase).toBe("guided");
		expect(e.templateKey).toMatch(/^MA-Y5-MD-POWERS10:/);
	}
	expect((await events()).find((e) => e.name === "lesson_exit")?.value).toBe(1);
});
