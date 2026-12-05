import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const results = (page: Page) => page.getByRole("region", { name: /courses? match|courses$/ });
const rowCodes = (page: Page) => results(page).getByRole("listitem").locator("[data-code]");
const panel = (page: Page) => page.getByRole("complementary", { name: "Selected course" });

async function search(page: Page, query: string) {
  await page.getByRole("searchbox", { name: "Search courses" }).fill(query);
  await page.getByRole("button", { name: "Search" }).click();
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

test("lists every course before a search", async ({ page }) => {
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Find a course");
  await expect(page.getByRole("searchbox", { name: "Search courses" })).toHaveAttribute(
    "placeholder",
    "Course code or title",
  );
  await expect(results(page).getByRole("heading", { level: 2 })).toHaveText("12 courses");
  await expect(rowCodes(page)).toHaveText([
    "EXM 130",
    "EXM 135",
    "SYN 101",
    "SYN 201",
    "SYN 202",
    "SYN 210",
    "SYN 220",
    "SYN 301",
    "SYN 330",
    "SYN 340",
    "SYN 350",
    "SYN 399",
  ]);
});

test("searches by code, title and subject", async ({ page }) => {
  await search(page, "syn 3");
  await expect(results(page).getByRole("heading")).toHaveText("5 courses match “syn 3”");
  await expect(rowCodes(page)).toHaveText(["SYN 301", "SYN 330", "SYN 340", "SYN 350", "SYN 399"]);
  await expect(page).toHaveURL(/\?q=syn\+3$/);

  await search(page, "theory");
  await expect(results(page).getByRole("heading")).toHaveText("1 course matches “theory”");
  await expect(rowCodes(page)).toHaveText(["EXM 135"]);

  await search(page, "EXM");
  await expect(rowCodes(page)).toHaveText(["EXM 130", "EXM 135"]);
});

test("a search in the URL is applied on load", async ({ page }) => {
  await page.goto("/?q=exm");
  await expect(page.getByRole("searchbox", { name: "Search courses" })).toHaveValue("exm");
  await expect(rowCodes(page)).toHaveText(["EXM 130", "EXM 135"]);
});

test("an exact code match is selected", async ({ page }) => {
  await search(page, "syn350");
  await expect(panel(page).getByRole("heading", { level: 2 })).toHaveText("Advanced Synthesis");
});

test("no matches says so and offers ways forward", async ({ page }) => {
  await search(page, "SYN 3O1");
  await expect(page.getByRole("heading", { name: "No courses match “SYN 3O1”" })).toBeVisible();
  const hints = page.getByRole("region", { name: /^No courses match/ }).getByRole("listitem");
  await expect(hints).toHaveText([
    "Check the code, or try part of the title.",
    "The course may not be in this calendar year.",
  ]);
  await expect(panel(page)).toHaveCount(0);
});

test("filters narrow the list and Show all resets them", async ({ page }) => {
  const pill = (name: string) =>
    page.getByRole("group", { name: "Show only" }).getByRole("button", { name, exact: true });
  await expect(pill("All")).toHaveAttribute("aria-pressed", "true");

  await pill("Fall").click();
  await expect(pill("Fall")).toHaveAttribute("aria-pressed", "true");
  await expect(pill("All")).toHaveAttribute("aria-pressed", "false");
  await expect(rowCodes(page)).toHaveText([
    "EXM 130",
    "SYN 101",
    "SYN 201",
    "SYN 210",
    "SYN 220",
    "SYN 301",
    "SYN 340",
    "SYN 399",
  ]);

  await pill("Winter").click();
  await expect(rowCodes(page)).toHaveText([
    "EXM 130",
    "EXM 135",
    "SYN 101",
    "SYN 202",
    "SYN 210",
    "SYN 301",
    "SYN 330",
    "SYN 350",
    "SYN 399",
  ]);

  await pill("No prerequisites").click();
  await expect(rowCodes(page)).toHaveText(["EXM 130", "EXM 135", "SYN 101"]);

  await search(page, "syn 2");
  await expect(results(page).getByRole("heading")).toHaveText("0 courses match “syn 2”");
  await expect(page.getByText("Nothing matches that filter.")).toBeVisible();
  await page.getByRole("button", { name: "Show all" }).click();
  await expect(pill("All")).toHaveAttribute("aria-pressed", "true");
  await expect(pill("All")).toBeFocused();
  await expect(rowCodes(page)).toHaveText(["SYN 201", "SYN 202", "SYN 210", "SYN 220"]);
});

test("selecting a row with the keyboard fills the side panel", async ({ page }) => {
  const row = results(page).getByRole("button", { name: /^SYN 301/ });
  await expect(results(page).getByRole("button", { name: /^EXM 130/ })).toHaveAttribute(
    "aria-current",
    "true",
  );

  await row.focus();
  await page.keyboard.press("Enter");
  await expect(row).toHaveAttribute("aria-current", "true");
  await expect(results(page).locator('[aria-current="true"]')).toHaveCount(1);

  const side = panel(page);
  await expect(side).toHaveAttribute("aria-live", "polite");
  await expect(side.getByText("SYN 301", { exact: true })).toBeVisible();
  await expect(side.getByRole("heading", { level: 2 })).toHaveText("Applied Synthesis");
  await expect(
    side.getByText("3 credits · Offered Fall and Winter · 2026–27 calendar"),
  ).toBeVisible();
  await expect(side.getByRole("listitem")).toHaveText([
    /^SYN 201 with a C- or better/,
    /^EXM 130 or EXM 135/,
  ]);
  await expect(side.getByRole("link", { name: "Full course page" })).toHaveAttribute(
    "href",
    "/courses/syn-301",
  );
});

test("the side panel sits beside the list when wide and drops below when narrow", async ({
  page,
}) => {
  const main = results(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  let [m, s] = [await main.boundingBox(), await panel(page).boundingBox()];
  expect(s?.x).toBeGreaterThan((m?.x ?? 0) + (m?.width ?? 0) - 1);

  await page.setViewportSize({ width: 900, height: 900 });
  [m, s] = [await main.boundingBox(), await panel(page).boundingBox()];
  expect(s?.y).toBeGreaterThanOrEqual((m?.y ?? 0) + (m?.height ?? 0));
});

test("courses screen has no axe violations", async ({ page }) => {
  const axe = async () => {
    // Let colour transitions finish so axe doesn't measure contrast mid-fade.
    await page.waitForFunction(() => document.getAnimations().length === 0);
    return (await new AxeBuilder({ page }).analyze()).violations;
  };
  expect(await axe()).toEqual([]);
  await page.getByRole("button", { name: "No prerequisites" }).click();
  await search(page, "syn 3");
  await expect(page.getByText("Nothing matches that filter.")).toBeVisible();
  expect(await axe()).toEqual([]);
  await search(page, "nothing like this");
  expect(await axe()).toEqual([]);
});
