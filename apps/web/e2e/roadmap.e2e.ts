import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("course page displays interactive prerequisite and unlock roadmap", async ({ page }) => {
  await page.goto("/courses/syn-301");

  const section = page.getByRole("region", { name: "Course roadmap" });
  await expect(section).toBeVisible();

  const diagram = section.getByRole("region", { name: "Prerequisite roadmap for SYN 301" });
  await expect(diagram.locator('[data-course-code="SYN 101"]')).toBeVisible();
  await expect(diagram.locator('[data-course-code="SYN 201"]')).toBeVisible();
  await expect(diagram.locator('[data-course-code="EXM 130"]')).toBeVisible();
  await expect(diagram.locator('[data-course-code="EXM 135"]')).toBeVisible();
  await expect(diagram.locator('[data-course-code="SYN 301"]')).toBeVisible();
  await expect(diagram.locator('[data-course-code="SYN 350"]')).toBeVisible();

  // Inspector defaults to SYN 301 and shows its direct prerequisites and unlocked courses.
  await expect(section.getByRole("heading", { level: 3, name: /SYN 301/ })).toBeVisible();

  // Clicking another node updates the inspector to that course.
  await diagram.locator('[data-course-code="SYN 201"]').click();
  await expect(
    section.getByRole("heading", { level: 3, name: /SYN 201 — Intermediate Synthesis/ }),
  ).toBeVisible();
});

test("roadmap page shows program roadmaps, group filters, and deep links from plan", async ({
  page,
}) => {
  await page.goto("/roadmap");

  await expect(page).toHaveTitle("Roadmap: coursewise");
  await expect(page.getByRole("heading", { level: 1, name: "Roadmap" })).toBeVisible();

  const diagram = page.getByRole("region", {
    name: "Prerequisite roadmap for BSc in Synthesis",
  });
  await expect(diagram).toBeVisible();
  await expect(diagram.locator('[data-course-code="SYN 101"]')).toBeVisible();
  await expect(diagram.locator('[data-course-code="SYN 201"]')).toBeVisible();
  await expect(diagram.locator('[data-course-code="SYN 301"]')).toBeVisible();

  // Filter to required courses only (keeps required courses and their prerequisites).
  await page.getByRole("button", { name: "Required only" }).click();
  await expect(diagram.locator('[data-course-code="SYN 101"]')).toBeVisible();
  await expect(diagram.locator('[data-course-code="SYN 201"]')).toBeVisible();
  await expect(diagram.locator('[data-course-code="SYN 350"]')).toHaveCount(0);

  // Switch program via select.
  await page.getByLabel("Program").selectOption("example/minor-examples");
  await expect(
    page.getByRole("region", { name: "Prerequisite roadmap for Minor in Examples" }),
  ).toBeVisible();

  // Switch to subject mode.
  await page.getByRole("tab", { name: "By subject" }).click();
  await expect(
    page.getByRole("region", { name: /Prerequisite roadmap for .* courses/ }),
  ).toBeVisible();

  // Deep link via query parameters opens the requested program and entry year.
  await page.goto("/roadmap?program=example%2Fminor-examples&year=2026-27");
  await expect(page.getByLabel("Program")).toHaveValue("example/minor-examples");
  await expect(
    page.getByRole("region", { name: "Prerequisite roadmap for Minor in Examples" }),
  ).toBeVisible();
});

test("roadmap page has no axe accessibility violations", async ({ page }) => {
  await page.goto("/roadmap");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("Courses panel View roadmap button opens transitive prerequisite roadmap modal", async ({
  page,
}) => {
  await page.goto("/?q=SYN+301");

  const panel = page.getByRole("complementary", { name: "Selected course" });
  const viewBtn = panel.getByRole("button", { name: "View roadmap" });
  await expect(viewBtn).toBeVisible();
  await viewBtn.click();

  const dialog = page.getByRole("dialog", { name: /SYN 301 — Applied Synthesis/ });
  await expect(dialog).toBeVisible();

  // Shows direct prerequisites (SYN 201, EXM 130, EXM 135) AND their prerequisites (SYN 101).
  await expect(dialog.locator('[data-course-code="SYN 101"]')).toBeVisible();
  await expect(dialog.locator('[data-course-code="SYN 201"]')).toBeVisible();
  await expect(dialog.locator('[data-course-code="EXM 130"]')).toBeVisible();
  await expect(dialog.locator('[data-course-code="EXM 135"]')).toBeVisible();
  await expect(dialog.locator('[data-course-code="SYN 301"]')).toBeVisible();
  await expect(dialog.locator('[data-course-code="SYN 350"]')).toBeVisible();

  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
  await expect(viewBtn).toBeFocused();
});
