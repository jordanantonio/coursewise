import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

async function noAxeViolations(page: Page) {
  await page.waitForFunction(() => document.getAnimations().length === 0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
}

const liveSubmissionsEnabled = process.env.PUBLIC_REVIEWS_SUBMISSIONS_ENABLED?.trim() === "true";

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
    if (!liveSubmissionsEnabled) {
      // ADR-0007 launch gate: submission controls stay hidden by default.
      await expect(reviews.getByRole("button", { name: "Write a review" })).toHaveCount(0);
      await expect(reviews).not.toContainText("Verify your student email");
    }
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

test.describe("live review submission UI when feature flag is enabled", () => {
  test.skip(!liveSubmissionsEnabled, "Runs only when PUBLIC_REVIEWS_SUBMISSIONS_ENABLED=true");

  test("accessible ratings-first submission flow verifies email, submits without PII, and passes axe", async ({
    page,
  }) => {
    let capturedSubmitBody: Record<string, unknown> | null = null;

    await page.route("**/api/reviews/verify/request", async (route) => {
      await route.fulfill({
        status: 202,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, expiresInMinutes: 15 }),
      });
    });

    await page.route("**/api/reviews/submit", async (route) => {
      capturedSubmitBody = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ id: "rev_e2e_01", moderationStatus: "pending" }),
      });
    });

    await page.goto("/courses/syn-301");
    const reviews = page.getByRole("region", { name: "Student reviews" });

    await reviews.getByRole("button", { name: "Write a review" }).click();
    const form = reviews.getByRole("form", { name: "Review SYN 301" });
    await expect(form).toBeVisible();
    await expect(form).toContainText("Privacy notice:");
    await expect(form).toContainText("Non-affiliation:");
    await noAxeViolations(page);

    // Select ratings first (using accessible radio labels)
    await form.getByRole("radio", { name: "Overall 5 out of 5" }).check({ force: true });
    await form.getByRole("radio", { name: "Clarity 4 out of 5" }).check({ force: true });
    await form.getByRole("radio", { name: "Workload 3 out of 5" }).check({ force: true });
    await form.getByRole("radio", { name: "Assessment 5 out of 5" }).check({ force: true });

    await form.getByLabel("Instructor", { exact: true }).fill("Dr. Alex Rivera");
    await form.getByLabel("Term", { exact: true }).selectOption("Fall");
    await form.getByLabel("Year", { exact: true }).fill("2025");
    await form.getByLabel("Written comment (optional)").fill("Helpful lectures and fair labs.");

    await form.getByLabel("Institutional email (@ualberta.ca)").fill("student@ualberta.ca");
    await form.getByRole("button", { name: "Send verification code" }).click();
    await expect(form.getByRole("status")).toContainText("Verification code sent");

    await form.getByLabel("One-time verification code").fill("cwv_e2e_test_token");
    await form
      .getByLabel(
        "I took SYN 301 in the selected term and agree to the student reviews moderation policy.",
      )
      .check();

    await form.getByRole("button", { name: "Submit review" }).click();
    await expect(reviews.getByRole("status")).toContainText("Review received for moderation");

    expect(capturedSubmitBody).toEqual({
      token: "cwv_e2e_test_token",
      courseCode: "SYN 301",
      instructor: "Dr. Alex Rivera",
      term: { season: "Fall", year: 2025 },
      ratings: { overall: 5, clarity: 4, workload: 3, assessment: 5 },
      comment: "Helpful lectures and fair labs.",
    });
    expect(capturedSubmitBody).not.toHaveProperty("email");
    await noAxeViolations(page);
  });

  test("open review submission form fits 320px viewport with no horizontal overflow or axe violations", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 812 });
    await page.goto("/courses/syn-301");
    const reviews = page.getByRole("region", { name: "Student reviews" });
    await reviews.getByRole("button", { name: "Write a review" }).click();
    await expect(reviews.getByRole("heading", { name: "Review SYN 301" })).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await noAxeViolations(page);
  });
});
