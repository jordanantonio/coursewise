import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

async function assertNoOverflow(page: Page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

async function doubleTextSize(page: Page) {
  await page.evaluate(() => {
    const sizes: [HTMLElement, number][] = [];
    for (const el of document.querySelectorAll("*")) {
      if (!(el instanceof HTMLElement)) continue;
      const size = Number.parseFloat(getComputedStyle(el).fontSize);
      if (size > 0) sizes.push([el, size]);
    }
    for (const [el, size] of sizes) {
      el.style.fontSize = `${size * 2}px`;
    }
  });
}

test.describe("with JavaScript off", () => {
  test.use({ javaScriptEnabled: false });

  test("SYN 101 lists the courses that require it and links to them", async ({ page }) => {
    await page.goto("/courses/syn-101");

    const unlocks = page.getByRole("complementary", { name: "Courses that list this" });
    await expect(unlocks).toBeVisible();
    await expect(unlocks.getByRole("listitem")).toHaveCount(3);
    await expect(unlocks.getByRole("link", { name: /SYN 201/ })).toHaveAttribute(
      "href",
      "/courses/syn-201",
    );
    await expect(unlocks.getByRole("link", { name: /SYN 202/ })).toHaveAttribute(
      "href",
      "/courses/syn-202",
    );
    await expect(unlocks.getByRole("link", { name: /SYN 210/ })).toHaveAttribute(
      "href",
      "/courses/syn-210",
    );
    await expect(unlocks).not.toContainText("SYN 340");

    await unlocks.getByRole("link", { name: /SYN 201/ }).click();
    await expect(page).toHaveURL(/\/courses\/syn-201$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "SYN 201 Intermediate Synthesis",
    );
  });

  test("exclusions are not shown as unlocks (SYN 210 does not list SYN 340)", async ({ page }) => {
    await page.goto("/courses/syn-210");
    await expect(page.getByRole("complementary", { name: "Courses that list this" })).toHaveCount(
      0,
    );
  });

  test("a course that unlocks nothing does not render an empty unlocks card", async ({ page }) => {
    await page.goto("/courses/syn-399");
    await expect(page.getByRole("complementary", { name: "Courses that list this" })).toHaveCount(
      0,
    );
  });
});

test.describe("accessibility, reflow, and print layout", () => {
  for (const width of [320, 375]) {
    test(`SYN 101 unlocks card has no overflow or axe violations at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/courses/syn-101");

      await expect(
        page.getByRole("complementary", { name: "Courses that list this" }),
      ).toBeVisible();
      await assertNoOverflow(page);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    });
  }

  test("SYN 101 unlocks card does not overflow at 200% text size on 641px", async ({ page }) => {
    await page.setViewportSize({ width: 641, height: 800 });
    await page.goto("/courses/syn-101");

    await expect(page.getByRole("complementary", { name: "Courses that list this" })).toBeVisible();
    await doubleTextSize(page);
    await assertNoOverflow(page);
  });

  test("print media hides top navigation and demo banner while keeping main content visible", async ({
    page,
  }) => {
    await page.goto("/courses/syn-101");

    const nav = page.locator("header.nav");
    const demo = page.locator("section.demo");
    const main = page.getByRole("main");

    await expect(nav).toBeVisible();
    await expect(demo).toBeVisible();
    await expect(main).toBeVisible();

    await page.emulateMedia({ media: "print" });

    await expect(nav).toBeHidden();
    await expect(demo).toBeHidden();
    await expect(main).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("complementary", { name: "Courses that list this" })).toBeVisible();
  });
});
