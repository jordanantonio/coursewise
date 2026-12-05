import {
  buildCourseRoadmap,
  buildProgramRoadmap,
  type Course,
  type CourseReview,
  checkCourse,
  evaluateProgram,
  findConflicts,
  findProgram,
  generateTimetables,
  type Plan,
  type Program,
  type Section,
  searchCourses,
  summarize,
  summarizeCourseReviews,
} from "@coursewise/core";
import courseSchema from "@coursewise/core/course.schema.json" with { type: "json" };
import programSchema from "@coursewise/core/program.schema.json" with { type: "json" };
import reviewSchema from "@coursewise/core/review.schema.json" with { type: "json" };
import sectionSchema from "@coursewise/core/section.schema.json" with { type: "json" };
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, test } from "vitest";
import courseData from "./fixtures/courses.json" with { type: "json" };
import programData from "./fixtures/programs.json" with { type: "json" };
import reviewData from "./fixtures/reviews.json" with { type: "json" };
import sectionData from "./fixtures/sections.json" with { type: "json" };

// JSON imports widen literal unions, so cast once after the schema tests below prove the shape.
const courses = courseData as Course[];
const programs = programData as Program[];
const sections = sectionData as Section[];
const reviews = reviewData as CourseReview[];

const ajv = new Ajv2020({ allErrors: true });
const schemas = [
  ["course", courseSchema, courses],
  ["program", programSchema, programs],
  ["section", sectionSchema, sections],
  ["review", reviewSchema, reviews],
] as const;

// Example Polytechnic is fictional (ADR-0003, ADR-0008): synthetic codes and *.example.org URLs.
const syntheticCode = /^(MTH|CSC|ENG) \d{4}$/;
const isSyntheticUrl = (url: string) => new URL(url).hostname.endsWith(".example.org");

describe.each(schemas)("%s fixtures", (_, schema, records) => {
  const validate = ajv.compile(schema);
  test.each(records.map((r, i) => [i, r] as const))("record %i matches the schema", (_, r) => {
    expect(validate(r), JSON.stringify(validate.errors)).toBe(true);
  });
});

