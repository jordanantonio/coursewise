import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const fallPlan = {
  version: 3,
  calendarYear: "2026-27",
  terms: [
    {
      term: { season: "Fall", year: 2026 },
      status: "planned",
      courses: ["SYN 101", "EXM 130", "SYN 399"],
    },
    {
      term: { season: "Winter", year: 2027 },
      status: "planned",
      courses: ["SYN 202", "EXM 135"],
    },
  ],
};

async function openTimetable(page: Page, saved: unknown) {
  await page.goto("/timetable");
  await page.evaluate((p) => localStorage.setItem("coursewise:plan", JSON.stringify(p)), saved);
  await page.reload();
}

async function noAxeViolations(page: Page) {
  await page.waitForFunction(() => document.getAnimations().length === 0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
}

test("empty plan prompts the student to add courses", async ({ page }) => {
  await page.goto("/timetable");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Timetable");
  await expect(page.getByText(/No courses planned for/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Find a course" })).toHaveAttribute("href", "/");
  await expect(page.getByRole("link", { name: "Open my plan" })).toHaveAttribute("href", "/plan");
  await noAxeViolations(page);
});

test("compares conflict-free schedules, supports section pinning, and shows TBA courses", async ({
  page,
}) => {
  await openTimetable(page, fallPlan);

  const schedule = page.getByRole("region", { name: "Schedule options" });
  const choices = page.getByRole("complementary", { name: "Section choices" });

  await expect(schedule).toContainText("Option 1 of 6");
  await expect(schedule).toContainText("Asynchronous / times TBA");
  await expect(schedule).toContainText("SYN 399");
  await expect(schedule.getByRole("link", { name: "SYN 101" }).first()).toHaveAttribute(
    "href",
    "/courses/syn-101",
  );
  await noAxeViolations(page);

  await schedule.getByRole("button", { name: "Next" }).click();
  await expect(schedule).toContainText("Option 2 of 6");
  await expect(page.getByRole("status")).toContainText("Showing option 2 of 6.");

  // Pin SYN 101 LEC to A1 (MWF 10:00-10:50), which conflicts with EXM 130 LEC A1:
  // only EXM 130 A2 + 2 SYN 101 labs => 2 options.
  await choices.getByLabel("SYN 101 LEC").selectOption("syn-101-fall-2026-lec-a1");
  await expect(schedule).toContainText("Option 1 of 2");
  await expect(page.getByRole("status")).toContainText("Pinned SYN 101 LEC A1.");

  // Pin EXM 130 LEC to A1 as well -> produces an explicit time conflict with clear reset.
  await choices.getByLabel("EXM 130 LEC").selectOption("exm-130-fall-2026-lec-a1");
  await expect(schedule.getByRole("alert")).toContainText("Time conflict.");
  await expect(schedule.getByRole("alert")).toContainText(
    "SYN 101 LEC A1 and EXM 130 LEC A1 overlap",
  );
  await noAxeViolations(page);

  await schedule.getByRole("button", { name: "Clear pinned sections" }).click();
  await expect(schedule).toContainText("Option 1 of 6");
});

test("pinned sections are saved in the plan, survive a reload, and clear", async ({ page }) => {
  await openTimetable(page, fallPlan);
  const schedule = page.getByRole("region", { name: "Schedule options" });
  const choices = page.getByRole("complementary", { name: "Section choices" });
  const saved = async () =>
    JSON.parse((await page.evaluate(() => localStorage.getItem("coursewise:plan"))) ?? "null");

  await choices.getByLabel("SYN 101 LEC").selectOption("syn-101-fall-2026-lec-a1");
  await expect(schedule).toContainText("Option 1 of 2");
  expect((await saved()).pinnedSections).toEqual({
    "Fall 2026::SYN 101:LEC": "syn-101-fall-2026-lec-a1",
  });

  await page.reload();
  await expect(choices.getByLabel("SYN 101 LEC")).toHaveValue("syn-101-fall-2026-lec-a1");
  await expect(schedule).toContainText("Option 1 of 2");

  await choices.getByRole("button", { name: "Reset pins" }).click();
  await expect(page.getByRole("status")).toContainText(
    "Cleared pinned section choices for Fall 2026.",
  );
  await expect(schedule).toContainText("Option 1 of 6");
  await expect(choices.getByLabel("SYN 101 LEC")).toHaveValue("");
  expect(await saved()).not.toHaveProperty("pinnedSections");

  await page.reload();
  await expect(schedule).toContainText("Option 1 of 6");
  await noAxeViolations(page);
});

test("switching terms surfaces unavoidable conflicts and missing section data", async ({
  page,
}) => {
  await openTimetable(page, {
    ...fallPlan,
    terms: [
      ...fallPlan.terms.slice(0, 1),
      {
        term: { season: "Winter", year: 2027 },
        status: "planned",
        courses: ["SYN 202", "EXM 135", "SYN 999"],
      },
    ],
  });

  await page.getByLabel("Term").selectOption({ label: "Winter 2027 (3 courses)" });
  const schedule = page.getByRole("region", { name: "Schedule options" });
  await expect(schedule).toContainText("Check yourself.");
  await expect(schedule).toContainText("SYN 999");
  await expect(schedule.getByRole("alert")).toContainText("Time conflict.");
  await expect(schedule.getByRole("alert")).toContainText(
    "SYN 202 LEC B1 and EXM 135 LEC B1 overlap",
  );
  await noAxeViolations(page);
});

for (const width of [320, 375]) {
  test(`timetable stacks cleanly at ${width}px with no overflow or axe violations`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 812 });
    await openTimetable(page, fallPlan);
    await expect(page.getByRole("region", { name: "Schedule options" })).toContainText(
      "Option 1 of 6",
    );

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await noAxeViolations(page);
  });
}

test("timetable does not overflow at 200% text size on 641px viewport", async ({ page }) => {
  await page.setViewportSize({ width: 641, height: 900 });
  await openTimetable(page, fallPlan);
  await page.addStyleTag({ content: "html { font-size: 200%; } body { font-size: 200%; }" });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("weekly grid links to courses and exports the active option", async ({ page }) => {
  await openTimetable(page, fallPlan);
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Weekly grid" }).click();
  const grid = page.getByRole("region", { name: "Weekly schedule" });
  await expect(grid.getByRole("link", { name: "SYN 101" }).first()).toHaveAttribute(
    "href",
    "/courses/syn-101",
  );
  await noAxeViolations(page);
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download .ics" }).click();
  const file = await downloaded;
  expect(file.suggestedFilename()).toBe("coursewise-fall-2026-option-2.ics");
  const stream = await file.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const content = Buffer.concat(chunks).toString();
  expect(content).toContain("BEGIN:VCALENDAR");
  expect(content).toContain("BEGIN:VEVENT");
  await expect(page.getByRole("status")).toContainText(file.suggestedFilename());
});

for (const width of [320, 375, 641]) {
  test(`weekly grid fits at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openTimetable(page, fallPlan);
    if (width === 641)
      await page.addStyleTag({ content: "html {font-size:200%} body {font-size:200%}" });
    await page.getByRole("button", { name: "Weekly grid" }).click();
    await expect(page.getByRole("region", { name: "Weekly schedule" })).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBe(0);
    await noAxeViolations(page);
  });
}
