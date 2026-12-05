import type { Course, PrereqRule } from "@coursewise/core";
import fixtures from "@coursewise/ualberta/fixtures/courses.json" with { type: "json" };
import { describe, expect, test } from "vitest";
import { coursesUnlockedBy } from "./unlocks.ts";

const makeCourse = (code: string, rule: PrereqRule | null): Course => ({
  code,
  title: `${code} Title`,
  credits: 3,
  offered: ["Fall"],
  calendarYear: "2026-27",
  prerequisiteWording: null,
  rule,
  officialUrls: {
    catalogue: `https://catalogue.example.edu/courses/${code.toLowerCase().replaceAll(" ", "-")}`,
    calendar: `https://calendar.example.edu/2026-27/${code.toLowerCase().replaceAll(" ", "-")}`,
  },
});

describe("coursesUnlockedBy", () => {
  test("matches direct prerequisites", () => {
    const courses = [
      makeCourse("SYN 101", null),
      makeCourse("SYN 201", { kind: "course", code: "SYN 101" }),
      makeCourse("SYN 202", { kind: "course", code: "EXM 130" }),
    ];

    expect(coursesUnlockedBy(courses, "SYN 101").map((c) => c.code)).toEqual(["SYN 201"]);
  });

  test("walks nested all and oneOf rules", () => {
    const courses = [
      makeCourse("SYN 101", null),
      makeCourse("SYN 301", {
        kind: "all",
        of: [
          { kind: "course", code: "SYN 201" },
          {
            kind: "oneOf",
            of: [
              { kind: "course", code: "EXM 130" },
              {
                kind: "all",
                of: [{ kind: "course", code: "SYN 101" }],
              },
            ],
          },
        ],
      }),
    ];

    expect(coursesUnlockedBy(courses, "SYN 101").map((c) => c.code)).toEqual(["SYN 301"]);
    expect(coursesUnlockedBy(courses, "EXM 130").map((c) => c.code)).toEqual(["SYN 301"]);
  });

  test("matches course rules with minGrade and concurrent", () => {
    const courses = [
      makeCourse("SYN 101", null),
      makeCourse("SYN 201", { kind: "course", code: "SYN 101", minGrade: "C-" }),
      makeCourse("SYN 205", { kind: "course", code: "SYN 101", concurrent: true }),
    ];

    expect(coursesUnlockedBy(courses, "SYN 101").map((c) => c.code)).toEqual([
      "SYN 201",
      "SYN 205",
    ]);
  });

  test("does not treat credit exclusions as unlocks", () => {
    const courses = [
      makeCourse("SYN 210", null),
      makeCourse("SYN 340", {
        kind: "all",
        of: [
          { kind: "course", code: "SYN 202", minGrade: "B" },
          { kind: "exclusion", codes: ["SYN 340", "SYN 210"] },
        ],
      }),
      makeCourse("SYN 345", { kind: "exclusion", codes: ["SYN 345", "SYN 210"] }),
    ];

    expect(coursesUnlockedBy(courses, "SYN 210")).toEqual([]);
    expect(coursesUnlockedBy(courses, "SYN 202").map((c) => c.code)).toEqual(["SYN 340"]);
  });

  test("ignores null rules, manual rules, and self-references", () => {
    const courses = [
      makeCourse("SYN 101", { kind: "course", code: "SYN 101" }),
      makeCourse("SYN 330", {
        kind: "all",
        of: [{ kind: "manual", text: "Consent of the department" }],
      }),
      makeCourse("SYN 399", null),
    ];

    expect(coursesUnlockedBy(courses, "SYN 101")).toEqual([]);
  });

  test("sorts results deterministically by course code", () => {
    const courses = [
      makeCourse("SYN 310", { kind: "course", code: "SYN 101" }),
      makeCourse("EXM 200", { kind: "course", code: "SYN 101" }),
      makeCourse("SYN 201", { kind: "course", code: "SYN 101" }),
      makeCourse("SYN 202", { kind: "course", code: "SYN 101" }),
    ];

    expect(coursesUnlockedBy(courses, "SYN 101").map((c) => c.code)).toEqual([
      "EXM 200",
      "SYN 201",
      "SYN 202",
      "SYN 310",
    ]);
  });

  test("matches expected synthetic fixtures for SYN 101, SYN 210, and SYN 399", () => {
    const synthetic = fixtures as Course[];
    expect(coursesUnlockedBy(synthetic, "SYN 101").map((c) => c.code)).toEqual([
      "SYN 201",
      "SYN 202",
      "SYN 210",
    ]);
    expect(coursesUnlockedBy(synthetic, "SYN 210")).toEqual([]);
    expect(coursesUnlockedBy(synthetic, "SYN 399")).toEqual([]);
  });
});
