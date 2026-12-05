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

  await page.goto("/?q=syn&filter=winter&course=syn-350");
  await expect(page.getByRole("searchbox", { name: "Search courses" })).toHaveValue("syn");
  await expect(
    page.getByRole("group", { name: "Show only" }).getByRole("button", { name: "Winter" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(results(page).getByRole("button", { name: /^SYN 350/ })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(panel(page).getByRole("heading", { level: 2 })).toHaveText("Advanced Synthesis");
});

test("an exact code match is selected", async ({ page }) => {
  await search(page, "syn350");
  await expect(panel(page).getByRole("heading", { level: 2 })).toHaveText("Advanced Synthesis");
});

test("no matches says so and offers ways forward", async ({ page }) => {
  const status = page.getByRole("status");
  await expect(status).toBeEmpty();
  await expect(status).toHaveAttribute("aria-atomic", "true");
  const originalStatus = await status.elementHandle();
  const input = page.getByRole("searchbox", { name: "Search courses" });
  await input.fill("SYN 3O1");
  await input.press("Enter");
  await expect(input).toBeFocused();
  await expect(status).toHaveText("No courses match “SYN 3O1”");
  expect(await originalStatus?.evaluate((node) => node.isConnected)).toBe(true);
  await expect(page.getByRole("heading", { name: "No courses match “SYN 3O1”" })).toBeVisible();
  const hints = page.getByRole("region", { name: /^No courses match/ }).getByRole("listitem");
  await expect(hints).toHaveText([
    "Check the code, or try part of the title.",
    "The course may not be in this calendar year.",
  ]);
  await expect(panel(page)).toHaveCount(0);

  // Repeating the exact same search clears and restores the live region in separate mutations.
  await page.evaluate(() => {
    const node = document.querySelector('[role="status"]');
    if (!node) throw new Error("Missing status live region");
    const log: string[] = [];
    (window as unknown as { __statusLog: string[] }).__statusLog = log;
    const observer = new MutationObserver(() => {
      log.push(node.textContent ?? "");
    });
    observer.observe(node, { childList: true, characterData: true, subtree: true });
    (window as unknown as { __statusObserver: MutationObserver }).__statusObserver = observer;
  });

  await input.press("Enter");
  await expect(status).toHaveText("No courses match “SYN 3O1”");
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __statusLog: string[] }).__statusLog))
    .toEqual(["", "No courses match “SYN 3O1”"]);

  await search(page, "theory");
  await expect(status).toHaveText("1 course matches “theory”");

  // Switching to a filter that leaves the count unchanged still clears and re-announces.
  await page.evaluate(() => {
    (window as unknown as { __statusLog: string[] }).__statusLog.length = 0;
  });
  await page
    .getByRole("group", { name: "Show only" })
    .getByRole("button", { name: "Winter", exact: true })
    .click();
  await expect(status).toHaveText("1 course matches “theory”");
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __statusLog: string[] }).__statusLog))
    .toEqual(["", "1 course matches “theory”"]);

  await page.evaluate(() => {
    (window as unknown as { __statusObserver?: MutationObserver }).__statusObserver?.disconnect();
  });
});

