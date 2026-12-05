import type { Course, PrereqRule } from "@coursewise/core";

function ruleRequiresCourse(rule: PrereqRule | null, code: string): boolean {
  if (rule === null) return false;
  switch (rule.kind) {
    case "course":
      return rule.code === code;
    case "all":
    case "oneOf":
      return rule.of.some((child) => ruleRequiresCourse(child, code));
    case "exclusion":
    case "manual":
      return false;
  }
}

/**
 * Courses whose prerequisite rule references `code` (excluding credit exclusions
 * and self-references), sorted deterministically by course code.
 */
export function coursesUnlockedBy(courses: readonly Course[], code: string): Course[] {
  return courses
    .filter((course) => course.code !== code && ruleRequiresCourse(course.rule, code))
    .sort((a, b) => a.code.localeCompare(b.code));
}
