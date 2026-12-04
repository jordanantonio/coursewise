import type { Course, PrereqRule } from "./course.generated.ts";

/** One line under "Prerequisites", before any plan is checked. */
export interface RequirementLine {
  label: string;
  /** Why the student has to check this line themselves; null when it can be checked against a plan. */
  manual: string | null;
}

export const manualReason =
  "We can't check this automatically. Check it against the official wording.";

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

const sameTerm = ", earlier or in the same term";

function describe(rule: PrereqRule): string {
  switch (rule.kind) {
    case "course": {
      const code = rule.minGrade ? `${rule.code} with a ${rule.minGrade} or better` : rule.code;
      return rule.concurrent ? code + sameTerm : code;
    }
    case "exclusion":
      return `No credit for both ${rule.codes.join(" and ")}`;
    case "manual":
      return rule.text;
    case "all":
    case "oneOf": {
      const parts = rule.of.map(describe);
      const [a, b] = parts;
      // Two simple parts read naturally inline; anything bigger becomes a "One of:" list.
      const [x, y] = rule.of;
      if (x?.kind === "course" && y?.kind === "course" && parts.length === 2) {
        // Two corequisites share one "earlier or in the same term".
        const both = x.concurrent && y.concurrent;
        const [p, q] = both ? [a, b].map((t) => t?.slice(0, -sameTerm.length)) : [a, b];
        return `${p} ${rule.kind === "all" ? "and" : "or"} ${q}${both ? sameTerm : ""}`;
      }
      if (parts.length === 1) return a ?? "";
      return `${rule.kind === "all" ? "All" : "One"} of: ${parts.join("; ")}`;
    }
  }
}
