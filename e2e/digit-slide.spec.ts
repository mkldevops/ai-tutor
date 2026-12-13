import { expect, test } from "@playwright/test";
import { addLearner, expectTimedAttempts, placeOnStep, signUp } from "./lesson-helpers";

test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.93" } });

const POWERS = "MA-Y5-MD-POWERS10";

test("solves 82.3 × 10 by sliding the digits", async ({ page }) => {
	await signUp(page, `slide-${Date.now()}@example.test`);
	await addLearner(page, "Kai", "5");
	await page.getByRole("link", { name: "Open Kai" }).click();
	await placeOnStep(page, POWERS);
	const seeded = await page.request.post("/api/test-seed", { data: { seed: "e2e-slide-9498" } });
	expect(seeded.ok()).toBe(true);
	await page
		.getByTestId("extra-practice")
		.getByTestId(`extra-${POWERS}`)
		.getByRole("button", { name: /^Practise / })
		.click();
	await expect(page.getByTestId("phase")).toHaveAttribute("data-phase", "guided");
	await expect(page.getByTestId("prompt")).toHaveAttribute("data-prompt", "82.3 × 10 = ?");

	const slide = page.getByTestId("digit-slide");
	const grid = slide.getByRole("group", { name: "Place value grid" });
	const value = slide.getByTestId("slide-value");
	const tiles = grid.locator('td[data-kind="digit"]');
	await expect(page.getByTestId("answer-format")).toHaveText(
		"Slide the digits, then press Check. The decimal point never moves.",
	);
	for (const name of ["Th", "H", "T", "O", "Decimal point", "tenths", "hundredths"]) {
		await expect(slide.getByRole("columnheader", { name, exact: true })).toBeAttached();
	}
	await expect(page.getByLabel("Your answer")).toHaveCount(0);
	await expect(grid).toBeFocused();
	await expect(value).toHaveText("82.3");
	await expect(tiles).toHaveText(["8", "2", "3"]);

	await page.keyboard.press("ArrowRight");
	await expect(value).toHaveText("8.23");
	await page.keyboard.press("ArrowRight");
	await expect(value).toHaveText("8.23");
	await expect(slide.getByRole("button", { name: "Slide right · smaller" })).toBeDisabled();
	await page.keyboard.press("ArrowLeft");
	await expect(value).toHaveText("82.3");
	await slide.getByRole("button", { name: "Slide left · bigger" }).click();
	await expect(value).toHaveText("823");
	await expect(grid.locator('td[data-place="0"]')).toHaveText("3");
	await expect(grid.locator('td[data-kind="placeholder"]')).toHaveCount(0);
	if (process.env.E2E_SCREENSHOTS) {
		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.getByTestId("question").screenshot({ path: `${process.env.E2E_SCREENSHOTS}/digit-slide-desktop.png` });
		await page.setViewportSize({ width: 390, height: 844 });
		await page.getByTestId("question").screenshot({ path: `${process.env.E2E_SCREENSHOTS}/digit-slide-mobile.png` });
		await page.setViewportSize({ width: 1280, height: 720 });
	}
	await slide.getByRole("button", { name: "Check" }).click();

	const feedback = page.getByTestId("feedback");
	await expect(feedback).toHaveAttribute("data-correct", "true");
	if (!process.env.E2E_BASE_URL && process.env.E2E_DATA_BACKEND !== "appwrite") {
		await expectTimedAttempts(page, new URL(page.url()).pathname.split("/").pop() ?? "", 1);
	}
	await feedback.getByRole("button", { name: "Continue", exact: true }).click();
	await expect(feedback).toHaveCount(0);
});

test("names the wrong direction after a digit slide", async ({ page }) => {
	await signUp(page, `slide-wrong-${Date.now()}@example.test`);
	await addLearner(page, "Noor", "5");
	await page.getByRole("link", { name: "Open Noor" }).click();
	await placeOnStep(page, POWERS);
	await page.request.post("/api/test-seed", { data: { seed: "e2e-slide-9498" } });
	await page
		.getByTestId("extra-practice")
		.getByTestId(`extra-${POWERS}`)
		.getByRole("button", { name: /^Practise / })
		.click();
	await expect(page.getByTestId("prompt")).toHaveAttribute("data-prompt", "82.3 × 10 = ?");
	await page.keyboard.press("ArrowRight");
	await page.keyboard.press("Enter");
	const feedback = page.getByTestId("feedback");
	await expect(feedback).toHaveAttribute("data-correct", "false");
	await expect(feedback).toContainText("The number got smaller. × 10 makes it bigger: slide the digits left.");
	await expect(feedback.getByTestId("your-answer")).toContainText("8.23");
	if (process.env.E2E_SCREENSHOTS) {
		await page.emulateMedia({ reducedMotion: "reduce" });
		await feedback.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/digit-slide-feedback.png` });
	}
});
