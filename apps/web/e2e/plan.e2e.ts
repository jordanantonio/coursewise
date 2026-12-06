import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// Synthetic fixtures (COURSEWISE_DATA=synthetic): SYN 201 needs SYN 101; SYN 101 has none.
const row = (page: Page, code: string) =>
  page.getByRole("listitem").filter({ has: page.locator("[data-code]", { hasText: code }) });
const panel = (page: Page) => page.getByRole("complementary", { name: "Selected course" });

async function noAxeViolations(page: Page) {
  await page.waitForFunction(() => document.getAnimations().length === 0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
}

test("adding a prerequisite on Courses updates the result and persists", async ({ page }) => {
  await page.goto("/?q=syn 201");
  await expect(row(page, "SYN 201")).toContainText("Not met");
  await expect(panel(page)).toContainText("Not met. SYN 101 isn't in your plan.");

  await page.goto("/?q=syn 101");
  await expect(row(page, "SYN 101")).toContainText("None needed");
  const add = page.getByRole("button", { name: "Add SYN 101 to my plan" });
  await expect(add).toHaveAttribute("aria-pressed", "false");
  await add.click();
  const inPlan = row(page, "SYN 101").getByRole("button", { name: "In plan: SYN 101" });
  await expect(inPlan).toHaveAttribute("aria-pressed", "true");
  await expect(inPlan).toHaveText("In plan");
  await expect(panel(page).getByRole("button", { name: "In my plan: SYN 101" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // A new page load reads the plan back from this browser.
  await page.goto("/?q=syn 201");
  await expect(row(page, "SYN 201")).toContainText("All met");
  await expect(panel(page).getByRole("heading", { level: 3 })).toHaveText(
    "Prerequisites, checked against your plan",
  );
  await expect(panel(page)).toContainText("Met. SYN 101 is in your plan for Fall 2026.");
  await panel(page).getByRole("button", { name: "Add to my plan: SYN 201" }).click();
  await expect(
    row(page, "SYN 201").getByRole("button", { name: "In plan: SYN 201" }),
  ).toBeVisible();
  await noAxeViolations(page);

  // Removing with the panel's toggle; still gone after a reload.
  await page.goto("/?q=syn 101");
  await panel(page).getByRole("button", { name: "In my plan: SYN 101" }).click();
  await page.reload();
  await expect(
    row(page, "SYN 101").getByRole("button", { name: "Add SYN 101 to my plan" }),
  ).toBeVisible();
  await page.goto("/?q=syn 201");
  await expect(row(page, "SYN 201")).toContainText("Not met");
});

test("the nav's Schedule link counts the courses in the plan", async ({ page }) => {
  const nav = page.getByRole("navigation", { name: "Main" });
  await page.goto("/?q=syn 101");
  await expect(nav.getByRole("link", { name: "Schedule", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add SYN 101 to my plan" }).click();
  await expect(nav.getByRole("link", { name: "Schedule, 1 course" })).toContainText("1");
  await page.goto("/courses/syn-201");
  await page.getByRole("button", { name: "Add to my plan: SYN 201" }).click();
  await expect(nav.getByRole("link", { name: "Schedule, 2 courses" })).toBeVisible();
  await noAxeViolations(page);
});

test("the course page checks against the plan and toggles the course", async ({ page }) => {
  await page.goto("/courses/syn-201");
  const prereqs = page.getByRole("region", { name: "Prerequisites, checked against your plan" });
  await expect(prereqs).toContainText("Not met. SYN 101 isn't in your plan.");
  await noAxeViolations(page);

  await page.goto("/courses/syn-101");
  const add = page.getByRole("button", { name: "Add to my plan: SYN 101" });
  await expect(add).toHaveAttribute("aria-pressed", "false");
  await add.click();
  await expect(page.getByText("In your plan for Fall 2026")).toBeVisible();
  await expect(page.getByRole("button", { name: "In my plan: SYN 101" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await noAxeViolations(page);

  await page.goto("/courses/syn-201");
  await expect(prereqs).toContainText("Met. SYN 101 is in your plan for Fall 2026.");
  await page.getByRole("button", { name: "Add to my plan: SYN 201" }).click();
  // SYN 201 is offered only in Fall, so it goes after SYN 101.
  await expect(page.getByText("In your plan for Fall 2027")).toBeVisible();
  await expect(prereqs).toContainText("Met. SYN 101 is in your plan for Fall 2026.");

  await page.goto("/plan");
  await page.getByRole("button", { name: "Mark as done: Fall 2026" }).click();
  await page.goto("/courses/syn-101");
  await expect(page.getByText("Taken in Fall 2026")).toBeVisible();
});

test("the planner loads this calendar year's data file", async ({ request }) => {
  const res = await request.get("/data/ualberta/2026-27.json");
  expect(res.ok()).toBe(true);
  expect((await res.json()).map((c: { code: string }) => c.code)).toContain("SYN 301");
});
