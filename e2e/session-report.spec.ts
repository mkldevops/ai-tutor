import { expect, test } from "@playwright/test";
import { addLearner, completeLesson, placeOnStep, signUp, startMission } from "./lesson-helpers";

test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.67" } });

const STEP = "MA-Y3-AS-MENTAL";

test("after a lesson the session report shows the step and its scores", async ({ page }) => {
	await signUp(page, `session-report-${Date.now()}@example.test`);
	await addLearner(page, "Ada", "3");
	await page.getByRole("link", { name: "Open Ada" }).click();
	const missions = page.url();

	await page.getByRole("link", { name: "Progress", exact: true }).click();
	await page.getByTestId("session-report-link").getByRole("link", { name: "Session report" }).click();
	await expect(page.getByTestId("session-report-empty")).toContainText("Ada has no mission answers yet.");
	await expect(page.locator("main")).not.toContainText(/0 of 0|0 \/ 0/);

	await page.goto(missions, { waitUntil: "networkidle" });
	await placeOnStep(page, STEP);
	await startMission(page, STEP);
	await completeLesson(page, { wrongInGuided: 1 });
	await page.getByTestId("result").getByRole("link", { name: "Back to course" }).click();

	await page.getByRole("link", { name: "Progress", exact: true }).click();
	await page.getByTestId("session-report-link").getByRole("link", { name: "Session report" }).click();
	const step = page.getByTestId(`session-step-${STEP}-lesson`);
	await expect(step).toBeVisible();
	await expect(step.getByTestId("phase-guided")).toContainText(/With help \d+ of \d+ right/);
	await expect(step.getByTestId("phase-independent")).toContainText(/On their own (\d+) of \1 right/);
	await expect(page.getByTestId("session-since")).toContainText("First recorded session");
	await expect(page.locator("main")).not.toContainText(/0 of 0|0 \/ 0|undefined|NaN/);
});
