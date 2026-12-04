import type { Course } from "@coursewise/core";
import fixtures from "@coursewise/ualberta/fixtures/courses.json" with { type: "json" };

// shortcut: synthetic fixtures only (validated in CI); real local data arrives with #14.
export const courses = fixtures as Course[];

/** True when any course is made up (synthetic fixtures link to *.example.edu), so pages must show the demo banner. */
export const hasSyntheticCourses = (list: Course[]) =>
  list.some((c) => new URL(c.officialUrls.catalogue).hostname.endsWith(".example.edu"));

/** URL segment for a course page: "SYN 301" -> "syn-301". */
export const courseSlug = (code: string) => code.toLowerCase().replaceAll(" ", "-");

/** "2026-27" -> "2026–27" */
export const calendarLabel = (year: string) => year.replace("-", "–");

const and = new Intl.ListFormat("en", { type: "conjunction" });

/** "3 credits · Offered Fall and Winter · 2026–27 calendar" */
export function courseFacts(course: Course) {
  return [
    `${course.credits} credits`,
    course.offered.length > 0 && `Offered ${and.format(course.offered)}`,
    `${calendarLabel(course.calendarYear)} calendar`,
  ]
    .filter(Boolean)
    .join(" · ");
}
