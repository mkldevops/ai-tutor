import { expect, type Page, test } from "@playwright/test";
import { addLearner, answerCurrent, placeOnStep, signUp, startMission } from "./lesson-helpers";

test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.115" } });

type SpokenWindow = Window & { __spoken: string[] };

async function recordSpeech(page: Page) {
	await page.addInitScript(() => {
		const w = window as unknown as SpokenWindow & Record<string, unknown>;
		w.__spoken = [];
		Object.defineProperty(window, "speechSynthesis", {
			configurable: true,
			value: { speak: (u: { text: string }) => w.__spoken.push(u.text), cancel: () => {}, getVoices: () => [] },
		});
		w.SpeechSynthesisUtterance = class {
			text: string;
			lang = "";
			rate = 1;
			voice = null;
			constructor(text: string) {
				this.text = text;
			}
		};
		delete w.SpeechRecognition;
		delete w.webkitSpeechRecognition;
	});
}

const spoken = (page: Page) => page.evaluate(() => (window as unknown as SpokenWindow).__spoken.length);

async function answer(page: Page, wrong = false) {
	const position = (await page.getByTestId("phase").textContent()) ?? "";
	await answerCurrent(page, wrong);
	await expect(page.getByTestId("phase")).not.toHaveText(position);
}

test("Quiet mode keeps Nova silent until asked and counts a focus streak", async ({ page }) => {
	await recordSpeech(page);
	await signUp(page, `quiet-${Date.now()}@example.test`);
	await addLearner(page, "Kai", "3");
	await page.getByRole("link", { name: "Open Kai" }).click();
	await page.getByRole("link", { name: "Settings" }).click();
	await page.getByTestId("voice-settings").getByLabel("Use voice in lessons").check();
	await expect(page.getByTestId("voice-settings").getByLabel("Use voice in lessons")).toBeChecked();
	await page.getByRole("link", { name: "Missions" }).click();
	await placeOnStep(page, "MA-Y3-AS-MENTAL");

	const modes = page.getByTestId("nova-mode");
	await expect(modes.getByRole("button", { name: "Coach me" })).toHaveAttribute("aria-pressed", "true");
	await modes.getByRole("button", { name: "Quiet — just questions" }).click();
	await expect(modes.getByRole("button", { name: "Quiet — just questions" })).toHaveAttribute("aria-pressed", "true");
	await page.reload({ waitUntil: "networkidle" });
	await expect(page.getByTestId("nova-mode")).toHaveAttribute("data-mode", "quiet");
	await expect(modes.getByRole("button", { name: "Coach me" })).toHaveAttribute("aria-pressed", "false");
	await page.getByTestId("mission").screenshot({ path: "test-results/quiet-mode-switch.png" });

	await startMission(page, "MA-Y3-AS-MENTAL");
	await expect(page.getByTestId("phase")).toHaveAttribute("data-phase", "diagnostic");
	await expect(page.getByTestId("question")).toBeVisible();
	await expect(page.getByTestId("voice-controls")).toBeVisible();
	await expect(page.getByTestId("nova-quiet-chip")).toBeVisible();
	await expect(page.getByTestId("objective-title")).toBeVisible();
	await expect(page.locator(".bubble")).toHaveCount(0);
	await page
		.getByTestId("confidence")
		.getByRole("button", { name: /^3 of 5/ })
		.click();

	while ((await page.getByTestId("phase").getAttribute("data-phase")) === "diagnostic") await answer(page);
	await expect(page.getByTestId("phase")).toHaveAttribute("data-phase", "instruction");
	await expect(page.getByTestId("tutor-chat")).toHaveCount(0);
	const ask = page.getByTestId("ask-nova");
	await expect(ask).toHaveAttribute("aria-expanded", "false");
	await ask.click();
	const chat = page.getByTestId("tutor-chat");
	await expect(chat).toBeVisible();
	await chat.getByLabel("Message to Nova").fill("Why do we count on in tens?");
	await chat.getByRole("button", { name: "Send" }).click();
	await expect(chat.getByTestId("chat-nova")).toContainText("tens digit");
	await chat.getByRole("button", { name: "Hide Nova", exact: true }).click();
	await expect(page.getByTestId("tutor-chat")).toHaveCount(0);
	await expect(ask).toHaveAttribute("aria-expanded", "false");

	const ready = page.getByRole("button", { name: "I'm ready to practise" });
	while (!(await ready.isVisible())) await page.getByRole("button", { name: "Next" }).click();
	await ready.click();
	await expect(page.getByTestId("phase")).toHaveAttribute("data-phase", "guided");

	const streak = page.getByTestId("focus-streak");
	await expect(streak).toHaveAttribute("data-streak", "0");
	await expect(streak).toContainText("Focus streak");
	await answer(page);
	await page.getByTestId("feedback").getByRole("button", { name: "Continue", exact: true }).click();
	await answer(page);
	await expect(streak).toHaveAttribute("data-streak", "2");
	await expect(streak).toContainText("2 right in a row without a hint");
	await page.getByTestId("feedback").getByRole("button", { name: "Continue", exact: true }).click();
	await expect(page.getByTestId("question")).toBeVisible();
	await page.screenshot({ path: "test-results/quiet-mode-lesson.png", fullPage: true });
	await answer(page);
	await expect(streak).toHaveAttribute("data-streak", "3");
	await page.getByTestId("feedback").getByRole("button", { name: "Continue", exact: true }).click();

	await answer(page, true);
	const feedback = page.getByTestId("feedback");
	await expect(feedback).toHaveAttribute("data-correct", "false");
	await expect(feedback.getByTestId("correct-answer")).toBeVisible();
	await expect(streak).toHaveAttribute("data-streak", "0");
	await page.screenshot({ path: "test-results/quiet-mode-feedback.png", fullPage: true });

	expect(await spoken(page)).toBe(0);
});
