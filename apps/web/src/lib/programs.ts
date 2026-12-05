import type { Course, Program } from "@coursewise/core";
import fixtures from "@coursewise/ualberta/fixtures/programs.json" with { type: "json" };

import { courses, hasSyntheticCourses } from "./courses.ts";

// Real program data (git-ignored), if present. COURSEWISE_DATA=synthetic forces the fixtures.
const [local] = Object.values(
  import.meta.glob<Program[]>("../../../../integrations/ualberta/data/programs.json", {
    eager: true,
    import: "default",
  }),
);
const forceSynthetic =
  typeof process !== "undefined" && process.env?.COURSEWISE_DATA === "synthetic";
export function selectPrograms(
  catalogue: Course[],
  localData: Program[] | undefined,
  syntheticOnly: boolean,
): Program[] {
  if (localData && !syntheticOnly) return localData;
  return hasSyntheticCourses(catalogue) ? (fixtures as Program[]) : [];
}

export const programs = selectPrograms(courses, local, forceSynthetic);
