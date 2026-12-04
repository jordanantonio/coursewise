import type { Course } from "@coursewise/core";
import { describe, expect, test } from "vitest";
import { courses, hasSyntheticCourses } from "./courses.ts";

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
  test("the site's current data is synthetic", () => {
    expect(hasSyntheticCourses(courses)).toBe(true);
  });

  test("real courses only are not synthetic", () => {
    expect(hasSyntheticCourses([real])).toBe(false);
  });

  test("one synthetic course among real ones counts", () => {
    expect(hasSyntheticCourses([real, synthetic])).toBe(true);
  });
});
