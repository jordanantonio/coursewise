import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.describe("with JavaScript off", () => {
  // Course pages must be fully readable with JavaScript off.
  test.use({ javaScriptEnabled: false });

  test("course page shows the course, its requirements and the official wording", async ({
    page,
  }) => {
    await page.goto("/courses/syn-301");

    await expect(page).toHaveTitle("SYN 301 Applied Synthesis: coursewise");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("SYN 301 Applied Synthesis");
    await expect(
      page.getByText("3 credits · Offered Fall and Winter · 2026–27 calendar"),
    ).toBeVisible();

    const prereqs = page.getByRole("region", { name: "Prerequisites" });
    await expect(prereqs.getByRole("listitem")).toHaveText([
      "SYN 201 with a C- or better",
      "EXM 130 or EXM 135",
    ]);
    await expect(prereqs.getByText("Official wording")).toBeVisible();
    await expect(
      prereqs.getByText("SYN 201 with a minimum grade of C-, and one of EXM 130 or EXM 135."),
    ).toBeVisible();
    await expect(
      prereqs.getByRole("link", { name: "See it in the 2026–27 calendar" }),
    ).toHaveAttribute("href", "https://calendar.example.edu/2026-27/syn-301");

    const more = page.getByRole("complementary", { name: "More about this course" });
    await expect(more.getByRole("link", { name: /Full description/ })).toHaveAttribute(
      "href",
      "https://catalogue.example.edu/courses/syn-301",
    );
  });

  test("a course without prerequisites says none are needed", async ({ page }) => {
    await page.goto("/courses/syn-101");
    const prereqs = page.getByRole("region", { name: "Prerequisites" });
    await expect(prereqs.getByText("None needed")).toBeVisible();
    await expect(prereqs.getByText("Official wording")).toHaveCount(0);
  });

  test("wording we couldn't parse shows one check-yourself line and the wording", async ({
    page,
  }) => {
    await page.goto("/courses/syn-399");
    const prereqs = page.getByRole("region", { name: "Prerequisites" });
    await expect(prereqs.getByRole("listitem")).toHaveCount(1);
    await expect(prereqs.getByText("Check yourself.")).toBeVisible();
    await expect(prereqs.getByText(/Normally taken in the final year/)).toBeVisible();
  });
});

// axe runs inside the page, so these keep JavaScript on.
for (const slug of ["syn-101", "syn-301", "syn-350", "syn-399"]) {
  test(`${slug} has no axe violations`, async ({ page }) => {
    await page.goto(`/courses/${slug}`);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
}
