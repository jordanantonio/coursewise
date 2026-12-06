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

async function assertNoOverflow(page: Page) {
  // WCAG 1.4.10 Reflow: no horizontal page scroll and nothing in the header extends past the viewport.
  const { scrollWidth, innerWidth, headerOverflow } = await page.evaluate(() => {
    const header = document.querySelector("header");
    const overflow = header
      ? Array.from(header.querySelectorAll("*"))
          .map((el) => Math.ceil(el.getBoundingClientRect().right))
          .filter((right) => right > window.innerWidth)
      : [];
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      headerOverflow: overflow,
    };
  });
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
  expect(headerOverflow).toEqual([]);
}

async function doubleTextSize(page: Page) {
  // Tokens use px sizes, so simulate 200% text-only zoom by doubling each element's computed font size.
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

async function seedPlan(page: Page) {
  await page.goto("/plan");
  await page.evaluate((p) => localStorage.setItem("coursewise:plan", JSON.stringify(p)), plan);
  await page.reload();
}

async function assertPhoneLayout(page: Page, width: number, main: Locator, side?: Locator) {
  await expect(main).toBeVisible();
  if (side) await expect(side).toBeVisible();

  await assertNoOverflow(page);

  // Tiles stack in a single column inside a 16px side gutter.
  const m = await main.boundingBox();
  expect(m).not.toBeNull();
  if (m) {
    expect(Math.round(m.x)).toBe(16);
    expect(Math.round(m.width)).toBe(width - 32);
  }
  if (side && m) {
    const s = await side.boundingBox();
    expect(s).not.toBeNull();
    if (s) {
      expect(Math.round(s.x)).toBe(16);
      expect(Math.round(s.width)).toBe(width - 32);
      expect(s.y).toBeGreaterThanOrEqual(m.y + m.height);
    }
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

const longQuery = "intermediatesynthesis".repeat(3);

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

    test("Courses return-to-search restores query, filter, selection and focus", async ({
      page,
    }) => {
      await page.goto("/");
      await page.getByRole("searchbox", { name: "Search courses" }).fill("syn");
      await page.getByRole("button", { name: "Search" }).click();
      await page
        .getByRole("group", { name: "Show only" })
        .getByRole("button", { name: "Fall", exact: true })
        .click();
      await page
        .getByRole("region", { name: /courses? match/ })
        .getByRole("button", { name: /^SYN 301/ })
        .click();

      const side = page.getByRole("complementary", { name: "Selected course" });
      await side.getByRole("link", { name: "SYN 201" }).click();
      await expect(page).toHaveURL(/\/courses\/syn-201$/);
      await page.goBack();

      await expect(page.getByRole("searchbox", { name: "Search courses" })).toHaveValue("syn");
      await expect(
        page
          .getByRole("group", { name: "Show only" })
          .getByRole("button", { name: "Fall", exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await expect(
        page
          .getByRole("region", { name: /courses? match/ })
          .getByRole("button", { name: /^SYN 301/ }),
      ).toHaveAttribute("aria-current", "true");
      await expect(side.getByRole("link", { name: "SYN 201" })).toBeFocused();
      await assertPhoneLayout(
        page,
        width,
        page.getByRole("region", { name: /courses? match/ }),
        side,
      );

      await side.getByRole("link", { name: "Full course page" }).click();
      await expect(page).toHaveURL(/\/courses\/syn-301$/);
      await page.goBack();
      await expect(side.getByRole("link", { name: "Full course page" })).toBeFocused();
      await assertPhoneLayout(
        page,
        width,
        page.getByRole("region", { name: /courses? match/ }),
        side,
      );
    });

    test("Courses no-results wraps a long unbroken query with no overflow", async ({ page }) => {
      await page.goto(`/?q=${longQuery}`);
      await assertPhoneLayout(page, width, page.getByRole("region", { name: /^No courses match/ }));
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
      await seedPlan(page);
      await assertPhoneLayout(
        page,
        width,
        page.getByRole("region", { name: "Semester schedules" }),
        page.getByRole("complementary", { name: "Degree progress and checks" }),
      );
    });
  });
}

async function assertPlanTitlesNotClipped(page: Page) {
  const schedules = page.getByRole("region", { name: "Semester schedules" });
  const titles = schedules.locator("article li > div > a > span");
  await expect(titles).toHaveCount(5);
  const clipped = await titles.evaluateAll((els) =>
    els
      .filter((el) => el.scrollWidth > el.clientWidth)
      .map((el) => ({
        text: el.textContent,
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      })),
  );
  expect(clipped).toEqual([]);
}

async function assertCodeColumnLayout(page: Page, expectSingleLine: boolean) {
  const issues = await page.evaluate((singleLine) => {
    const problems: string[] = [];
    for (const code of document.querySelectorAll("[data-code]")) {
      const sibling = code.nextElementSibling;
      if (!(code instanceof HTMLElement) || !(sibling instanceof HTMLElement)) continue;
      const codeRect = code.getBoundingClientRect();
      const textRect = sibling.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(code);
      const rangeRect = range.getBoundingClientRect();
      const lineCount = range.getClientRects().length;

      if (code.scrollWidth > code.clientWidth + 1 || rangeRect.right > codeRect.right + 1) {
        problems.push(`${code.textContent}: overflows its own box`);
      }
      const overlapsHorizontally =
        rangeRect.right > textRect.left + 1 && rangeRect.left < textRect.right - 1;
      const overlapsVertically =
        rangeRect.bottom > textRect.top + 1 && rangeRect.top < textRect.bottom - 1;
      if (overlapsHorizontally && overlapsVertically) {
        problems.push(`${code.textContent}: overlaps adjacent title`);
      }
      if (singleLine && lineCount > 1) {
        problems.push(`${code.textContent}: wrapped to ${lineCount} lines`);
      }
    }
    return problems;
  }, expectSingleLine);
  expect(issues).toEqual([]);
}

test.describe("doubled text size (200%) and 641px boundary", () => {
  test("My plan course titles wrap without clipping at 200% text size on phone", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await seedPlan(page);
    await doubleTextSize(page);
    await assertNoOverflow(page);
    await assertPlanTitlesNotClipped(page);
  });

  test("Courses code column handles long synthetic codes without wrapping or overlap at 200% text", async ({
    page,
  }) => {
    for (const width of [1280, 641, 375]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/");
      await expect(page.locator("[data-code]").first()).toBeVisible();
      await page.evaluate(() => {
        const codes = document.querySelectorAll("[data-code]");
        if (codes[0]) codes[0].textContent = "SYNTX 301A";
        if (codes[1]) codes[1].textContent = "SYNTH 3010A";
      });
      await doubleTextSize(page);
      await assertNoOverflow(page);
      await assertCodeColumnLayout(page, true);
    }

    // Even an unusually long synthetic code on the narrowest phone never overflows or overlaps.
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto("/");
    await expect(page.locator("[data-code]").first()).toBeVisible();
    await page.evaluate(() => {
      const code = document.querySelector("[data-code]");
      if (code) code.textContent = "SYNTHESIS 301A";
    });
    await doubleTextSize(page);
    await assertNoOverflow(page);
    await assertCodeColumnLayout(page, false);
  });

  test.describe("at 641px with doubled text", () => {
    test.use({ viewport: { width: 641, height: 800 } });

    test("Courses (/) and long no-results query do not overflow", async ({ page }) => {
      await page.goto("/");
      await doubleTextSize(page);
      await assertNoOverflow(page);

      await page.goto(`/?q=${longQuery}`);
      await expect(page.getByRole("region", { name: /^No courses match/ })).toBeVisible();
      await doubleTextSize(page);
      await assertNoOverflow(page);
    });

    test("Course page (/courses/syn-301) does not overflow", async ({ page }) => {
      await page.goto("/courses/syn-301");
      await doubleTextSize(page);
      await assertNoOverflow(page);
    });

    test("My plan (/plan) does not overflow or clip course titles", async ({ page }) => {
      await seedPlan(page);
      await doubleTextSize(page);
      await assertNoOverflow(page);
      await assertPlanTitlesNotClipped(page);
    });

    test("Courses return-to-search restores state and focus without overflow at 200% text", async ({
      page,
    }) => {
      await page.goto("/");
      await page.getByRole("searchbox", { name: "Search courses" }).fill("syn");
      await page.getByRole("button", { name: "Search" }).click();
      await page
        .getByRole("group", { name: "Show only" })
        .getByRole("button", { name: "Fall", exact: true })
        .click();
      await page
        .getByRole("region", { name: /courses? match/ })
        .getByRole("button", { name: /^SYN 301/ })
        .click();
      await doubleTextSize(page);
      await assertNoOverflow(page);

      const side = page.getByRole("complementary", { name: "Selected course" });
      await side.getByRole("link", { name: "SYN 201" }).click();
      await expect(page).toHaveURL(/\/courses\/syn-201$/);
      await page.goBack();
      await doubleTextSize(page);
      await assertNoOverflow(page);

      await expect(page.getByRole("searchbox", { name: "Search courses" })).toHaveValue("syn");
      await expect(
        page
          .getByRole("group", { name: "Show only" })
          .getByRole("button", { name: "Fall", exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await expect(
        page
          .getByRole("region", { name: /courses? match/ })
          .getByRole("button", { name: /^SYN 301/ }),
      ).toHaveAttribute("aria-current", "true");
      await expect(side.getByRole("link", { name: "SYN 201" })).toBeFocused();

      await side.getByRole("link", { name: "Full course page" }).click();
      await expect(page).toHaveURL(/\/courses\/syn-301$/);
      await page.goBack();
      await doubleTextSize(page);
      await assertNoOverflow(page);
      await expect(side.getByRole("link", { name: "Full course page" })).toBeFocused();
    });
  });

  test("Courses return-to-search works at 200% text on phone (375px)", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto("/");
    await page.getByRole("searchbox", { name: "Search courses" }).fill("syn");
    await page.getByRole("button", { name: "Search" }).click();
    await page
      .getByRole("group", { name: "Show only" })
      .getByRole("button", { name: "Fall", exact: true })
      .click();
    await page
      .getByRole("region", { name: /courses? match/ })
      .getByRole("button", { name: /^SYN 301/ })
      .click();
    await doubleTextSize(page);
    await assertNoOverflow(page);

    const side = page.getByRole("complementary", { name: "Selected course" });
    await side.getByRole("link", { name: "SYN 201" }).click();
    await expect(page).toHaveURL(/\/courses\/syn-201$/);
    await page.goBack();
    await doubleTextSize(page);
    await assertNoOverflow(page);

    await expect(page.getByRole("searchbox", { name: "Search courses" })).toHaveValue("syn");
    await expect(
      page
        .getByRole("group", { name: "Show only" })
        .getByRole("button", { name: "Fall", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page
        .getByRole("region", { name: /courses? match/ })
        .getByRole("button", { name: /^SYN 301/ }),
    ).toHaveAttribute("aria-current", "true");
    await expect(side.getByRole("link", { name: "SYN 201" })).toBeFocused();
  });
});
