import { expect, test } from "@playwright/test";
import { addLearner, answerCurrent, placeOnStep, signUp } from "./lesson-helpers";

test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.92" } });

const ROUND = "MA-Y5-PV-ROUND";

function keptTailAnswer(prompt: string): string | null {
	const value = Number(prompt.match(/[\d,]+/)?.[0]?.replace(/,/g, ""));
	const unit = Number(prompt.match(/nearest ([\d,]+)/)?.[1]?.replace(/,/g, ""));
	if (!value || !unit || value % unit === 0) return null;
	return String(Math.round(value / unit) * unit + (value % unit));
}

test("rounding feedback shows the kept tail as digit tiles", async ({ page }) => {
	await signUp(page, `rounding-${Date.now()}@example.test`);
	await addLearner(page, "Sam", "5");
	await page.getByRole("link", { name: "Open Sam" }).click();
	await placeOnStep(page, ROUND);
	await page
		.getByTestId("extra-practice")
		.getByTestId(`extra-${ROUND}`)
		.getByRole("button", { name: /^Practise / })
		.click();
	await expect(page.getByTestId("phase")).toHaveAttribute("data-phase", "guided");

	for (let n = 0; n < 5; n++) {
		const prompt = (await page.getByTestId("prompt").getAttribute("data-prompt")) ?? "";
		const typed = (await page.getByTestId("question").getByTestId("choice").count()) === 0;
		const kept = typed ? keptTailAnswer(prompt) : null;
		if (!kept) {
			await answerCurrent(page);
			await page.getByTestId("feedback").getByRole("button", { name: "Continue", exact: true }).click();
			continue;
		}
		await page.getByLabel("Your answer").fill(kept);
		await page.getByRole("button", { name: "Check" }).click();
		const feedback = page.getByTestId("feedback");
		await expect(feedback).toHaveAttribute("data-correct", "false");
		await expect(feedback).toContainText("You rounded the right digit.");
		const tiles = feedback.getByTestId("rounding-tiles");
		await expect(tiles).toBeVisible();
		await expect(tiles.getByTestId("rounding-tiles-text")).toContainText("become 0");
		await expect(tiles.locator('[data-row="yours"][data-role="rounded"]')).toHaveCount(1);
		await expect(tiles.locator('[data-row="right"][data-role="tail"]').first()).toHaveText("0");
		if (process.env.E2E_SCREENSHOTS) {
			await page.emulateMedia({ reducedMotion: "reduce" });
			await feedback.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/rounding-feedback-desktop.png` });
			await page.setViewportSize({ width: 390, height: 844 });
			await feedback.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/rounding-feedback-mobile.png` });
		}
		return;
	}
	throw new Error("No typed rounding question in the guided practice");
});
