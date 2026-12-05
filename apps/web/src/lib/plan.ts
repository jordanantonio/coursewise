import { emptyPlan, migratePlan, type Plan } from "@coursewise/core";
import { useEffect, useState } from "react";

/** localStorage key holding the plan as JSON (a core `Plan`). The plan lives only in this browser. */
export const planKey = "coursewise:plan";
// Lets every island on a page (course page title tile and prerequisites) see a change at once.
export const planChangedEvent = "coursewise:plan-changed";

export const PLAN_STORAGE_ERROR =
  "Couldn't save your plan to browser storage. Your changes are kept for this session — export your plan to keep a copy.";

export const PLAN_STORAGE_MEMORY_PLAN_PAGE_ERROR =
  "Couldn't save your plan to browser storage. Your changes are kept only on this page until you leave or reload — export your plan on this page before leaving.";

export const PLAN_STORAGE_MEMORY_ERROR =
  "Couldn't save your plan to browser storage. Your changes are kept only on this page until you leave or reload.";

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

function isPlanPage(): boolean {
  try {
    return typeof location !== "undefined" && /^\/plan\/?$/.test(location.pathname);
  } catch {
    return false;
  }
}

function readStoredPlan(getStorage: () => Storage, calendarYear: string): Plan | null {
  try {
    const stored: unknown = JSON.parse(getStorage().getItem(planKey) ?? "null");
    const migrated = migratePlan(stored);
    if (migrated && migrated.calendarYear === calendarYear) return migrated;
  } catch {
    // Unreadable JSON or blocked storage: ignore and fall through.
  }
  return null;
}

function readSessionFallback(calendarYear: string): Plan | null {
  return readStoredPlan(() => sessionStorage, calendarYear);
}

// shortcut: a stored plan for another calendar year reads as empty and is replaced on the next
// change; fine while v1 has one calendar year, migrate (or keep one key per year) when a second arrives.
export function loadPlan(calendarYear: string): Plan {
  if (memoryPlan && memoryPlan.calendarYear === calendarYear) return memoryPlan;
  const sessionPlan = readSessionFallback(calendarYear);
  if (sessionPlan) return sessionPlan;
  const localPlan = readStoredPlan(() => localStorage, calendarYear);
  if (localPlan) return localPlan;
  return emptyPlan(calendarYear);
}

/**
 * Persists a plan to localStorage, falling back to sessionStorage (so edits survive full-page
 * navigation to /plan in the same session) and then to in-memory storage if all browser storage
 * rejects the write, and notifies all islands on the page via `coursewise:plan-changed`.
 */
export function savePlan(next: Plan): { saved: boolean; storageError: string | null } {
  const serialized = JSON.stringify(next);
  let storageError: string | null = null;
  try {
    localStorage.setItem(planKey, serialized);
    memoryPlan = null;
    memoryStorageError = null;
    try {
      sessionStorage.removeItem(planKey);
    } catch {
      // Ignore unavailable or blocked sessionStorage when clearing fallback.
    }
  } catch {
    memoryPlan = next;
    try {
      sessionStorage.setItem(planKey, serialized);
      memoryStorageError = PLAN_STORAGE_ERROR;
    } catch {
      memoryStorageError = isPlanPage()
        ? PLAN_STORAGE_MEMORY_PLAN_PAGE_ERROR
        : PLAN_STORAGE_MEMORY_ERROR;
    }
    storageError = memoryStorageError;
  }
  dispatchEvent(
    new CustomEvent<PlanChangeDetail>(planChangedEvent, {
      detail: { plan: next, storageError },
    }),
  );
  return { saved: storageError === null, storageError };
}

/**
 * Subscribes to plan updates for `calendarYear`, loading the current plan immediately and
 * keeping unsaved local fallbacks intact when cross-tab `storage` events arrive.
 */
export function subscribePlan(
  calendarYear: string,
  onUpdate: (detail: PlanChangeDetail) => void,
): () => void {
  const loadFromStorage = () => {
    const sessionPlan = readSessionFallback(calendarYear);
    if (!memoryPlan && sessionPlan) {
      memoryPlan = sessionPlan;
      memoryStorageError = PLAN_STORAGE_ERROR;
    }
    const hasMemoryForYear = memoryPlan !== null && memoryPlan.calendarYear === calendarYear;
    onUpdate({
      plan: loadPlan(calendarYear),
      storageError: hasMemoryForYear ? memoryStorageError : null,
    });
  };
  const onChanged = (event: Event) => {
    const detail = (event as CustomEvent<PlanChangeDetail | undefined>).detail;
    if (detail?.plan && detail.plan.calendarYear === calendarYear) {
      onUpdate(detail);
      return;
    }
    loadFromStorage();
  };
  const onStorage = (event: Event) => {
    if ("key" in event && event.key !== null && event.key !== planKey) return;
    if (
      (memoryPlan !== null && memoryPlan.calendarYear === calendarYear) ||
      readSessionFallback(calendarYear) !== null
    ) {
      return;
    }
    loadFromStorage();
  };
  loadFromStorage();
  addEventListener(planChangedEvent, onChanged);
  addEventListener("storage", onStorage);
  return () => {
    removeEventListener(planChangedEvent, onChanged);
    removeEventListener("storage", onStorage);
  };
}

/**
 * The student's plan, or null until it has been read (on the server and before hydration),
 * so pages render no plan results rather than wrong ones. `save` stores a new plan;
 * `storageError` is set if browser storage rejected the last save.
 */
export function usePlan(calendarYear: string) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  useEffect(
    () =>
      subscribePlan(calendarYear, (detail) => {
        setPlan(detail.plan);
        setStorageError(detail.storageError);
      }),
    [calendarYear],
  );
  const save = (next: Plan) => {
    savePlan(next);
  };
  return [plan, save, storageError] as const;
}
