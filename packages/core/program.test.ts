import { describe, expect, test } from "vitest";
import {
  courseLevel,
  courseSubject,
  evaluateProgram,
  findProgram,
  matchesSelector,
  type Plan,
  type Program,
  type ProgramCourse,
} from "./src/index.ts";

const makeCourse = (
  code: string,
  credits = 3,
  rule: ProgramCourse["rule"] = null,
): ProgramCourse => ({
  code,
  credits,
  rule,
});

const makePlan = (courses: string[]): Plan => ({
  version: 3,
  calendarYear: "2026-27",
  terms:
    courses.length === 0
      ? []
      : [{ term: { season: "Fall", year: 2026 }, status: "planned", courses }],
});

const catalogue: ProgramCourse[] = [
  makeCourse("SYN 101"),
  makeCourse("SYN 201"),
  makeCourse("SYN 202"),
  makeCourse("SYN 210"),
  makeCourse("SYN 301"),
  makeCourse("SYN 330"),
  makeCourse("SYN 340", 3, { kind: "exclusion", codes: ["SYN 340", "SYN 210"] }),
  makeCourse("SYN 350"),
  makeCourse("SYN 399", 6),
  makeCourse("EXM 130"),
  makeCourse("EXM 135"),
];

const synthesisProgram = (calendarYear: string, seniorUnits: number): Program => ({
  id: "example/bsc-synthesis",
  title: "BSc in Synthesis",
  calendarYear,
  officialUrl: `https://calendar.example.edu/${calendarYear}/programs/bsc-synthesis`,
  wording: `BSc in Synthesis (${calendarYear})`,
  totalUnits: 18 + seniorUnits,
  allocation: "exclusive",
  groups: [
    {
      kind: "all",
      id: "foundation",
      label: "Core synthesis courses",
      courses: ["SYN 101", "SYN 201", "SYN 202"],
    },
    {
      kind: "units",
      id: "examples",
      label: "Examples breadth",
      minUnits: 3,
      from: { courses: ["EXM 130", "EXM 135"] },
    },
    {
      kind: "units",
      id: "senior",
      label: "Senior SYN courses",
      minUnits: seniorUnits,
      from: { subjects: ["SYN"], minLevel: 300 },
    },
    {
      kind: "cap",
      id: "junior-cap",
      label: "Junior-level cap",
      maxUnits: 6,
      from: { minLevel: 100, maxLevel: 199 },
    },
    {
      kind: "manual",
      id: "standing",
      label: "Academic standing",
      text: "Maintain the program GPA and residence rules in the official calendar.",
    },
  ],
});

describe("course code parsing and selectors", () => {
  test("extracts subject and level from regular, two-part, and suffixed codes", () => {
    expect(courseSubject("SYN 301")).toBe("SYN");
    expect(courseLevel("SYN 301")).toBe(301);
    expect(courseSubject("MA PH 251")).toBe("MA PH");
    expect(courseLevel("MA PH 251")).toBe(251);
    expect(courseSubject("E E 380A")).toBe("E E");
    expect(courseLevel("E E 380A")).toBe(380);
    expect(courseSubject("CSC 2200")).toBe("CSC");
    expect(courseLevel("CSC 2200")).toBe(2200);
    expect(courseSubject("NOLEVEL")).toBeNull();
    expect(courseLevel("NOLEVEL")).toBeNull();
  });

  test("matchesSelector filters by courses, subjects, level range, and exclusions", () => {
    expect(matchesSelector("SYN 301", { subjects: ["SYN"], minLevel: 300 })).toBe(true);
    expect(matchesSelector("SYN 201", { subjects: ["SYN"], minLevel: 300 })).toBe(false);
    expect(matchesSelector("EXM 130", { minLevel: 100, maxLevel: 199 })).toBe(true);
    expect(matchesSelector("SYN 201", { minLevel: 100, maxLevel: 199 })).toBe(false);
    expect(
      matchesSelector("SYN 301", {
        subjects: ["SYN"],
        minLevel: 300,
        excludeCourses: ["SYN 301"],
      }),
    ).toBe(false);
  });
});

describe("findProgram", () => {
  const programs = [synthesisProgram("2025-26", 3), synthesisProgram("2026-27", 6)];

  test("matches both program id and entry calendar year without silent fallback", () => {
    expect(findProgram(programs, "example/bsc-synthesis", "2025-26")?.calendarYear).toBe("2025-26");
    expect(findProgram(programs, "example/bsc-synthesis", "2026-27")?.calendarYear).toBe("2026-27");
    expect(findProgram(programs, "example/bsc-synthesis", "2024-25")).toBeNull();
  });
});

