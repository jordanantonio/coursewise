import type { Course } from "@coursewise/core";
import fixtures from "@coursewise/ualberta/fixtures/courses.json" with { type: "json" };
import { describe, expect, test } from "vitest";
import { hasSyntheticCourses } from "./courses.ts";

const course = (catalogue: string): Course => ({
  code: "ABC 101",
  title: "A course",
  credits: 3,
  offered: ["Fall"],
  calendarYear: "2026-27",
  prerequisiteWording: null,
  rule: null,
  officialUrls: { catalogue, calendar: catalogue },
});

const real = course("https://apps.ualberta.ca/catalogue/course/abc/101");
const synthetic = course("https://catalogue.example.edu/courses/syn-101");

describe("hasSyntheticCourses", () => {
  // Not `courses`: that is real data when a contributor has run the fetch locally.
  test("the synthetic fixtures are synthetic", () => {
    expect(hasSyntheticCourses(fixtures as Course[])).toBe(true);
  });

  test("real courses only are not synthetic", () => {
    expect(hasSyntheticCourses([real])).toBe(false);
  });

  test("one synthetic course among real ones counts", () => {
    expect(hasSyntheticCourses([real, synthetic])).toBe(true);
  });
});
