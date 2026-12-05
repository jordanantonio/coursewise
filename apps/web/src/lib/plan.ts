import { emptyPlan, migratePlan, type Plan } from "@coursewise/core";
import { useEffect, useState } from "react";

/** localStorage key holding the plan as JSON (a core `Plan`). The plan lives only in this browser. */
export const planKey = "coursewise:plan";
// Lets every island on a page (course page title tile and prerequisites) see a change at once.
const changed = "coursewise:plan-changed";

// shortcut: a stored plan for another calendar year reads as empty and is replaced on the next
// change; fine while v1 has one calendar year, migrate (or keep one key per year) when a second arrives.
function loadPlan(calendarYear: string): Plan {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(planKey) ?? "null");
    const migrated = migratePlan(stored);
    if (migrated && migrated.calendarYear === calendarYear) return migrated;
  } catch {
    // Unreadable JSON: start again rather than break the page.
  }
  return emptyPlan(calendarYear);
}

/**
 * The student's plan, or null until it has been read (on the server and before hydration),
 * so pages render no plan results rather than wrong ones. `save` stores a new plan.
 */
export function usePlan(calendarYear: string) {
  const [plan, setPlan] = useState<Plan | null>(null);
  useEffect(() => {
    const load = () => setPlan(loadPlan(calendarYear));
    load();
    addEventListener(changed, load);
    addEventListener("storage", load);
    return () => {
      removeEventListener(changed, load);
      removeEventListener("storage", load);
    };
  }, [calendarYear]);
  const save = (next: Plan) => {
    localStorage.setItem(planKey, JSON.stringify(next));
    dispatchEvent(new Event(changed));
  };
  return [plan, save] as const;
}