describe("evaluateProgram", () => {
  test("returns a manual result when the requested entry year is missing", () => {
    const result = evaluateProgram(null, makePlan(["SYN 101"]), catalogue, {
      id: "example/bsc-synthesis",
      entryYear: "2024-25",
    });

    expect(result.program).toBeNull();
    expect(result.state).toBe("manual");
    expect(result.summary).toContain("2024-25");
    expect(result.groups).toEqual([]);
  });

  test("evaluates required courses, unit filters, caps, total units, and manual checks", () => {
    const prog26 = synthesisProgram("2026-27", 6);
    const plan = makePlan(["SYN 101", "SYN 201", "EXM 130", "SYN 301"]);
    const result = evaluateProgram(prog26, plan, catalogue);

    expect(result.state).toBe("notMet");
    expect(result.totalUnits).toEqual({ earned: 12, required: 24 });
    expect(result.groups.find((g) => g.id === "foundation")).toMatchObject({
      state: "notMet",
      courses: ["SYN 101", "SYN 201"],
      missingCourses: ["SYN 202"],
    });
    expect(result.groups.find((g) => g.id === "examples")).toMatchObject({
      state: "met",
      unitsEarned: 3,
      unitsRequired: 3,
      courses: ["EXM 130"],
    });
    expect(result.groups.find((g) => g.id === "senior")).toMatchObject({
      state: "notMet",
      unitsEarned: 3,
      unitsRequired: 6,
      courses: ["SYN 301"],
    });
    expect(result.groups.find((g) => g.id === "junior-cap")).toMatchObject({
      state: "met",
      unitsEarned: 6,
      unitsRequired: 6,
    });
    expect(result.groups.find((g) => g.id === "standing")?.state).toBe("manual");
  });

  test("evaluates the same plan differently across entry calendar years", () => {
    const plan = makePlan([
      "SYN 101",
      "SYN 201",
      "SYN 202",
      "EXM 130",
      "SYN 301",
      "SYN 210",
      "SYN 330",
    ]);
    const prog25 = synthesisProgram("2025-26", 3);
    const prog26 = synthesisProgram("2026-27", 6);

    const res25 = evaluateProgram(prog25, plan, catalogue);
    const res26 = evaluateProgram(prog26, plan, catalogue);

    // 2025-26 needs 21 total units and 3 senior units: every automated group is covered, only manual remains.
    expect(res25.totalUnits).toEqual({ earned: 21, required: 21 });
    expect(res25.state).toBe("manual");
    // 2026-27 needs 24 total units, so 21 units is still short.
    expect(res26.totalUnits).toEqual({ earned: 21, required: 24 });
    expect(res26.state).toBe("notMet");
  });

  test("flags when a cap group is exceeded", () => {
    const prog = synthesisProgram("2026-27", 6);
    const plan = makePlan(["SYN 101", "EXM 130", "EXM 135"]); // 9 junior units > cap of 6
    const result = evaluateProgram(prog, plan, catalogue);

    expect(result.groups.find((g) => g.id === "junior-cap")).toMatchObject({
      state: "notMet",
      unitsEarned: 9,
      unitsRequired: 6,
    });
  });

  test("exclusive allocation backtracks instead of misreporting a valid plan", () => {
    const prog: Program = {
      id: "example/backtrack",
      title: "Backtrack Check",
      calendarYear: "2026-27",
      officialUrl: "https://calendar.example.edu/2026-27/programs/backtrack",
      wording: "Two overlapping exclusive groups",
      allocation: "exclusive",
      groups: [
        // Broad group comes first; greedy could steal SYN 301 and starve the narrow group.
        {
          kind: "units",
          id: "broad",
          label: "Broad senior",
          minUnits: 3,
          from: { courses: ["SYN 301", "SYN 340"] },
        },
        {
          kind: "units",
          id: "narrow",
          label: "Specific senior",
          minUnits: 3,
          from: { courses: ["SYN 301"] },
        },
      ],
    };

    const result = evaluateProgram(prog, makePlan(["SYN 301", "SYN 340"]), catalogue);
    expect(result.state).toBe("met");
    expect(result.groups.find((g) => g.id === "broad")).toMatchObject({
      state: "met",
      courses: ["SYN 340"],
    });
    expect(result.groups.find((g) => g.id === "narrow")).toMatchObject({
      state: "met",
      courses: ["SYN 301"],
    });
  });

  test("shared allocation lets one course satisfy multiple groups", () => {
    const prog: Program = {
      id: "example/shared",
      title: "Shared Check",
      calendarYear: "2026-27",
      officialUrl: "https://calendar.example.edu/2026-27/programs/shared",
      wording: "Shared groups",
      allocation: "shared",
      groups: [
        { kind: "all", id: "req", label: "Required", courses: ["SYN 301"] },
        {
          kind: "units",
          id: "senior",
          label: "Senior units",
          minUnits: 3,
          from: { subjects: ["SYN"], minLevel: 300 },
        },
      ],
    };

    const result = evaluateProgram(prog, makePlan(["SYN 301"]), catalogue);
    expect(result.state).toBe("met");
    expect(result.groups.find((g) => g.id === "senior")?.courses).toEqual(["SYN 301"]);
  });

  test("credit exclusions prevent mutually excluded courses from both adding units", () => {
    const prog: Program = {
      id: "example/exclusions",
      title: "Exclusion Check",
      calendarYear: "2026-27",
      officialUrl: "https://calendar.example.edu/2026-27/programs/exclusions",
      wording: "Exclusion test",
      totalUnits: 6,
      allocation: "exclusive",
      groups: [
        {
          kind: "units",
          id: "any-syn",
          label: "SYN units",
          minUnits: 6,
          from: { subjects: ["SYN"] },
        },
      ],
    };

    // SYN 340 excludes SYN 210, so taking both only adds 3 credits, not 6.
    const result = evaluateProgram(prog, makePlan(["SYN 210", "SYN 340"]), catalogue);
    expect(result.excludedDuplicates).toEqual([{ course: "SYN 340", excludedBy: "SYN 210" }]);
    expect(result.totalUnits).toEqual({ earned: 3, required: 6 });
    expect(result.groups[0]).toMatchObject({ state: "notMet", unitsEarned: 3 });
    expect(result.state).toBe("notMet");
  });

  test("tracks courses missing from the loaded catalogue without fabricating credits", () => {
    const prog: Program = {
      id: "example/unknown",
      title: "Unknown Course Check",
      calendarYear: "2026-27",
      officialUrl: "https://calendar.example.edu/2026-27/programs/unknown",
      wording: "Unknown test",
      allocation: "exclusive",
      groups: [{ kind: "all", id: "core", label: "Core", courses: ["SYN 101"] }],
    };

    const result = evaluateProgram(prog, makePlan(["SYN 101", "OLD 999"]), catalogue);
    expect(result.unknownCourses).toEqual(["OLD 999"]);
    expect(result.state).toBe("manual");
  });

  test("evaluates each group independently even when group IDs collide", () => {
    const exclusiveProg: Program = {
      id: "example/dup-ids-exclusive",
      title: "Duplicate Group IDs (Exclusive)",
      calendarYear: "2026-27",
      officialUrl: "https://calendar.example.edu/2026-27/programs/dup-exclusive",
      wording: "Duplicate IDs",
      allocation: "exclusive",
      groups: [
        { kind: "all", id: "core", label: "Missing Core", courses: ["SYN 201"] },
        { kind: "all", id: "core", label: "Satisfied Core", courses: ["SYN 101"] },
        {
          kind: "units",
          id: "electives",
          label: "Missing Units",
          minUnits: 6,
          from: { courses: ["SYN 301", "SYN 302"] },
        },
        {
          kind: "units",
          id: "electives",
          label: "Satisfied Units",
          minUnits: 3,
          from: { courses: ["SYN 210"] },
        },
      ],
    };

    const exclusiveResult = evaluateProgram(
      exclusiveProg,
      makePlan(["SYN 101", "SYN 210"]),
      catalogue,
    );
    expect(exclusiveResult.state).toBe("notMet");
    expect(exclusiveResult.groups.map((g) => ({ label: g.label, state: g.state }))).toEqual([
      { label: "Missing Core", state: "notMet" },
      { label: "Satisfied Core", state: "met" },
      { label: "Missing Units", state: "notMet" },
      { label: "Satisfied Units", state: "met" },
    ]);
    expect(exclusiveResult.groups[0]?.missingCourses).toEqual(["SYN 201"]);
    expect(exclusiveResult.groups[2]?.unitsEarned).toBe(0);
    expect(exclusiveResult.groups[3]?.unitsEarned).toBe(3);

    const sharedProg: Program = {
      ...exclusiveProg,
      id: "example/dup-ids-shared",
      allocation: "shared",
    };
    const sharedResult = evaluateProgram(sharedProg, makePlan(["SYN 101", "SYN 210"]), catalogue);
    expect(sharedResult.state).toBe("notMet");
    expect(sharedResult.groups.map((g) => ({ label: g.label, state: g.state }))).toEqual([
      { label: "Missing Core", state: "notMet" },
      { label: "Satisfied Core", state: "met" },
      { label: "Missing Units", state: "notMet" },
      { label: "Satisfied Units", state: "met" },
    ]);
  });
});