test("filters narrow the list and Show all resets them", async ({ page }) => {
  const pill = (name: string) =>
    page.getByRole("group", { name: "Show only" }).getByRole("button", { name, exact: true });
  await expect(pill("All")).toHaveAttribute("aria-pressed", "true");

  await pill("Fall").click();
  await expect(page.getByRole("status")).toHaveText("8 courses");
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

test("navigating back after following prerequisite links restores query, filter, selection and focus", async ({
  page,
}) => {
  const pill = (name: string) =>
    page.getByRole("group", { name: "Show only" }).getByRole("button", { name, exact: true });

  await search(page, "syn");
  await pill("Fall").click();
  await results(page)
    .getByRole("button", { name: /^SYN 301/ })
    .click();

  await expect(page).toHaveURL(/\?q=syn&filter=fall&course=syn-301$/);
  await expect(panel(page).getByRole("heading", { level: 2 })).toHaveText("Applied Synthesis");

  // Follow a prerequisite link from the side panel, then another prerequisite from that course page.
  await panel(page).getByRole("link", { name: "SYN 201" }).click();
  await expect(page).toHaveURL(/\/courses\/syn-201$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "SYN 201 Intermediate Synthesis",
  );

  await page
    .getByRole("region", { name: /Prerequisites/ })
    .getByRole("link", { name: "SYN 101" })
    .click();
  await expect(page).toHaveURL(/\/courses\/syn-101$/);

  await page.goBack();
  await expect(page).toHaveURL(/\/courses\/syn-201$/);
  await page.goBack();

  await expect(page).toHaveURL(/\?q=syn&filter=fall&course=syn-301$/);
  await expect(page.getByRole("searchbox", { name: "Search courses" })).toHaveValue("syn");
  await expect(pill("Fall")).toHaveAttribute("aria-pressed", "true");
  await expect(rowCodes(page)).toHaveText([
    "SYN 101",
    "SYN 201",
    "SYN 210",
    "SYN 220",
    "SYN 301",
    "SYN 340",
    "SYN 399",
  ]);
  await expect(results(page).getByRole("button", { name: /^SYN 301/ })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(panel(page).getByRole("heading", { level: 2 })).toHaveText("Applied Synthesis");
  await expect(panel(page).getByRole("link", { name: "SYN 201" })).toBeFocused();

  await page.waitForFunction(() => document.getAnimations().length === 0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("by keyboard, returning from prerequisite and detail links restores state and focus", async ({
  page,
}) => {
  const pill = (name: string) =>
    page.getByRole("group", { name: "Show only" }).getByRole("button", { name, exact: true });
  const searchbox = page.getByRole("searchbox", { name: "Search courses" });

  await searchbox.focus();
  await searchbox.fill("syn 3");
  await page.keyboard.press("Enter");
  await pill("Fall").focus();
  await page.keyboard.press("Enter");
  await results(page)
    .getByRole("button", { name: /^SYN 340/ })
    .focus();
  await page.keyboard.press("Enter");

  await expect(panel(page).getByRole("heading", { level: 2 })).toHaveText("Synthesis Studio");

  // Follow prerequisite link by keyboard, then go back via browser history.
  const prereqLink = panel(page).getByRole("link", { name: "SYN 202" });
  await prereqLink.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/courses\/syn-202$/);

  await page.goBack();
  await expect(searchbox).toHaveValue("syn 3");
  await expect(pill("Fall")).toHaveAttribute("aria-pressed", "true");
  await expect(results(page).getByRole("button", { name: /^SYN 340/ })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(panel(page).getByRole("heading", { level: 2 })).toHaveText("Synthesis Studio");
  await expect(panel(page).getByRole("link", { name: "SYN 202" })).toBeFocused();

  // Keyboard flow continues directly to the next prerequisite link in the panel.
  await page.keyboard.press("Tab");
  await expect(panel(page).getByRole("link", { name: "SYN 210" })).toBeFocused();

  // Follow Full course page link by keyboard, then return via the course page's Courses back link.
  const detailLink = panel(page).getByRole("link", { name: "Full course page" });
  await detailLink.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/courses\/syn-340$/);

  const backLink = page.locator("main").getByRole("link", { name: "Courses" });
  await backLink.focus();
  await page.keyboard.press("Enter");
  await expect(searchbox).toHaveValue("syn 3");
  await expect(pill("Fall")).toHaveAttribute("aria-pressed", "true");
  await expect(results(page).getByRole("button", { name: /^SYN 340/ })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(panel(page).getByRole("link", { name: "Full course page" })).toBeFocused();

  // Follow Full course page again and return via browser Back.
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/courses\/syn-340$/);
  await page.goBack();
  await expect(searchbox).toHaveValue("syn 3");
  await expect(pill("Fall")).toHaveAttribute("aria-pressed", "true");
  await expect(results(page).getByRole("button", { name: /^SYN 340/ })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(panel(page).getByRole("link", { name: "Full course page" })).toBeFocused();

  // Reloading keeps query, filter and selection without hijacking focus back into the panel.
  await page.reload();
  await expect(searchbox).toHaveValue("syn 3");
  await expect(pill("Fall")).toHaveAttribute("aria-pressed", "true");
  await expect(results(page).getByRole("button", { name: /^SYN 340/ })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(panel(page).getByRole("link", { name: "Full course page" })).not.toBeFocused();
});

test("browser back between searches restores each search's filter and selection", async ({
  page,
}) => {
  const pill = (name: string) =>
    page.getByRole("group", { name: "Show only" }).getByRole("button", { name, exact: true });

  await search(page, "syn");
  await pill("Fall").click();
  await results(page)
    .getByRole("button", { name: /^SYN 301/ })
    .click();

  await search(page, "exm");
  await pill("Winter").click();
  await results(page)
    .getByRole("button", { name: /^EXM 135/ })
    .click();
  await expect(panel(page).getByRole("heading", { level: 2 })).toHaveText("Examples in Theory");

  await page.goBack();
  await expect(page.getByRole("searchbox", { name: "Search courses" })).toHaveValue("syn");
  await expect(pill("Fall")).toHaveAttribute("aria-pressed", "true");
  await expect(results(page).getByRole("button", { name: /^SYN 301/ })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(panel(page).getByRole("heading", { level: 2 })).toHaveText("Applied Synthesis");
});

test("navigating back restores filter, selection and focus even without a search query", async ({
  page,
}) => {
  const pill = (name: string) =>
    page.getByRole("group", { name: "Show only" }).getByRole("button", { name, exact: true });

  await pill("Winter").click();
  await results(page)
    .getByRole("button", { name: /^SYN 350/ })
    .click();
  await expect(page).toHaveURL(/\?filter=winter&course=syn-350$/);

  await panel(page).getByRole("link", { name: "SYN 301" }).click();
  await expect(page).toHaveURL(/\/courses\/syn-301$/);

  await page.goBack();
  await expect(page.getByRole("searchbox", { name: "Search courses" })).toHaveValue("");
  await expect(pill("Winter")).toHaveAttribute("aria-pressed", "true");
  await expect(results(page).getByRole("button", { name: /^SYN 350/ })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(panel(page).getByRole("heading", { level: 2 })).toHaveText("Advanced Synthesis");
  await expect(panel(page).getByRole("link", { name: "SYN 301" })).toBeFocused();
});
