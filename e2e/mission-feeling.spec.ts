import { expect, type Page, test } from "@playwright/test";
import { programmeSteps } from "../src/curriculum/programme";
import { addLearner, completeLesson, signUp, startMission } from "./lesson-helpers";

test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.127" } });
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

test("the landing records how the mission felt once, and the parent sees it", async ({ page }) => {
	await signUp(page, `parent-feeling-${Date.now()}@example.test`);
	await addLearner(page, "Rae", "3");
	await page.getByRole("link", { name: "Open Rae" }).click();
	const missions = page.url();

	await page.getByRole("link", { name: "Settings", exact: true }).click();
	await page.getByTestId("mission-time-settings").getByLabel("Minutes a day").selectOption("5");
	await expect(page.getByTestId("mission-time-settings")).toContainText("Saved");
	await page.goto(missions, { waitUntil: "networkidle" });

	await startMission(page, FIRST);
	await page
		.getByTestId("confidence")
		.getByRole("button", { name: /^3 of 5/ })
		.click();
	await completeLesson(page);

	await moveServerClock(page, 11 * MIN);
	await page.goto(missions, { waitUntil: "networkidle" });
	await expect(page.getByTestId("mission")).toHaveAttribute("data-reason", "time_up");

	const check = page.getByRole("group", { name: "How was today?" });
	await expect(check).toBeVisible();
	for (const label of ["Too easy", "Just right", "Too hard", "Boring"]) {
		await expect(check.getByRole("button", { name: label })).toHaveAttribute("aria-pressed", "false");
	}
	await check.getByRole("button", { name: "Just right" }).focus();
	await page.keyboard.press("Enter");
	await expect(check.getByRole("button", { name: "Just right" })).toHaveAttribute("aria-pressed", "true");
	await expect(check.getByTestId("feeling-thanks")).toBeVisible();
	await expect(check.getByRole("button", { name: "Too hard" })).toHaveAttribute("aria-disabled", "true");
	await expect(check.getByRole("button", { name: "Just right" })).toBeFocused();

	await page.reload({ waitUntil: "networkidle" });
	const after = page.getByRole("group", { name: "How was today?" });
	await expect(after.getByRole("button", { name: "Just right" })).toHaveAttribute("aria-pressed", "true");
	await expect(after.getByRole("button", { name: "Skip for today" })).toHaveCount(0);

	await page.getByRole("link", { name: "Progress", exact: true }).click();
	const feelings = page.getByTestId("report-feelings");
	await expect(feelings).toContainText("How Rae said the day felt:");
	await expect(feelings.getByTestId("report-feeling")).toHaveCount(1);
	await expect(feelings.getByTestId("report-feeling")).toContainText("Just right");
});
