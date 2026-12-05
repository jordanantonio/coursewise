import type { Course, Section } from "@coursewise/core";
import fixtures from "@coursewise/ualberta/fixtures/sections.json" with { type: "json" };

import { courses, hasSyntheticCourses } from "./courses.ts";

// Real section data (git-ignored), if present. COURSEWISE_DATA=synthetic forces the fixtures.
const [local] = Object.values(
  import.meta.glob<Section[]>("../../../../integrations/ualberta/data/sections.json", {
    eager: true,
    import: "default",
  }),
);
const forceSynthetic =
  typeof process !== "undefined" && process.env?.COURSEWISE_DATA === "synthetic";
export function selectSections(
  catalogue: Course[],
  localData: Section[] | undefined,
  syntheticOnly: boolean,
): Section[] {
  if (localData && !syntheticOnly) return localData;
  return hasSyntheticCourses(catalogue) ? (fixtures as Section[]) : [];
}

export const sections = selectSections(courses, local, forceSynthetic);
