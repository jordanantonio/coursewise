import { emptyPlan, migratePlan, type Plan } from "@coursewise/core";
import { useEffect, useState } from "react";

/** localStorage key holding the plan as JSON (a core `Plan`). The plan lives only in this browser. */
export const planKey = "coursewise:plan";
// Lets every island on a page (course page title tile and prerequisites) see a change at once.
export const planChangedEvent = "coursewise:plan-changed";

export const PLAN_STORAGE_ERROR =
  "Couldn't save your plan to browser storage. Your changes are kept for this session — export your plan to keep a copy.";

export type PlanChangeDetail = {
  plan: Plan;
  storageError: string | null;
};

// In-memory fallback used only when browser storage rejects a write (e.g. QuotaExceededError or
// SecurityError), so edits stay intact across islands and can still be exported.
let memoryPlan: Plan | null = null;
let memoryStorageError: string | null = null;

/** Clears the in-memory fallback state (for tests). */
export function resetPlanMemory(): void {
  memoryPlan = null;
  memoryStorageError = null;
}

// shortcut: a stored plan for another calendar year reads as empty and is replaced on the next
// change; fine while v1 has one calendar year, migrate (or keep one key per year) when a second arrives.
export function loadPlan(calendarYear: string): Plan {
  if (memoryPlan && memoryPlan.calendarYear === calendarYear) return memoryPlan;
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(planKey) ?? "null");
    const migrated = migratePlan(stored);
    if (migrated && migrated.calendarYear === calendarYear) return migrated;
  } catch {
    // Unreadable JSON or blocked storage: start again rather than break the page.
  }
  return emptyPlan(calendarYear);
}

/**
 * Persists a plan to localStorage, falling back to in-memory storage if the browser rejects the
 * write, and notifies all islands on the page via `coursewise:plan-changed`.
 */
export function savePlan(next: Plan): { saved: boolean; storageError: string | null } {
  let storageError: string | null = null;
  try {
    localStorage.setItem(planKey, JSON.stringify(next));
    memoryPlan = null;
    memoryStorageError = null;
  } catch {
    memoryPlan = next;
    memoryStorageError = PLAN_STORAGE_ERROR;
    storageError = PLAN_STORAGE_ERROR;
  }
  dispatchEvent(
    new CustomEvent<PlanChangeDetail>(planChangedEvent, {
      detail: { plan: next, storageError },
    }),
  );
  return { saved: storageError === null, storageError };
}

/**
 * The student's plan, or null until it has been read (on the server and before hydration),
 * so pages render no plan results rather than wrong ones. `save` stores a new plan;
 * `storageError` is set if browser storage rejected the last save.
 */
export function usePlan(calendarYear: string) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  useEffect(() => {
    const loadFromStorage = () => {
      setPlan(loadPlan(calendarYear));
      setStorageError(memoryStorageError);
    };
    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent<PlanChangeDetail | undefined>).detail;
      if (detail?.plan && detail.plan.calendarYear === calendarYear) {
        setPlan(detail.plan);
        setStorageError(detail.storageError);
        return;
      }
      loadFromStorage();
    };
    const onStorage = (event: Event) => {
      if ("key" in event && event.key !== null && event.key !== planKey) return;
      memoryPlan = null;
      memoryStorageError = null;
      loadFromStorage();
    };
    loadFromStorage();
    addEventListener(planChangedEvent, onChanged);
    addEventListener("storage", onStorage);
    return () => {
      removeEventListener(planChangedEvent, onChanged);
      removeEventListener("storage", onStorage);
    };
  }, [calendarYear]);
  const save = (next: Plan) => {
    savePlan(next);
  };
  return [plan, save, storageError] as const;
}
