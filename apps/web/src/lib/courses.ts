import type { Course } from "@coursewise/core";
import fixtures from "@coursewise/ualberta/fixtures/courses.json" with { type: "json" };

export { calendarLabel, courseFacts, courseSlug, hasSyntheticCourses } from "./course-format.ts";

// Real data (git-ignored), if present: written by `uv run ualberta-fetch` or the R2 download
// (`pnpm fetch:data`), which both check each course against the schema. It isn't re-checked
// here, so a hand-edited file isn't validated. COURSEWISE_DATA=synthetic forces the fixtures.
const [local] = Object.values(
  import.meta.glob("../../../../integrations/ualberta/data/courses.json", {
    eager: true,
    import: "default",
  }),
);
const forceSynthetic =
  typeof process !== "undefined" && process.env?.COURSEWISE_DATA === "synthetic";

export const courses = (local && !forceSynthetic ? local : fixtures) as Course[];
