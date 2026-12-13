import { expect, type Page } from "@playwright/test";
import { programmeSteps } from "../src/curriculum/programme";
import { solveEnglish } from "./english-solver";
import { normalise, solve } from "./solver";

export async function signUp(page: Page, email: string) {
	await page.goto("/signup", { waitUntil: "networkidle" });
	await page.getByLabel("Your name").fill("Parent");
	await page.getByLabel(/Family name/).fill("Test family");
	await page.getByLabel("Email").fill(email);
	await page.getByLabel(/Password/).fill("correct-horse-battery");
	await page.getByRole("button", { name: "Create account" }).click();
	await expect(page.getByRole("heading", { name: "Your learners" })).toBeVisible();
}

export async function addLearner(page: Page, name: string, year: "3" | "5") {
	await page.getByRole("button", { name: "Add a learner" }).click();
	await page.getByLabel("Display name").fill(name);
	await page.getByLabel("Year group").selectOption(year);
	await page.getByRole("button", { name: "Add learner" }).click();
	await expect(page.getByRole("link", { name: `Open ${name}` })).toBeVisible();
}

/** Solves a digit slide with the arrow keys on the focused grid; a wrong answer slides the other way. */
export async function slideDigits(page: Page, prompt: string, wrong = false) {
	const m = prompt.match(/ ([×÷]) ([\d,]+) = \?$/);
	expect(m, `slide prompt ${prompt}`).not.toBeNull();
	const places = (m?.[2] ?? "").replace(/,/g, "").length - 1;
	const left = (m?.[1] === "×") !== wrong;
	const grid = page.getByTestId("digit-slide-grid");
	await expect(grid).toBeFocused();
	for (let i = 0; i < (wrong ? 1 : places); i++) await page.keyboard.press(left ? "ArrowLeft" : "ArrowRight");
	if (!wrong) await expect(page.getByTestId("slide-value")).toHaveText(solveFormatted(prompt));
	await page.keyboard.press("Enter");
}

const solveFormatted = (prompt: string) => {
	const [whole, frac] = solve(prompt).split(".");
	const grouped = (whole ?? "").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
	return frac ? `${grouped}.${frac}` : grouped;
};

export async function answerCurrent(page: Page, wrong = false) {
	const prompt = ((await page.getByTestId("prompt").getAttribute("data-prompt")) ?? "").trim();
	if ((await page.getByTestId("digit-slide").count()) > 0) return slideDigits(page, prompt, wrong);
	const choices = page.getByTestId("question").getByTestId("choice");
	const texts = (await choices.allInnerTexts()).map((t) => t.trim());
	const english = solveEnglish(prompt, texts);
	const right = english ?? solve(prompt);
	const answer = wrong ? "999999" : right;
	const matches = (t: string) => (english === null ? normalise(t) === right : t === right);
	if (texts.length > 0) {
		const idx = wrong ? texts.findIndex((t) => !matches(t)) : texts.findIndex(matches);
		expect(idx, `choice for ${prompt}`).toBeGreaterThanOrEqual(0);
		await expect(choices.first()).toBeFocused();
		for (let i = 0; i < idx; i++) await page.keyboard.press("ArrowRight");
		await expect(choices.nth(idx)).toBeFocused();
		await page.keyboard.press("Enter");
	} else {
		await page.getByLabel("Your answer").fill(answer);
		await page.getByRole("button", { name: "Check" }).click();
	}
}

/** Nova's intro gates the lesson when narration is available; e2e reads it to keep timing deterministic. */
export async function openLesson(page: Page) {
	const intro = page.getByTestId("start-lesson");
	const explanation = page.getByTestId("explanation");
	await expect(intro.or(explanation)).toBeVisible();
	if (await intro.isVisible()) await page.getByTestId("read-lesson").click();
	await expect(explanation).toBeVisible();
}

export async function readLesson(page: Page) {
	await openLesson(page);
	const ready = page.getByRole("button", { name: "I'm ready to practise" });
	while (!(await ready.isVisible())) await page.getByRole("button", { name: "Next" }).click();
	await ready.click();
	await expect(page.getByTestId("phase")).not.toHaveAttribute("data-phase", "instruction");
}

export async function completeLesson(page: Page, { wrongInGuided = 0 } = {}) {
	let wrongLeft = wrongInGuided;
	for (let step = 0; step < 60; step++) {
		const phase = await page.getByTestId("phase").getAttribute("data-phase");
		if (phase === "complete") return;
		if (phase === "instruction") {
			await readLesson(page);
			await expect(page.getByTestId("explanation")).toHaveCount(0);
			continue;
		}
		const position = (await page.getByTestId("phase").textContent()) ?? "";
		const wrong = phase === "guided" && wrongLeft > 0;
		if (wrong) wrongLeft--;
		await answerCurrent(page, wrong);
		await expect(page.getByTestId("phase")).not.toHaveText(position);
		if (phase !== "guided") {
			const next = await page.getByTestId("phase").getAttribute("data-phase");
			if (next === phase) await expect(page.getByTestId("answer-saved")).toBeVisible();
			continue;
		}
		const feedback = page.getByTestId("feedback");
		await expect(feedback).toHaveAttribute("data-correct", String(!wrong));
		await expect(page.getByTestId("question")).toHaveCount(0);
		if (wrong) {
			await expect(feedback.getByTestId("correct-answer")).toBeVisible();
			await page.waitForTimeout(2500);
			await expect(page.getByTestId("question")).toHaveCount(0);
			await expect(feedback.getByTestId("understood")).toBeFocused();
		}
		await feedback.getByRole("button", { name: "Continue", exact: true }).click();
		await expect(feedback).toHaveCount(0);
	}
	throw new Error("Lesson did not complete");
}

export async function placeOnStep(page: Page, objectiveCode: string) {
	const year = objectiveCode.includes("-Y5-") ? 5 : 3;
	const steps = programmeSteps(year);
	const target = steps.findIndex((s) => s.objectiveCode === objectiveCode);
	expect(target, `${objectiveCode} on the Y${year} programme`).toBeGreaterThanOrEqual(0);
	const back = page.url();
	await page.getByRole("link", { name: "Progress", exact: true }).click();
	for (const step of steps.slice(0, target)) {
		const row = page.getByTestId(`evidence-${step.objectiveCode}`);
		await row.getByText("Already known?").click();
		await row.getByPlaceholder("Reason (required)").fill("Placed for the test");
		await row.getByRole("button", { name: "Set status" }).click();
		await expect(row.getByText("Already known?")).toHaveCount(0);
	}
	await page.goto(back, { waitUntil: "networkidle" });
}

export async function startMission(page: Page, objectiveCode: string) {
	const mission = page.getByTestId("mission");
	await expect(mission).toHaveAttribute("data-objective", objectiveCode);
	await expect(page.getByTestId(`step-${objectiveCode}`)).toHaveAttribute("data-state", "current");
	await mission.getByRole("button", { name: "Launch mission" }).click();
}

export async function expectTimedAttempts(page: Page, sessionId: string, count?: number) {
	const res = await page.request.get(`/api/test-attempts?sessionId=${sessionId}`);
	expect(res.ok()).toBe(true);
	const attempts = (await res.json()) as { responseMs?: number }[];
	if (count !== undefined) expect(attempts).toHaveLength(count);
	expect(attempts.length).toBeGreaterThan(0);
	for (const a of attempts) expect(a.responseMs).toBeGreaterThan(0);
}
