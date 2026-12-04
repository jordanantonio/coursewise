import { expect, test } from "@playwright/test";

// The site runs on synthetic fixtures until real data is bundled, so every page must say so.
test.use({ javaScriptEnabled: false });

for (const path of ["/", "/courses/syn-301"]) {
  test(`${path} shows the demo banner`, async ({ page }) => {
    await page.goto(path);
    const banner = page.getByRole("region", { name: "Demo data" });
    await expect(banner).toContainText("made-up courses");
  });
}
