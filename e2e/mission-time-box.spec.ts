import { expect, type Page, test } from "@playwright/test";
import { programmeSteps } from "../src/curriculum/programme";
import { addLearner, answerCurrent, completeLesson, signUp, startMission } from "./lesson-helpers";

test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.114" } });
test.skip(
	Boolean(process.env.E2E_BASE_URL) || process.env.E2E_DATA_BACKEND === "appwrite",
	"needs the local memory backend and its test clock",
);

const [FIRST] = programmeSteps(3).map((s) => s.objectiveCode) as [string];
const MIN = 60_000;

async function moveServerClock(page: Page, minutes: number) {
	const res = await page.request.post("/api/test-clock", { data: { offsetMs: minutes * MIN } });
	expect(res.ok()).toBe(true);
}

async function takeOneStep(page: Page) {
	const phase = await page.getByTestId("phase").getAttribute("data-phase");
	if (phase === "instruction") {
		const ready = page.getByRole("button", { name: "I'm ready to practise" });
		while (!(await ready.isVisible())) await page.getByRole("button", { name: "Next" }).click();
		await ready.click();
		return;
	}
	await answerCurrent(page);
	const feedback = page.getByTestId("feedback");
	if (await feedback.isVisible().catch(() => false)) {
		await feedback.getByRole("button", { name: "Continue", exact: true }).click();
	}
}

async function openFiveMinuteMission(page: Page, name: string) {
	await signUp(page, `parent-${name.toLowerCase()}-${Date.now()}@example.test`);
	await addLearner(page, name, "3");
	await page.getByRole("link", { name: `Open ${name}` }).click();
	const missions = page.url();
	await page.getByRole("link", { name: "Settings", exact: true }).click();
	const settings = page.getByTestId("mission-time-settings");
	await settings.getByLabel("Minutes a day").selectOption("5");
	await expect(settings).toContainText("Saved");
	await page.goto(missions, { waitUntil: "networkidle" });
	await startMission(page, FIRST);
	while ((await page.getByTestId("phase").getAttribute("data-phase")) === "instruction") await takeOneStep(page);
	await expect(page.getByTestId("question")).toBeVisible();
}

async function finishAnswer(page: Page) {
	for (const id of ["feedback-continue", "understood"]) {
		const button = page.getByTestId(id);
		if (await button.isVisible().catch(() => false)) await button.click();
	}
}

async function expectLanded(page: Page) {
	await expect(page).toHaveURL(/\/students\/[^/]+$/, { timeout: 15_000 });
	await expect(page.getByTestId("mission")).toHaveAttribute("data-reason", "time_up");
	await expect(page.getByTestId("landing-meta")).toHaveText("Mission landed · 5 min");
}

test.afterEach(async ({ page }) => {
	await moveServerClock(page, 0);
});

test("a mission past its time box ends after the current item and lands", async ({ page }) => {
	await signUp(page, `parent-time-box-${Date.now()}@example.test`);
	await addLearner(page, "Rae", "3");
	await page.getByRole("link", { name: "Open Rae" }).click();
	const missions = page.url();

	await page.getByRole("link", { name: "Settings", exact: true }).click();
	const settings = page.getByTestId("mission-time-settings");
	await expect(settings).toHaveAttribute("data-minutes", "15");
	await settings.getByLabel("Minutes a day").selectOption("5");
	await expect(settings).toContainText("Saved");

	await page.goto(missions, { waitUntil: "networkidle" });
	await expect(page.getByTestId("time-box-note")).toContainText("Stops by itself at 5 min.");
	await startMission(page, FIRST);
	await expect(page.getByTestId("phase")).toBeVisible();

	await moveServerClock(page, 11);
	await takeOneStep(page);
	await expect(page.getByTestId("landing-meta")).toHaveText("Mission landed · 5 min", { timeout: 15_000 });
	await expect(page).toHaveURL(/\/students\/[^/]+$/);

	const landing = page.getByTestId("mission");
	await expect(landing).toHaveAttribute("data-reason", "time_up");
	await expect(page.getByTestId("landing-copy")).toContainText("You can always do more after");
	await expect(page.getByTestId("landing-today")).toContainText("Carries on next time");
	await expect(landing.getByRole("button", { name: "Launch mission" })).toHaveCount(0);
	await expect(landing.getByRole("link", { name: "Resume mission" })).toHaveCount(0);
	await expect(page.getByTestId(`step-${FIRST}`)).toHaveAttribute("data-state", "current");
});

test("the question on screen when the time runs out can still be answered, then the mission lands", async ({
	page,
}) => {
	await openFiveMinuteMission(page, "Ivo");
	await moveServerClock(page, 10.5);
	await page.reload({ waitUntil: "networkidle" });
	await expect(page.getByTestId("time-up-note")).toHaveText(
		"Today's mission time is up. Finish this question, then the mission lands.",
	);
	await expect(page.getByTestId("question")).toBeVisible();
	await answerCurrent(page);
	await expect(page.getByTestId("feedback").or(page.getByTestId("answer-saved")).first()).toBeVisible();
	await expect(page.getByRole("alert")).toHaveCount(0);
	await finishAnswer(page);
	await expectLanded(page);
});

test("an answer sent after the grace lands the mission without an error", async ({ page }) => {
	await openFiveMinuteMission(page, "Una");
	await moveServerClock(page, 13);
	await answerCurrent(page);
	await expectLanded(page);
	await expect(page.getByText("Today's mission time is up. Extra practice is still open.")).toHaveCount(0);
	await expect(page.getByRole("alert")).toHaveCount(0);
});

test("overdue reviews come first on the home page with the days they have waited", async ({ page }) => {
	await signUp(page, `parent-overdue-${Date.now()}@example.test`);
	await addLearner(page, "Ola", "3");
	await page.getByRole("link", { name: "Open Ola" }).click();
	const missions = page.url();

	await startMission(page, FIRST);
	await completeLesson(page);
	await page.getByTestId("result").getByRole("link", { name: "Back to course" }).click();
	await expect(page.getByTestId(`step-${FIRST}`)).toHaveAttribute("data-state", "done");

	await moveServerClock(page, 20 * 24 * 60);
	await page.goto(missions, { waitUntil: "networkidle" });
	const moves = page.getByTestId("mission-move");
	await expect(moves.first()).toHaveAttribute("data-kind", "review");
	await expect(moves.first()).toHaveAttribute("data-objective", FIRST);
	await expect(moves.first().getByTestId("waiting-chip")).toHaveText(/^Waiting \d+ days?$/);
	await expect(moves.last()).toHaveAttribute("data-kind", "lesson");
	await expect(page.getByTestId("mission-plan")).toContainText("Recalls first, then the new step.");
	await expect(page.getByTestId("focus-week")).toBeVisible();
});
