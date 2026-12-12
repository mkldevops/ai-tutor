import { expect, type Page, test } from "@playwright/test";
import { programmeSteps } from "../src/curriculum/programme";
import { addLearner, completeLesson, signUp, startMission } from "./lesson-helpers";

test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.123" } });
test.skip(
	Boolean(process.env.E2E_BASE_URL) || process.env.E2E_DATA_BACKEND === "appwrite",
	"needs the local memory backend and its test clock",
);

const [FIRST] = programmeSteps(3).map((s) => s.objectiveCode) as [string];
const MIN = 60_000;

async function moveServerClock(page: Page, offsetMs: number) {
	const res = await page.request.post("/api/test-clock", { data: { offsetMs } });
	expect(res.ok()).toBe(true);
}

test.afterEach(async ({ page }) => {
	await moveServerClock(page, 0);
});

test("the landing shows today's score, streak and confidence tiles with a status per step", async ({ page }) => {
	await signUp(page, `parent-landing-tiles-${Date.now()}@example.test`);
	await addLearner(page, "Ivy", "3");
	await page.getByRole("link", { name: "Open Ivy" }).click();
	const missions = page.url();

	await page.getByRole("link", { name: "Settings", exact: true }).click();
	await page.getByTestId("mission-time-settings").getByLabel("Minutes a day").selectOption("5");
	await expect(page.getByTestId("mission-time-settings")).toContainText("Saved");
	await page.goto(missions, { waitUntil: "networkidle" });

	await startMission(page, FIRST);
	const checkIn = page.getByTestId("confidence");
	await checkIn.getByRole("button", { name: /^2 of 5/ }).click();
	await expect(checkIn).toHaveCount(0);
	await completeLesson(page, { wrongInGuided: 1 });
	await page
		.getByTestId("confidence")
		.getByRole("button", { name: /^4 of 5/ })
		.click();
	await expect(page.getByTestId("confidence-thanks")).toBeVisible();

	await moveServerClock(page, 11 * MIN);
	await page.goto(missions, { waitUntil: "networkidle" });
	await expect(page.getByTestId("mission")).toHaveAttribute("data-reason", "time_up");

	await expect(page.getByTestId("went-well")).toHaveText(/ is now (Secure|Lasting)\.$/);
	const tiles = page.getByTestId("landing-tiles");
	const score = (await tiles.getByTestId("tile-score-value").textContent()) ?? "";
	const [right, answered] = score.split("/").map(Number) as [number, number];
	expect(answered).toBeGreaterThan(right);
	expect(right).toBeGreaterThan(0);
	await expect(tiles.getByTestId("tile-score")).toContainText(`${right} of ${answered}`);
	await expect(tiles.getByTestId("landing-streak-value")).toHaveText(/^[1-9]\d*$/);
	await expect(tiles.getByTestId("tile-confidence-value")).toHaveText("2 → 4");
	await expect(tiles.getByTestId("tile-confidence")).toContainText("2 of 5 before, 4 of 5 after");

	const step = page.getByTestId("landing-step");
	await expect(step).toHaveCount(1);
	await expect(step.locator(".chip")).toHaveText(/^(Secure|Lasting|Developing|Emerging)$/);
	await expect(step.locator(".chip")).not.toHaveText(/Finished/);

	await page.setViewportSize({ width: 360, height: 800 });
	await expect(tiles).toBeVisible();
	const layout = await page.evaluate(() => {
		const grid = document.querySelector('[data-testid="landing-tiles"]') as HTMLElement;
		return {
			columns: getComputedStyle(grid).gridTemplateColumns.split(" ").length,
			overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
		};
	});
	expect(layout).toEqual({ columns: 2, overflow: 0 });
});
