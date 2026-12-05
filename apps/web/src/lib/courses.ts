import type { Course } from "@coursewise/core";
import fixtures from "@coursewise/ualberta/fixtures/courses.json" with { type: "json" };

// Real data (git-ignored), if present: written by `uv run ualberta-fetch` or the R2 download
// (`pnpm fetch:data`), which both check each course against the schema. It isn't re-checked
// here, so a hand-edited file isn't validated. COURSEWISE_DATA=synthetic forces the fixtures.
const [local] = Object.values(
  import.meta.glob("../../../../integrations/ualberta/data/courses.json", {
    eager: true,
    import: "default",
  }),
);
export const courses = (
  local && process.env.COURSEWISE_DATA !== "synthetic" ? local : fixtures
) as Course[];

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
    `${course.credits} ${course.credits === 1 ? "credit" : "credits"}`,
    course.offered.length > 0 && `Offered ${and.format(course.offered)}`,
    `${calendarLabel(course.calendarYear)} calendar`,
  ]
    .filter(Boolean)
    .join(" · ");
}
