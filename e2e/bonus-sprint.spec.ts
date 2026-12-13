import { expect, type Page, test } from "@playwright/test";
import { programmeSteps } from "../src/curriculum/programme";
import { addLearner, answerCurrent, completeLesson, expectTimedAttempts, signUp, startMission } from "./lesson-helpers";

test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.122" } });
test.skip(
	Boolean(process.env.E2E_BASE_URL) || process.env.E2E_DATA_BACKEND === "appwrite",
	"needs the local memory backend and its test clock",
);

const [FIRST] = programmeSteps(3).map((s) => s.objectiveCode) as [string];
const SECOND_MS = 1000;
const MIN = 60 * SECOND_MS;

async function moveServerClock(page: Page, offsetMs: number) {
	const res = await page.request.post("/api/test-clock", { data: { offsetMs } });
	expect(res.ok()).toBe(true);
}

async function answerSprintItem(page: Page, wrong = false) {
	const sprint = page.getByTestId("sprint");
	const before = Number((await sprint.getAttribute("data-position")) ?? "0");
	await answerCurrent(page, wrong);
	await expect(sprint).not.toHaveAttribute("data-position", String(before));
}

test.afterEach(async ({ page }) => {
	await moveServerClock(page, 0);
});

test("a 60-second sprint after landing scores right answers and keeps the course untouched", async ({ page }) => {
	await signUp(page, `parent-sprint-${Date.now()}@example.test`);
	await addLearner(page, "Ria", "3");
	await page.getByRole("link", { name: "Open Ria" }).click();
	const missions = page.url();

	await startMission(page, FIRST);
	await completeLesson(page);
	await page.getByTestId("result").getByRole("link", { name: "Back to course" }).click();
	await expect(page.getByTestId(`step-${FIRST}`)).toHaveAttribute("data-state", "done");
	await expect(page.getByTestId("sprint-start")).toHaveCount(0);

	await page.getByRole("link", { name: "Settings", exact: true }).click();
	await page.getByTestId("mission-time-settings").getByLabel("Minutes a day").selectOption("5");
	await expect(page.getByTestId("mission-time-settings")).toContainText("Saved");

	const landedAt = 11 * MIN;
	await moveServerClock(page, landedAt);
	await page.goto(missions, { waitUntil: "networkidle" });
	await expect(page.getByTestId("mission")).toHaveAttribute("data-reason", "time_up");
	const courseCount = await page.getByTestId("course-count").textContent();

	await page.getByRole("button", { name: "Bonus · 60-second sprint" }).click();
	const sprint = page.getByTestId("sprint");
	await expect(sprint).toHaveAttribute("data-status", "running");
	await expect(page.getByTestId("sprint-timer")).toHaveAttribute("aria-label", /^(60|59|58) seconds left$/);
	await expect(sprint.getByRole("button", { name: /hint/i })).toHaveCount(0);
	await expect(page.getByTestId("tutor-chat")).toHaveCount(0);

	await answerSprintItem(page);
	await answerSprintItem(page);
	await answerSprintItem(page, true);
	await expect(page.getByTestId("sprint-score")).toHaveText("2 right");

	await moveServerClock(page, landedAt + 48 * SECOND_MS);
	await answerSprintItem(page);
	await expect(page.getByTestId("sprint-score")).toHaveText("3 right");
	await expect(page.getByTestId("sprint-announcement")).toHaveText("10 seconds left.");

	await expect(sprint).toHaveAttribute("data-status", "finished", { timeout: 15_000 });
	await expect(page.getByTestId("sprint-announcement")).toHaveText("Time is up.");
	const result = page.getByTestId("sprint-result");
	await expect(result.getByTestId("sprint-result-score")).toHaveText("3/4");
	await expect(result).toContainText("A new best sprint.");
	await expect(result.getByTestId("sprint-best")).toHaveText("Best sprint: 3");

	const runUrl = page.url();
	await expectTimedAttempts(page, new URL(runUrl).pathname.split("/").pop() ?? "", 4);
	await page.goto(runUrl, { waitUntil: "networkidle" });
	await expect(page.getByTestId("sprint-result-score")).toHaveText("3/4");

	await page.getByRole("link", { name: "Back to the landing" }).click();
	await expect(page.getByTestId("mission")).toHaveAttribute("data-reason", "time_up");
	await expect(page.getByTestId(`step-${FIRST}`)).toHaveAttribute("data-state", "done");
	await expect(page.getByTestId("course-count")).toHaveText(courseCount ?? "");

	await page.getByRole("button", { name: "Bonus · 60-second sprint" }).click();
	await expect(page.getByTestId("sprint")).toHaveAttribute("data-status", "running");
	await moveServerClock(page, landedAt + 2 * MIN);
	await answerCurrent(page);
	await expect(page.getByTestId("sprint")).toHaveAttribute("data-status", "finished");
	await expect(page.getByTestId("sprint-result-score")).toHaveText("0/0");
	await expect(page.getByTestId("sprint-best")).toHaveText("Best sprint: 3");
});
