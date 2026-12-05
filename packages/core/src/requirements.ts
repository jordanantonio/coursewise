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
      label: describe(r)
        .map((part) => (typeof part === "string" ? part : part.code))
        .join(""),
      manual: r.kind === "manual" ? manualReason : null,
    }),
  );
}

const sameTerm = ", earlier or in the same term";

export type RequirementPart = string | { code: string };

/** Label parts in the same order as requirementLines, retaining structured course references. */
export function requirementParts(rule: Course["rule"]): RequirementPart[][] {
  if (!rule) return [];
  return (rule.kind === "all" ? rule.of : [rule]).map((r) => describe(r));
}

function join(groups: RequirementPart[][], separator: string): RequirementPart[] {
  return groups.flatMap((group, index) => (index ? [separator, ...group] : group));
}

function describe(rule: PrereqRule, shareTerm = false): RequirementPart[] {
  switch (rule.kind) {
    case "course":
      return [
        { code: rule.code },
        ...(rule.minGrade ? [` with a ${rule.minGrade} or better`] : []),
        ...(rule.concurrent && !shareTerm ? [sameTerm] : []),
      ];
    case "exclusion":
      return [
        "No credit for both ",
        ...join(
          rule.codes.map((code) => [{ code }]),
          " and ",
        ),
      ];
    case "manual":
      return [rule.text];
    case "all":
    case "oneOf": {
      // Two simple parts read naturally inline; anything bigger becomes a "One of:" list.
      const [x, y] = rule.of;
      if (x?.kind === "course" && y?.kind === "course" && rule.of.length === 2) {
        // Two corequisites share one "earlier or in the same term".
        const both = Boolean(x.concurrent && y.concurrent);
        return [
          ...describe(x, both),
          rule.kind === "all" ? " and " : " or ",
          ...describe(y, both),
          ...(both ? [sameTerm] : []),
        ];
      }
      const groups = rule.of.map((r) => describe(r));
      if (groups.length === 1) return groups[0] ?? [];
      return [rule.kind === "all" ? "All of: " : "One of: ", ...join(groups, "; ")];
    }
  }
}
