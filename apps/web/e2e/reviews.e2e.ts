import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

async function noAxeViolations(page: Page) {
  await page.waitForFunction(() => document.getAnimations().length === 0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
}

test.describe("student reviews with JavaScript off", () => {
  test.use({ javaScriptEnabled: false });

  test("course page renders ratings, moderated comments, and launch-gate notice", async ({
    page,
  }) => {
    await page.goto("/courses/syn-301");
    const reviews = page.getByRole("region", { name: "Student reviews" });

    await expect(reviews).toContainText("4.0");
    await expect(reviews).toContainText("4 verified student reviews");
    await expect(reviews).toContainText("Moderated comments");
    await expect(reviews).toContainText("Dr. Alex Rivera");
    await expect(reviews).toContainText("Prof. Samira Patel");
    await expect(reviews).toContainText("Clear step-by-step derivations in lecture");
    await expect(reviews).toContainText("Written comments are moderated before publishing.");
    await expect(reviews).toContainText("Showing synthetic example reviews for this demo.");
  });

  test("course without reviews renders an empty state", async ({ page }) => {
    await page.goto("/courses/syn-399");
    const reviews = page.getByRole("region", { name: "Student reviews" });

    await expect(reviews).toContainText("No student reviews yet for this course.");
    await expect(reviews.getByLabel("Instructor")).toHaveCount(0);
  });
});

test("filters student reviews by instructor and term", async ({ page }) => {
  await page.goto("/courses/syn-301");
  const reviews = page.getByRole("region", { name: "Student reviews" });

  await expect(reviews).toContainText("4 verified student reviews");
  await noAxeViolations(page);

  await reviews.getByLabel("Instructor").selectOption("Dr. Alex Rivera");
  await expect(reviews).toContainText("2 verified student reviews");
  await expect(reviews).toContainText("4.5");
  await expect(reviews).toContainText("Clear step-by-step derivations in lecture");
  await expect(reviews).not.toContainText("The term project is rewarding");

  // Dr. Alex Rivera in Winter 2026 is a ratings-only review (comment: null).
  await reviews.getByLabel("Term").selectOption("Winter 2026");
  await expect(reviews).toContainText("1 verified student review");
  await expect(reviews).toContainText("Ratings only for this selection — no written comments yet.");

  // Switch back to all instructors in Winter 2026 -> 2 reviews, 1 comment.
  await reviews.getByLabel("Instructor").selectOption("");
  await expect(reviews).toContainText("2 verified student reviews");
  await expect(reviews).toContainText("The term project is rewarding");
  await noAxeViolations(page);
});

for (const width of [320, 375]) {
  test(`course reviews stack cleanly at ${width}px with no overflow or axe violations`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 812 });
    await page.goto("/courses/syn-301");
    await expect(page.getByRole("region", { name: "Student reviews" })).toContainText(
      "4 verified student reviews",
    );

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await noAxeViolations(page);
  });
}

test("course reviews do not overflow at 200% text size on 641px viewport", async ({ page }) => {
  await page.setViewportSize({ width: 641, height: 900 });
  await page.goto("/courses/syn-301");
  await page.addStyleTag({ content: "html { font-size: 200%; } body { font-size: 200%; }" });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
