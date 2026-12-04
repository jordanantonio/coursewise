import type { Course, PrereqRule } from "./course.generated.ts";

/** One line under "Prerequisites", before any plan is checked. */
export interface RequirementLine {
  label: string;
  /** Why the student has to check this line themselves; null when it can be checked against a plan. */
  manual: string | null;
}

export const manualReason =
  "We can't check this automatically. Confirm it with the department or an advisor.";

/** Plain-language requirement lines for a course: one per top-level requirement. */
export function requirementLines(course: Pick<Course, "prerequisiteWording" | "rule">) {
  const { prerequisiteWording, rule } = course;
  if (rule === null) {
    if (prerequisiteWording === null) return [];
    return [
      {
        label: "Prerequisites in the official wording",
        manual: "We couldn't turn this wording into a rule. Read the official wording below.",
      },
    ];
  }
  const top = rule.kind === "all" ? rule.of : [rule];
  return top.map(
    (r): RequirementLine => ({
      label: describe(r),
      manual: r.kind === "manual" ? manualReason : null,
    }),
  );
}

function describe(rule: PrereqRule): string {
  switch (rule.kind) {
    case "course":
      return rule.minGrade ? `${rule.code} with a ${rule.minGrade} or better` : rule.code;
    case "manual":
      return rule.text;
    case "all":
    case "oneOf": {
      const parts = rule.of.map(describe);
      const [a, b] = parts;
      // Two simple parts read naturally inline; anything bigger becomes a "One of:" list.
      if (b !== undefined && parts.length === 2 && rule.of.every((r) => r.kind === "course")) {
        return `${a} ${rule.kind === "all" ? "and" : "or"} ${b}`;
      }
      if (parts.length === 1) return a ?? "";
      return `${rule.kind === "all" ? "All" : "One"} of: ${parts.join("; ")}`;
    }
  }
}
