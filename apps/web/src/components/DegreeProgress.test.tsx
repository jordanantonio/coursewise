import type { Course, Plan, PlanProgram, Program } from "@coursewise/core";
import fixtures from "@coursewise/ualberta/fixtures/courses.json" with { type: "json" };
import programFixtures from "@coursewise/ualberta/fixtures/programs.json" with { type: "json" };
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { DegreeProgress } from "./DegreeProgress.tsx";

const courses = fixtures as Course[];
const programs = programFixtures as Program[];
const availableCodes = new Set(courses.map((c) => c.code));

const plan = (codes: string[], ...programs: PlanProgram[]): Plan => ({
  version: 3,
  calendarYear: "2026-27",
  ...(programs.length > 0 ? { programs } : {}),
  terms:
    codes.length === 0
      ? []
      : [{ term: { season: "Fall", year: 2026 }, status: "planned", courses: codes }],
});

describe("DegreeProgress", () => {
  test("prompts the student to pick a program when none is selected", () => {
    const html = renderToStaticMarkup(
      <DegreeProgress
        plan={plan(["SYN 101"])}
        courses={courses}
        programs={programs}
        availableCodes={availableCodes}
        onChange={() => {}}
      />,
    );

    expect(html).toContain('<h2 id="degree-heading" tabindex="-1">Degree progress</h2>');
    expect(html).toContain("No program selected");
    expect(html).toContain("BSc in Synthesis");
    expect(html).not.toContain("Official 2026–27 calendar");
  });

  test("renders progress, clickable missing courses, and official source for a selected program", () => {
    const html = renderToStaticMarkup(
      <DegreeProgress
        plan={plan(["SYN 101", "SYN 201", "EXM 130"], {
          id: "example/bsc-synthesis",
          entryYear: "2026-27",
        })}
        courses={courses}
        programs={programs}
        availableCodes={availableCodes}
        onChange={() => {}}
      />,
    );

    expect(html).toContain("Core synthesis courses");
    expect(html).toContain('href="/courses/syn-202">SYN 202</a>');
    expect(html).toContain('href="/courses/exm-130">EXM 130</a>');
    expect(html).toContain("See official 2026–27 program rules");
    expect(html).toContain("Advisory only");
  });

  test("falls back to Check yourself when the saved entry year is not loaded", () => {
    const html = renderToStaticMarkup(
      <DegreeProgress
        plan={plan(["SYN 101"], {
          id: "example/bsc-synthesis",
          entryYear: "2023-24",
        })}
        courses={courses}
        programs={programs}
        availableCodes={availableCodes}
        onChange={() => {}}
      />,
    );

    expect(html).toContain("Check yourself.");
    expect(html).toContain("2023-24");
    expect(html).toContain("2023–24 (not loaded)");
  });

  test("checks an additional program alongside the primary and offers no more to add", () => {
    const html = renderToStaticMarkup(
      <DegreeProgress
        plan={plan(
          ["SYN 101", "SYN 201", "EXM 130"],
          { id: "example/bsc-synthesis", entryYear: "2026-27" },
          { id: "example/minor-examples", entryYear: "2026-27" },
        )}
        courses={courses}
        programs={programs}
        availableCodes={availableCodes}
        onChange={() => {}}
      />,
    );

    expect(html).toContain('<h3 id="program-example-minor-examples"');
    expect(html).toContain("Minor in Examples");
    expect(html).toContain('aria-label="Remove Minor in Examples"');
    expect(html).toContain("Examples core");
    expect(html).not.toContain("Add another program");
    expect(html).not.toMatch(/eligible|approved|you can take this/i);
  });

  test("offers to add another program once a primary program is chosen", () => {
    const html = renderToStaticMarkup(
      <DegreeProgress
        plan={plan(["SYN 101"], { id: "example/bsc-synthesis", entryYear: "2026-27" })}
        courses={courses}
        programs={programs}
        availableCodes={availableCodes}
        onChange={() => {}}
      />,
    );
    expect(html).toContain("Add another program, like a minor");
    expect(html).toMatch(/<option value="example\/minor-examples"[^>]*>Minor in Examples/);
  });
});
