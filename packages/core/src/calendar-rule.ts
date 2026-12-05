import type { CalendarRule } from "./calendar-rule.generated.ts";
import { matchesSelector } from "./program.ts";

/** Earned, credit-bearing courses after the institution's repeat/exclusion policy is applied. */
export interface DegreeFacts {
  credits: ReadonlyMap<string, number>;
  cumulativeGpa?: number;
  residenceUnits?: number;
  conditions?: ReadonlyMap<string, boolean>;
  references?: ReadonlyMap<string, CalendarRule>;
}

type Outcome = "met" | "unmet" | "review" | "inapplicable";

/** Evaluate one reviewed requirement. Missing personal facts or policy evidence need review. */
export function evaluateCalendarRule(rule: CalendarRule, facts: DegreeFacts): Outcome {
  function check(node: CalendarRule, trail: Set<string>): Outcome {
    switch (node.kind) {
      case "heading":
      case "recommended":
        return "inapplicable";
      case "substitution":
      case "manual":
        return "review";
      case "course":
        return facts.credits.has(node.code) ? "met" : "unmet";
      case "gpa":
        return facts.cumulativeGpa === undefined
          ? "review"
          : facts.cumulativeGpa >= node.minimum
            ? "met"
            : "unmet";
      case "residency":
        return facts.residenceUnits === undefined
          ? "review"
          : facts.residenceUnits >= node.minUnits
            ? "met"
            : "unmet";
      case "total":
      case "units":
      case "cap": {
        let units = 0;
        for (const [code, credit] of facts.credits) {
          if (node.kind === "total" || matchesSelector(code, node.from)) units += credit;
        }
        const met =
          node.kind === "cap"
            ? units <= node.maxUnits
            : units >= (node.kind === "total" ? node.units : node.minUnits);
        return met ? "met" : "unmet";
      }
      case "reference": {
        const target = facts.references?.get(node.url);
        if (!target || trail.has(node.url)) return "review";
        return check(target, new Set([...trail, node.url]));
      }
      case "conditional": {
        const applies = facts.conditions?.get(node.condition);
        if (applies === undefined) return "review";
        return applies ? check({ kind: "all", children: node.children }, trail) : "inapplicable";
      }
      case "exclusive": {
        // Exact disjoint allocation for explicit course alternatives. Complex allocations
        // require review until a witness can be established.
        const groups = node.children.map((child) =>
          child.kind === "any" ? child.children : [child],
        );
        if (groups.some((group) => group.some((child) => child.kind !== "course"))) return "review";
        const owners = new Map<string, number>();
        function assign(index: number, seen: Set<string>): boolean {
          for (const option of groups[index] ?? []) {
            if (
              option.kind !== "course" ||
              seen.has(option.code) ||
              !facts.credits.has(option.code)
            )
              continue;
            seen.add(option.code);
            const owner = owners.get(option.code);
            if (owner === undefined || assign(owner, seen)) {
              owners.set(option.code, index);
              return true;
            }
          }
          return false;
        }
        return groups.every((_, index) => assign(index, new Set())) ? "met" : "unmet";
      }
      case "all":
      case "any":
      case "count": {
        const states = node.children
          .map((child) => check(child, trail))
          .filter((state) => state !== "inapplicable");
        if (!states.length) return "inapplicable";
        const required =
          node.kind === "all" ? states.length : node.kind === "any" ? 1 : node.minimum;
        const met = states.filter((s) => s === "met").length;
        if (met >= required) return "met";
        return met + states.filter((s) => s === "review").length >= required ? "review" : "unmet";
      }
    }
  }
  return check(rule, new Set());
}
