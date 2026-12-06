import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// Synthetic fixtures: SYN 201 (Fall only) needs SYN 101; SYN 202 needs SYN 101 and EXM 130;
// SYN 399's wording couldn't be parsed, so it's Check yourself.
const plan = {
  version: 3,
  calendarYear: "2026-27",
  terms: [
    { term: { season: "Fall", year: 2025 }, status: "taken", courses: ["EXM 130"] },
    { term: { season: "Fall", year: 2026 }, status: "planned", courses: ["SYN 101", "SYN 201"] },
    { term: { season: "Winter", year: 2027 }, status: "planned", courses: ["SYN 202", "SYN 399"] },
  ],
};

async function openPlan(page: Page, saved: unknown) {
  await page.goto("/plan");
  await page.evaluate((p) => localStorage.setItem("coursewise:plan", JSON.stringify(p)), saved);
  await page.reload();
}

async function noAxeViolations(page: Page) {
  await page.waitForFunction(() => document.getAnimations().length === 0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
}

const needsALook = (page: Page) => page.getByRole("region", { name: /^Needs a look/ });
const schedules = (page: Page) => page.getByRole("region", { name: "Semester schedules" });
const termCard = (page: Page, name: string) =>
  schedules(page).locator("article", { has: page.getByRole("heading", { name, exact: true }) });
const status = (page: Page) => page.getByRole("status");
// The summary on the page, not its copy in an announcement.
const shown = (page: Page, text: string) => page.locator("p:not([role=status])").getByText(text);

test("a Not met course moves to the next term it's offered and the issue clears", async ({
  page,
}) => {
  await openPlan(page, plan);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Schedule");
  await expect(
    shown(page, "4 courses planned. 1 isn't met yet and 1 needs a manual check."),
  ).toBeVisible();
  await expect(page.getByText("Saved in this browser only.")).toBeVisible();
  // Nothing is announced until the student does something.
  await expect(status(page)).toBeEmpty();
  await expect(page.getByRole("button", { name: "Import" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Export" })).toBeVisible();

  const issues = needsALook(page).getByRole("listitem");
  await expect(issues).toHaveCount(2);
  // Not met first.
  await expect(issues.first()).toContainText("SYN 201");
  await expect(issues.first()).toContainText(
    "Not met. SYN 101 is also in Fall 2026. It has to come first.",
  );
  await expect(issues.nth(1)).toContainText("SYN 399");
  await expect(termCard(page, "Fall 2026")).toContainText("SYN 101 is also in Fall 2026.");
  await noAxeViolations(page);

  const move = page.getByRole("button", { name: "Move to Fall 2027: SYN 201" });
  await move.focus();
  await page.keyboard.press("Enter");
  await expect(status(page)).toHaveText(
    "SYN 201 moved to Fall 2027. 4 courses planned. 1 needs a manual check.",
  );
  await expect(shown(page, "4 courses planned. 1 needs a manual check.")).toBeVisible();
  await expect(issues).toHaveCount(1);
  await expect(issues.first()).toContainText("SYN 399");
  // Focused after the update, so the new count is what's read.
  const heading = needsALook(page).getByRole("heading");
  await expect(heading).toBeFocused();
  expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Needs a look 1");
  await expect(termCard(page, "Fall 2027")).toContainText("SYN 201");
  await expect(termCard(page, "Fall 2026")).not.toContainText("SYN 101 is also in Fall 2026.");
  await noAxeViolations(page);

  // Saved: still fixed after a reload.
  await page.reload();
  await expect(shown(page, "4 courses planned. 1 needs a manual check.")).toBeVisible();
});

test("a saved course missing from the catalogue needs manual review", async ({ page }) => {
  await openPlan(page, { ...plan, terms: [{ ...plan.terms[1], courses: ["SYN 999"] }] });
  await expect(needsALook(page)).toContainText("SYN 999");
  await expect(needsALook(page)).toContainText("Check yourself.");
  await expect(schedules(page)).toContainText("Missing from catalogue");
  await expect(page.locator('a[href="/courses/syn-999"]')).toHaveCount(0);
  await expect(shown(page, "1 course planned. 1 needs a manual check.")).toBeVisible();
});

test("a Check yourself course links to its rule", async ({ page }) => {
  await openPlan(page, plan);
  const issue = needsALook(page).getByRole("listitem").filter({ hasText: "SYN 399" });
  await expect(issue).toContainText("Check yourself.");
  await issue.getByRole("link", { name: "See the rule: SYN 399" }).click();
  await expect(page).toHaveURL(/\/courses\/syn-399$/);
  await expect(page.getByRole("link", { name: "Open my plan" })).toHaveAttribute("href", "/plan");
});

test("Semester schedules lists each term with Done or Planned and links to browsing courses", async ({
  page,
}) => {
  await openPlan(page, plan);
  const fall2025 = termCard(page, "Fall 2025");
  const fall2026 = termCard(page, "Fall 2026");
  const winter2027 = termCard(page, "Winter 2027");
  await expect(fall2025).toContainText("Done");
  await expect(fall2025).toContainText("EXM 130");
  await expect(fall2026).toContainText("Planned");
  await expect(fall2026).toContainText("SYN 101");
  await expect(fall2026).toContainText("SYN 201");
  await expect(winter2027).toContainText("Planned");
  await expect(winter2027).toContainText("SYN 202");
  await expect(winter2027).toContainText("SYN 399");
  await expect(schedules(page).getByRole("link", { name: "Browse courses" })).toHaveAttribute(
    "href",
    "/",
  );
});

test("nothing needs a look, and an empty plan", async ({ page }) => {
  await openPlan(page, {
    ...plan,
    terms: [{ term: { season: "Fall", year: 2026 }, status: "planned", courses: ["SYN 101"] }],
  });
  await expect(shown(page, "1 course planned.")).toBeVisible();
  await expect(needsALook(page)).toContainText("Nothing needs a look right now.");

  await openPlan(page, { ...plan, terms: [] });
  await expect(page.getByText("No courses in your plan yet.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Browse courses" })).toHaveAttribute("href", "/");
  await noAxeViolations(page);
});

const summary = "4 courses planned. 1 isn't met yet and 1 needs a manual check.";
const saved = (page: Page) => page.evaluate(() => localStorage.getItem("coursewise:plan"));

async function importFile(page: Page, file: string | { name: string; buffer: Buffer }) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Import" }).click();
  await (await chooser).setFiles(
    typeof file === "string" ? file : { ...file, mimeType: "application/json" },
  );
}

test("an exported plan imports back exactly in another browser", async ({ page, browser }) => {
  await openPlan(page, plan);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export" }).click();
  expect((await download).suggestedFilename()).toBe("coursewise-plan-2026-27.json");
  const file = await (await download).path();

  // A fresh context has its own localStorage, like another browser.
  const other = await (await browser.newContext()).newPage();
  await openPlan(other, { ...plan, terms: [] });
  await importFile(other, file);
  await expect(shown(other, summary)).toBeVisible();
  await expect(other.getByRole("status")).toHaveText(`Plan imported. ${summary}`);
  expect(JSON.parse((await saved(other)) ?? "")).toEqual(plan);
  await noAxeViolations(other);
  await other.context().close();
});

test("plan files from older versions (v0, v1, and v2) are migrated to v3 on import", async ({
  page,
}) => {
  await openPlan(page, { ...plan, terms: [] });
  const v0 = new URL("../../../packages/core/fixtures/plan-v0.json", import.meta.url);
  await importFile(page, fileURLToPath(v0));
  await expect(shown(page, "2 courses planned. 1 isn't met yet.")).toBeVisible();
  expect(JSON.parse((await saved(page)) ?? "")).toMatchObject({ version: 3 });

  const v1 = new URL("../../../packages/core/fixtures/plan-v1.json", import.meta.url);
  await importFile(page, fileURLToPath(v1));
  await expect(shown(page, "2 courses planned. 1 isn't met yet.")).toBeVisible();
  expect(JSON.parse((await saved(page)) ?? "")).toMatchObject({ version: 3 });

  const v2 = new URL("../../../packages/core/fixtures/plan-v2.json", import.meta.url);
  await importFile(page, fileURLToPath(v2));
  // Same courses as v1, so wait for the migrated program before reading storage.
  const degree = page.getByRole("region", { name: "Degree progress" });
  await expect(degree.getByLabel(/^Program/)).toHaveValue("example/bsc-synthesis");
  await expect(degree.getByLabel("Entry calendar")).toHaveValue("2025-26");
  await expect(shown(page, "2 courses planned. 1 isn't met yet.")).toBeVisible();
  const migrated = JSON.parse((await saved(page)) ?? "");
  expect(migrated).toMatchObject({
    version: 3,
    programs: [{ id: "example/bsc-synthesis", entryYear: "2025-26" }],
  });
  expect(migrated).not.toHaveProperty("program");
});

test("a broken file shows an error and leaves the plan as it was", async ({ page }) => {
  await openPlan(page, plan);
  const before = await saved(page);
  await importFile(page, { name: "plan.json", buffer: Buffer.from("{ not a plan") });
  await expect(page.getByRole("alert")).toHaveText(
    "This file isn't a Coursewise plan, or it's damaged. Nothing was imported, and your plan hasn't changed.",
  );
  await expect(shown(page, summary)).toBeVisible();
  expect(await saved(page)).toBe(before);
  await noAxeViolations(page);
});

test("by keyboard, a course moves to another term and a term is marked done, keeping focus", async ({
  page,
}) => {
  await openPlan(page, plan);
  const terms = schedules(page);
  const move = terms.getByRole("combobox", { name: "Term for SYN 101" });
  await move.focus();
  // Type-ahead picks the next option starting with S; arrow keys open a popup on macOS instead.
  await page.keyboard.press("S");
  const moved =
    "SYN 101 moved to Spring 2027. 4 courses planned. 2 aren't met yet and 1 needs a manual check.";
  await expect(status(page)).toHaveText(moved);
  // The select re-rendered under its new term and has focus again.
  await expect(termCard(page, "Spring 2027")).toContainText("SYN 101");
  await expect(move).toBeFocused();

  // The same message again is a fresh node, so it's read again.
  await status(page)
    .locator("span")
    .evaluate((el) => el.setAttribute("data-old", ""));
  await move.selectOption("Fall 2026");
  await move.selectOption("Spring 2027");
  await expect(status(page)).toHaveText(moved);
  await expect(status(page).locator("span[data-old]")).toHaveCount(0);

  await terms.getByRole("button", { name: "Mark as done: Fall 2026" }).focus();
  await page.keyboard.press("Enter");
  await expect(terms.getByRole("button", { name: "Mark as planned: Fall 2026" })).toBeFocused();
  await expect(status(page)).toContainText("Fall 2026 marked done.");

  await page.keyboard.press("Enter");
  await expect(terms.getByRole("button", { name: "Mark as done: Fall 2026" })).toBeFocused();
  await expect(status(page)).toContainText("Fall 2026 marked planned.");
  await noAxeViolations(page);
});

test("degree progress tracks requirements by entry calendar year and survives reload", async ({
  page,
}) => {
  await openPlan(page, plan);
  const degree = page.getByRole("region", { name: "Degree progress" });
  await expect(degree).toBeVisible();

  await degree.getByLabel(/^Program/).selectOption("example/bsc-synthesis");
  await expect(status(page)).toContainText("Selected BSc in Synthesis (2026–27 calendar)");
  await expect(degree).toContainText("Core synthesis courses");
  await expect(degree).toContainText("All 3 required courses look covered by your plan.");
  await expect(degree).toContainText("Senior SYN courses");
  await expect(degree).toContainText("6 of 6 units look covered by your plan.");
  await expect(degree).toContainText("18 of 24 total units in your plan.");
  await expect(degree.getByRole("link", { name: "SYN 399" })).toHaveAttribute(
    "href",
    "/courses/syn-399",
  );
  await noAxeViolations(page);

  // Switch entry year to 2025-26: total units requirement changes from 24 to 21.
  await degree.getByLabel("Entry calendar").selectOption("2025-26");
  await expect(status(page)).toContainText("Entry calendar changed to 2025–26");
  await expect(degree).toContainText("18 of 21 total units in your plan.");
  await expect(degree).toContainText("See official 2025–26 program rules");

  // Reloading keeps the selected program and entry year.
  await page.reload();
  await expect(degree.getByLabel(/^Program/)).toHaveValue("example/bsc-synthesis");
  await expect(degree.getByLabel("Entry calendar")).toHaveValue("2025-26");
  await expect(degree).toContainText("18 of 21 total units in your plan.");
  await noAxeViolations(page);
});

test("a minor alongside a major is checked separately, survives reload, and can be removed", async ({
  page,
}) => {
  await openPlan(page, {
    ...plan,
    programs: [{ id: "example/bsc-synthesis", entryYear: "2026-27" }],
  });
  const degree = page.getByRole("region", { name: "Degree progress" });
  await degree
    .getByLabel("Add another program, like a minor")
    .selectOption("example/minor-examples");
  await degree.getByRole("button", { name: "Add program" }).click();
  await expect(status(page)).toContainText("Added Minor in Examples (2026–27 calendar)");

  const minor = degree.getByRole("region", { name: "Minor in Examples" });
  await expect(minor).toContainText("Examples core");
  await expect(minor.getByLabel("Entry calendar for Minor in Examples")).toHaveValue("2026-27");
  // Every program is chosen, so there is nothing left to add.
  await expect(degree.getByRole("button", { name: "Add program" })).toHaveCount(0);
  await expect(degree).not.toContainText(/eligible|approved|you can take this/i);
  await noAxeViolations(page);

  await page.reload();
  await expect(degree.getByLabel(/^Program/)).toHaveValue("example/bsc-synthesis");
  await expect(minor).toContainText("Examples core");
  expect(JSON.parse((await saved(page)) ?? "").programs).toEqual([
    { id: "example/bsc-synthesis", entryYear: "2026-27" },
    { id: "example/minor-examples", entryYear: "2026-27" },
  ]);

  const removeMinor = minor.getByRole("button", { name: "Remove Minor in Examples" });
  await removeMinor.focus();
  await page.keyboard.press("Enter");
  await expect(status(page)).toContainText("Removed Minor in Examples");
  await expect(minor).toHaveCount(0);
  await expect(degree.getByRole("heading", { name: "Degree progress" })).toBeFocused();
  await expect(degree.getByLabel(/^Program/)).toHaveValue("example/bsc-synthesis");
});

const majorAndMinor = {
  ...plan,
  programs: [
    { id: "example/bsc-synthesis", entryYear: "2026-27" },
    { id: "example/minor-examples", entryYear: "2026-27" },
  ],
};

for (const width of [320, 375]) {
  test(`degree progress with a major and a minor fits at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    await openPlan(page, majorAndMinor);
    await expect(page.getByRole("region", { name: "Minor in Examples" })).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
    await noAxeViolations(page);
  });
}

test("degree progress with two programs does not overflow at 200% text size", async ({ page }) => {
  await page.setViewportSize({ width: 641, height: 900 });
  await openPlan(page, majorAndMinor);
  await expect(page.getByRole("region", { name: "Minor in Examples" })).toBeVisible();
  await page.addStyleTag({ content: "html { font-size: 200%; } body { font-size: 200%; }" });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
});

test("degree progress falls back to Check yourself when an imported entry year isn't loaded", async ({
  page,
}) => {
  await openPlan(page, {
    ...plan,
    programs: [{ id: "example/bsc-synthesis", entryYear: "2023-24" }],
  });
  const degree = page.getByRole("region", { name: "Degree progress" });
  await expect(degree).toContainText("Check yourself.");
  await expect(degree).toContainText("2023-24");
  await expect(degree.getByLabel("Entry calendar")).toHaveValue("2023-24");
  await noAxeViolations(page);
});

test("Needs a look links planned courses and missing prerequisites to their course pages", async ({
  page,
}) => {
  await openPlan(page, {
    ...plan,
    terms: [{ term: { season: "Fall", year: 2026 }, status: "planned", courses: ["SYN 301"] }],
  });
  const issue = needsALook(page).getByRole("listitem").filter({ hasText: "SYN 301" });
  await expect(issue.getByRole("link", { name: /SYN 301/ })).toHaveAttribute(
    "href",
    "/courses/syn-301",
  );
  await expect(issue.getByRole("link", { name: "SYN 201" })).toHaveAttribute(
    "href",
    "/courses/syn-201",
  );
  await expect(issue.getByRole("link", { name: "EXM 130" })).toHaveAttribute(
    "href",
    "/courses/exm-130",
  );
  await expect(issue.getByRole("link", { name: "EXM 135" })).toHaveAttribute(
    "href",
    "/courses/exm-135",
  );
  await noAxeViolations(page);

  await issue.getByRole("link", { name: "SYN 201" }).click();
  await expect(page).toHaveURL(/\/courses\/syn-201$/);
});

test("when browser storage fails on save, edits stay in memory, can be exported, and show an alert", async ({
  page,
}) => {
  await openPlan(page, plan);
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    };
  });

  await page.getByRole("button", { name: "Move to Fall 2027: SYN 201" }).click();

  await expect(page.getByRole("alert")).toContainText(
    "Couldn't save your plan to browser storage.",
  );
  await expect(page.getByText("Saved in this browser only.")).toHaveCount(0);
  await expect(shown(page, "4 courses planned. 1 needs a manual check.")).toBeVisible();
  await expect(termCard(page, "Fall 2027")).toContainText("SYN 201");
  await noAxeViolations(page);

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export" }).click();
  const downloaded = await download;
  const stream = await downloaded.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const exported = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  expect(
    exported.terms.find((t: { term: { season: string; year: number } }) => t.term.year === 2027),
  ).toBeDefined();
  expect(
    exported.terms.some(
      (t: { term: { season: string; year: number }; courses: string[] }) =>
        t.term.season === "Fall" && t.term.year === 2027 && t.courses.includes("SYN 201"),
    ),
  ).toBe(true);
});
