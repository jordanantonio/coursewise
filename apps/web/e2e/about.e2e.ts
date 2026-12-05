import AxeBuilder from "@axe-core/playwright";
import courses from "@coursewise/ualberta/fixtures/courses.json" with { type: "json" };
import { expect, type Page, test } from "@playwright/test";

async function assertNoOverflow(page: Page) {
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

test.describe("with JavaScript off", () => {
  test.use({ javaScriptEnabled: false });

  test("about page renders dataset metadata, privacy, accessibility, takedown policy, and safe copy", async ({
    page,
  }) => {
    await page.goto("/about");

    await expect(page).toHaveTitle("About and privacy: coursewise");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("About and privacy");

    const advisory = page.getByRole("region", { name: "Advisory planning only" });
    await expect(advisory).toContainText("official university calendar");
    await expect(advisory).toContainText("academic advisor");

    const data = page.getByRole("region", { name: "Data sources and calendar years" });
    await expect(data).toContainText(`${courses.length} courses`);
    await expect(data).toContainText("2026–27");
    await expect(data).toContainText("Synthetic demo fixtures");
    await expect(data).toContainText("48 hours");

    const privacy = page.getByRole("region", { name: "Privacy" });
    await expect(privacy).toContainText("localStorage");
    await expect(privacy).toContainText("Cloudflare Web Analytics");
    await expect(privacy).toContainText("Student reviews remain gated");

    const accessibility = page.getByRole("region", { name: "Accessibility" });
    await expect(accessibility).toContainText("Keyboard navigation");
    await expect(accessibility).toContainText("Screen reader");
    await expect(accessibility).toContainText("200% text scaling");
    await expect(accessibility).toContainText("JavaScript turned off");

    // Critical copy rule: never claim eligibility or approval anywhere on the page.
    await expect(page.locator("body")).not.toContainText(/eligible|approved|you can take this/i);
  });

  test("footer link on home page navigates to /about", async ({ page }) => {
    await page.goto("/");
    const footer = page.getByRole("contentinfo");
    await footer.getByRole("link", { name: "About and privacy" }).click();

    await expect(page).toHaveURL(/\/about$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("About and privacy");
  });
});

test("about page has no axe violations on desktop", async ({ page }) => {
  await page.goto("/about");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

for (const width of [320, 375]) {
  test(`about page has no overflow, small targets, or axe violations at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/about");

    await assertNoOverflow(page);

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

    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
}

test("about page has no horizontal overflow at 200% text size on 641px viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 641, height: 800 });
  await page.goto("/about");

  await doubleTextSize(page);
  await assertNoOverflow(page);
});
