import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";

// Synthetic fixtures: SYN 201 (Fall only) needs SYN 101; SYN 202 needs SYN 101 and EXM 130;
// SYN 399's wording couldn't be parsed, so it's Check yourself.
const plan = {
  version: 1,
  calendarYear: "2026-27",
  terms: [
    { term: { season: "Fall", year: 2025 }, status: "taken", courses: ["EXM 130"] },
    { term: { season: "Fall", year: 2026 }, status: "planned", courses: ["SYN 101", "SYN 201"] },
    { term: { season: "Winter", year: 2027 }, status: "planned", courses: ["SYN 202", "SYN 399"] },
  ],
};

async function assertPhoneLayout(page: Page, width: number, main: Locator, side: Locator) {
  await expect(main).toBeVisible();
  await expect(side).toBeVisible();

  // WCAG 1.4.10 Reflow: no horizontal page scroll at phone width.
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);

  // Tiles stack in a single column inside a 16px side gutter.
  const [m, s] = [await main.boundingBox(), await side.boundingBox()];
  expect(m).not.toBeNull();
  expect(s).not.toBeNull();
  if (m && s) {
    expect(Math.round(m.x)).toBe(16);
    expect(Math.round(s.x)).toBe(16);
    expect(Math.round(m.width)).toBe(width - 32);
    expect(Math.round(s.width)).toBe(width - 32);
    expect(s.y).toBeGreaterThanOrEqual(m.y + m.height);
  }

  // WCAG 2.5.8 Target Size (Minimum): every visible interactive target is at least 24x24px.
  const smallTargets = await page.evaluate(() => {
    const tooSmall: { tag: string; label: string; width: number; height: number }[] = [];
    for (const el of document.querySelectorAll("a, button, input, select")) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      if (rect.width < 24 || rect.height < 24) {
        tooSmall.push({
          tag: el.tagName,
          label: (el.textContent || el.getAttribute("aria-label") || "").trim(),
          width: Math.round(rect.width * 10) / 10,
          height: Math.round(rect.height * 10) / 10,
        });
      }
    }
    return tooSmall;
  });
  expect(smallTargets).toEqual([]);

  // Wait for hover/press transitions before axe measures contrast.
  await page.waitForFunction(() => document.getAnimations().length === 0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
}

for (const width of [320, 375]) {
  test.describe(`phone layout at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 } });

    test("Courses (/) stacks cleanly with no overflow or axe violations", async ({ page }) => {
      await page.goto("/");
      await assertPhoneLayout(
        page,
        width,
        page.getByRole("region", { name: /courses$/ }),
        page.getByRole("complementary", { name: "Selected course" }),
      );
    });

    test("Courses search (/?q=syn) stacks cleanly with no overflow or axe violations", async ({
      page,
    }) => {
      await page.goto("/?q=syn");
      await assertPhoneLayout(
        page,
        width,
        page.getByRole("region", { name: /courses? match/ }),
        page.getByRole("complementary", { name: "Selected course" }),
      );
    });

    test("Course page (/courses/syn-301) stacks cleanly with no overflow or axe violations", async ({
      page,
    }) => {
      await page.goto("/courses/syn-301");
      await assertPhoneLayout(
        page,
        width,
        page.getByRole("region", { name: /Prerequisites/ }),
        page.getByRole("complementary", { name: "More about this course" }),
      );
    });

    test("My plan (/plan) stacks cleanly with no overflow or axe violations", async ({ page }) => {
      await page.goto("/plan");
      await page.evaluate((p) => localStorage.setItem("coursewise:plan", JSON.stringify(p)), plan);
      await page.reload();
      await assertPhoneLayout(
        page,
        width,
        page.getByRole("region", { name: /^Needs a look/ }),
        page.getByRole("complementary", { name: "By term" }),
      );
    });
  });
}