test("every fixture is synthetic", () => {
  for (const course of courses) {
    expect(course.code).toMatch(syntheticCode);
    expect(Object.values(course.officialUrls).every(isSyntheticUrl)).toBe(true);
  }
  for (const program of programs) {
    expect(program.id).toMatch(/^example-poly\//);
    expect(isSyntheticUrl(program.officialUrl)).toBe(true);
  }
  for (const section of sections) {
    expect(section.courseCode).toMatch(syntheticCode);
    expect(isSyntheticUrl(section.officialUrl)).toBe(true);
  }
  for (const review of reviews) {
    expect(review.courseCode).toMatch(syntheticCode);
    expect(review.moderationStatus).toBe("approved");
  }
});

describe("@coursewise/core works on a second university", () => {
  const plan: Plan = {
    version: 3,
    calendarYear: "2026-27",
    terms: [
      {
        term: { season: "Fall", year: 2026 },
        status: "taken",
        courses: ["MTH 1010", "CSC 1100", "ENG 1000"],
      },
      { term: { season: "Winter", year: 2027 }, status: "planned", courses: ["CSC 2200"] },
      {
        term: { season: "Winter", year: 2028 },
        status: "planned",
        courses: ["CSC 2400", "CSC 3900"],
      },
    ],
  };
  const course = (code: string) => courses.find((c) => c.code === code) as Course;

  test("searchCourses matches 4-digit codes, numbers and titles", () => {
    expect(searchCourses(courses, "csc2200").map((c) => c.code)).toEqual(["CSC 2200"]);
    expect(searchCourses(courses, "22").map((c) => c.code)).toEqual(["CSC 2200"]);
    expect(searchCourses(courses, "algorithm").map((c) => c.code)).toEqual(["CSC 2400"]);
  });

  test("checkCourse handles oneOf, minGrade, manual, exclusion and same-term rules", () => {
    const dataStructures = checkCourse(course("CSC 2200"), plan);
    expect(dataStructures.map((r) => r.state)).toEqual(["manual", "met"]);
    expect(summarize(dataStructures)).toBe("manual");
    expect(summarize(checkCourse(course("CSC 2400"), plan))).toBe("met");
    // CSC 2400 sits in the same term as CSC 3900, so it can't count as a prerequisite.
    expect(summarize(checkCourse(course("CSC 3900"), plan))).toBe("notMet");
    expect(summarize(checkCourse(course("CSC 1150"), plan))).toBe("notMet");
    expect(summarize(checkCourse(course("MTH 1010"), plan))).toBe("none");
  });

  test("evaluateProgram uses 4-digit levels and each entry year's own rules", () => {
    const current = evaluateProgram(
      findProgram(programs, "example-poly/bcs", "2026-27"),
      plan,
      courses,
    );
    expect(current.groups.find((g) => g.id === "upper-csc")?.state).toBe("met");
    expect(current.groups.find((g) => g.id === "first-year-cap")?.unitsEarned).toBe(9);
    expect(current.totalUnits).toEqual({ earned: 21, required: 24 });
    expect(current.state).toBe("notMet");

    const older = evaluateProgram(
      findProgram(programs, "example-poly/bcs", "2025-26"),
      plan,
      courses,
    );
    expect(older.groups.some((g) => g.id === "upper-csc")).toBe(false);
    expect(older.state).toBe("manual");

    const missing = findProgram(programs, "example-poly/bcs", "2024-25");
    expect(evaluateProgram(missing, plan, courses).state).toBe("manual");
  });

  test("generateTimetables avoids conflicts and keeps async sections", () => {
    const fall = { season: "Fall", year: 2026 } as const;
    const result = generateTimetables(
      ["MTH 1010", "CSC 1100", "ENG 1000", "CSC 3900"],
      fall,
      sections,
    );
    expect(result.missingCourses).toEqual(["CSC 3900"]);
    expect(result.options).toHaveLength(2);
    for (const option of result.options) {
      expect(findConflicts(option.sections)).toEqual([]);
      expect(option.sections.map((s) => s.id)).toContain("mth-1010-fall-2026-lec-a2");
      expect(option.sections.map((s) => s.id)).toContain("eng-1000-fall-2026-lec-x1");
    }
  });

  test("summarizeCourseReviews groups by instructor and term", () => {
    const summary = summarizeCourseReviews(reviews, "CSC 2200");
    expect(summary.totalCount).toBe(4);
    expect(summary.instructors.map((i) => i.instructor).sort()).toEqual([
      "Dr. Riley Okafor",
      "Prof. Sam Lindqvist",
    ]);
    expect(summary.terms).toHaveLength(2);
    const filtered = summarizeCourseReviews(reviews, "CSC 2200", {
      instructor: "Dr. Riley Okafor",
    });
    expect(filtered.totalCount).toBe(2);
  });

  test("buildCourseRoadmap and buildProgramRoadmap work with 4-digit codes", () => {
    const courseMap = buildCourseRoadmap("CSC 2400", courses, { plan });
    expect(courseMap.nodes.map((n) => n.code)).toContain("CSC 1100");
    expect(courseMap.nodes.map((n) => n.code)).toContain("CSC 2200");
    expect(courseMap.nodes.map((n) => n.code)).toContain("CSC 3900");

    const bcs = findProgram(programs, "example-poly/bcs", "2026-27") as Program;
    const programMap = buildProgramRoadmap(bcs, courses, { plan });
    expect(programMap.nodes.some((n) => n.code === "CSC 2400")).toBe(true);
    expect(programMap.edges.some((e) => e.from === "CSC 2200" && e.to === "CSC 2400")).toBe(true);
  });
});
