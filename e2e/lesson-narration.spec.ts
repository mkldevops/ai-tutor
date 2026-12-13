import { expect, test } from "@playwright/test";
import { addLearner, placeOnStep, signUp, startMission } from "./lesson-helpers";

test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.88" } });

type SpeechWindow = Window & { __said: string[] };

test("Nova teaches the lesson aloud step by step, then waits for the child before the check", async ({ page }) => {
	await page.addInitScript(() => {
		const w = window as unknown as SpeechWindow & Record<string, unknown>;
		w.__said = [];
		let pending: ReturnType<typeof setTimeout> | undefined;
		type Utterance = { text: string; onstart?: () => void; onend?: () => void };
		Object.defineProperty(window, "speechSynthesis", {
			configurable: true,
			value: {
				speaking: false,
				speak: (u: Utterance) => {
					if (!u.text) return;
					w.__said.push(u.text);
					u.onstart?.();
					pending = setTimeout(() => u.onend?.(), 150);
				},
				cancel: () => clearTimeout(pending),
				getVoices: () => [],
			},
		});
		w.SpeechSynthesisUtterance = class {
			lang = "";
			rate = 1;
			voice = null;
			constructor(readonly text: string) {}
		};
	});

	await signUp(page, `narration-${Date.now()}@example.test`);
	await addLearner(page, "Noor", "5");
	await page.getByRole("link", { name: "Open Noor" }).click();
	await placeOnStep(page, "MA-Y5-MD-POWERS10");
	await startMission(page, "MA-Y5-MD-POWERS10");

	await expect(page.getByTestId("phase")).toHaveAttribute("data-phase", "instruction");
	await expect(page.getByTestId("question")).toHaveCount(0);
	await expect(page.getByTestId("lesson-intro")).toBeVisible();
	await expect(page.getByTestId("concept-motion")).toHaveCount(0);
	await page.getByTestId("start-lesson").click();

	const said = () => page.evaluate(() => (window as unknown as SpeechWindow).__said);
	await expect.poll(async () => (await said()).join(" | ")).toContain("Today we learn");
	await expect(page.getByTestId("concept-motion")).toBeVisible();
	await expect(page.getByTestId("explanation-step")).toContainText("Step 2 of");

	const steps = Number(((await page.getByTestId("explanation-step").textContent()) ?? "").match(/of (\d+)/)?.[1]);
	await expect(page.getByTestId("explanation-step")).toContainText(`Step ${steps} of ${steps}`);
	await expect(page.getByTestId("ready-invite")).toBeVisible();
	await page.waitForTimeout(1500);
	await expect(page.getByTestId("phase")).toHaveAttribute("data-phase", "instruction");
	const spokenSteps = (await said()).length;
	expect(spokenSteps).toBeGreaterThanOrEqual(steps);

	await page.getByTestId("narration-toggle").click();
	await expect(page.getByTestId("narration-toggle")).toHaveText("Let Nova explain");
	await page.getByRole("button", { name: "Back" }).click();
	await page.waitForTimeout(500);
	expect((await said()).length).toBe(spokenSteps);

	await page.getByRole("button", { name: "I'm ready to practise" }).click();
	await expect(page.getByTestId("phase")).toHaveAttribute("data-phase", "diagnostic");
	await expect(page.getByTestId("question")).toBeVisible();
});
