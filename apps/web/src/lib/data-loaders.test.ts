import type { Course, CourseReview } from "@coursewise/core";
import fixtures from "@coursewise/ualberta/fixtures/courses.json" with { type: "json" };
import programs from "@coursewise/ualberta/fixtures/programs.json" with { type: "json" };
import reviews from "@coursewise/ualberta/fixtures/reviews.json" with { type: "json" };
import sections from "@coursewise/ualberta/fixtures/sections.json" with { type: "json" };
import { expect, test } from "vitest";
import { selectPrograms } from "./programs.ts";
import { selectReviews } from "./reviews.ts";
import { selectSections } from "./sections.ts";

const synthetic = fixtures as Course[];
const real = [
  {
    ...synthetic[0],
    officialUrls: {
      catalogue: "https://catalogue.test/course",
      calendar: "https://calendar.test/course",
    },
  },
] as Course[];

test("real courses without local programs or sections have neither", () => {
  expect(selectPrograms(real, undefined, false)).toEqual([]);
  expect(selectSections(real, undefined, false)).toEqual([]);
});

test("synthetic courses fall back to fixtures and respect forced demo mode", () => {
  expect(selectPrograms(synthetic, undefined, false)).toEqual(programs);
  expect(selectSections(synthetic, undefined, false)).toEqual(sections);
  expect(selectPrograms(synthetic, [], false)).toEqual(programs);
  expect(selectSections(synthetic, [], false)).toEqual(sections);
  expect(selectPrograms(synthetic, [], true)).toEqual(programs);
  expect(selectSections(synthetic, [], true)).toEqual(sections);
});

test("reviews follow the course catalogue and forced demo mode", () => {
  const local = (reviews as CourseReview[]).slice(0, 1);
  const demo = { reviews, isSyntheticReviews: true };
  expect(selectReviews(synthetic, local, false)).toEqual(demo);
  expect(selectReviews(real, local, true)).toEqual(demo);
  expect(selectReviews(real, local, false)).toEqual({ reviews: local, isSyntheticReviews: false });
  expect(selectReviews(real, undefined, false)).toEqual({ reviews: [], isSyntheticReviews: false });
});
