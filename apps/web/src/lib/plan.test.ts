import { emptyPlan, type Plan } from "@coursewise/core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  loadPlan,
  PLAN_STORAGE_ERROR,
  PLAN_STORAGE_MEMORY_ERROR,
  PLAN_STORAGE_MEMORY_PLAN_PAGE_ERROR,
  type PlanChangeDetail,
  planChangedEvent,
  planKey,
  resetPlanMemory,
  savePlan,
  subscribePlan,
} from "./plan.ts";

const samplePlan: Plan = {
  version: 3,
  calendarYear: "2026-27",
  terms: [{ term: { season: "Fall", year: 2026 }, status: "planned", courses: ["SYN 101"] }],
};

const otherTabPlan: Plan = {
  version: 3,
  calendarYear: "2026-27",
  terms: [{ term: { season: "Winter", year: 2027 }, status: "planned", courses: ["EXM 130"] }],
};

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: vi.fn((key: string) => store.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      store.set(key, value);
    }),
    removeItem: vi.fn((key: string) => {
      store.delete(key);
    }),
    clear: vi.fn(() => {
      store.clear();
    }),
  };
}

function dispatchStorageEvent(target: EventTarget, key: string | null) {
  const event = new Event("storage");
  Object.defineProperty(event, "key", { value: key });
  target.dispatchEvent(event);
}

describe("plan storage fallback", () => {
  let target: EventTarget;

  beforeEach(() => {
    resetPlanMemory();
    target = new EventTarget();
    vi.stubGlobal("dispatchEvent", (event: Event) => target.dispatchEvent(event));
    vi.stubGlobal("addEventListener", target.addEventListener.bind(target));
    vi.stubGlobal("removeEventListener", target.removeEventListener.bind(target));
    vi.stubGlobal("location", { pathname: "/courses/syn-101" });
  });

  afterEach(() => {
    resetPlanMemory();
    vi.unstubAllGlobals();
  });

  test("persists to localStorage and dispatches plan-changed with no error when storage works", () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    vi.stubGlobal("localStorage", local);
    vi.stubGlobal("sessionStorage", session);

    const received: PlanChangeDetail[] = [];
    target.addEventListener(planChangedEvent, (event) => {
      received.push((event as CustomEvent<PlanChangeDetail>).detail);
    });

    const outcome = savePlan(samplePlan);

    expect(outcome).toEqual({ saved: true, storageError: null });
    expect(local.setItem).toHaveBeenCalledWith(planKey, JSON.stringify(samplePlan));
    expect(session.removeItem).toHaveBeenCalledWith(planKey);
    expect(received).toEqual([{ plan: samplePlan, storageError: null }]);
    expect(loadPlan("2026-27")).toEqual(samplePlan);
  });

  test.each([
    ["QuotaExceededError", new DOMException("Quota exceeded", "QuotaExceededError")],
    ["SecurityError", new DOMException("Storage blocked", "SecurityError")],
  ])(
    "catches %s on localStorage, persists to sessionStorage across page loads, and notifies islands",
    (_name, error) => {
      const local = createMemoryStorage();
      local.setItem.mockImplementation(() => {
        throw error;
      });
      const session = createMemoryStorage();
      vi.stubGlobal("localStorage", local);
      vi.stubGlobal("sessionStorage", session);

      const received: PlanChangeDetail[] = [];
      target.addEventListener(planChangedEvent, (event) => {
        received.push((event as CustomEvent<PlanChangeDetail>).detail);
      });

      const outcome = savePlan(samplePlan);

      expect(outcome).toEqual({ saved: false, storageError: PLAN_STORAGE_ERROR });
      expect(session.setItem).toHaveBeenCalledWith(planKey, JSON.stringify(samplePlan));
      expect(received).toEqual([{ plan: samplePlan, storageError: PLAN_STORAGE_ERROR }]);
      expect(loadPlan("2026-27")).toEqual(samplePlan);
      expect(loadPlan("2025-26")).toEqual(emptyPlan("2025-26"));

      // Simulate a full-page anchor navigation to /plan where in-memory state resets.
      resetPlanMemory();
      vi.stubGlobal("location", { pathname: "/plan" });

      expect(loadPlan("2026-27")).toEqual(samplePlan);

      const snapshots: PlanChangeDetail[] = [];
      const unsubscribe = subscribePlan("2026-27", (detail) => {
        snapshots.push(detail);
      });
      unsubscribe();

      expect(snapshots).toEqual([{ plan: samplePlan, storageError: PLAN_STORAGE_ERROR }]);
    },
  );

  test("when both localStorage and sessionStorage fail, uses page-accurate memory-only warnings", () => {
    const local = createMemoryStorage();
    local.setItem.mockImplementation(() => {
      throw new DOMException("Storage blocked", "SecurityError");
    });
    const session = createMemoryStorage();
    session.setItem.mockImplementation(() => {
      throw new DOMException("Storage blocked", "SecurityError");
    });
    vi.stubGlobal("localStorage", local);
    vi.stubGlobal("sessionStorage", session);

    // On a non-/plan page, do not direct the student to export from /plan.
    vi.stubGlobal("location", { pathname: "/courses/syn-101" });
    const onCoursePage = savePlan(samplePlan);
    expect(onCoursePage).toEqual({ saved: false, storageError: PLAN_STORAGE_MEMORY_ERROR });
    expect(onCoursePage.storageError).not.toMatch(/export/i);
    expect(loadPlan("2026-27")).toEqual(samplePlan);

    // On /plan, tell the student they can export on this page before leaving.
    resetPlanMemory();
    vi.stubGlobal("location", { pathname: "/plan" });
    const onPlanPage = savePlan(samplePlan);
    expect(onPlanPage).toEqual({
      saved: false,
      storageError: PLAN_STORAGE_MEMORY_PLAN_PAGE_ERROR,
    });
    expect(onPlanPage.storageError).toMatch(/export your plan on this page/i);
    expect(loadPlan("2026-27")).toEqual(samplePlan);
  });

  test("clears storageError, in-memory fallback, and sessionStorage when a subsequent save succeeds", () => {
    const local = createMemoryStorage();
    local.setItem.mockImplementationOnce(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    const session = createMemoryStorage();
    vi.stubGlobal("localStorage", local);
    vi.stubGlobal("sessionStorage", session);

    const first = savePlan(samplePlan);
    expect(first).toEqual({ saved: false, storageError: PLAN_STORAGE_ERROR });
    expect(session.getItem(planKey)).toBe(JSON.stringify(samplePlan));

    const updated: Plan = {
      ...samplePlan,
      terms: [{ term: { season: "Fall", year: 2026 }, status: "planned", courses: ["SYN 201"] }],
    };
    const received: PlanChangeDetail[] = [];
    target.addEventListener(planChangedEvent, (event) => {
      received.push((event as CustomEvent<PlanChangeDetail>).detail);
    });

    const second = savePlan(updated);
    expect(second).toEqual({ saved: true, storageError: null });
    expect(received).toEqual([{ plan: updated, storageError: null }]);
    expect(JSON.parse(local.getItem(planKey) ?? "null")).toEqual(updated);
    expect(session.getItem(planKey)).toBeNull();
    expect(loadPlan("2026-27")).toEqual(updated);
  });

  test("cross-tab storage event reloads when no fallback is active, but preserves unsaved fallback", () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    local.setItem(planKey, JSON.stringify(samplePlan));
    vi.stubGlobal("localStorage", local);
    vi.stubGlobal("sessionStorage", session);

    const updates: PlanChangeDetail[] = [];
    const unsubscribe = subscribePlan("2026-27", (detail) => {
      updates.push(detail);
    });

    expect(updates).toEqual([{ plan: samplePlan, storageError: null }]);

    // Without an unsaved fallback, another tab's write reloads the plan.
    local.setItem(planKey, JSON.stringify(otherTabPlan));
    dispatchStorageEvent(target, planKey);
    expect(updates.at(-1)).toEqual({ plan: otherTabPlan, storageError: null });

    // Now fail a local save so the unsaved edit lives only in the fallback.
    local.setItem.mockImplementationOnce(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    const unsavedEdit: Plan = {
      ...otherTabPlan,
      terms: [{ term: { season: "Fall", year: 2026 }, status: "planned", courses: ["SYN 301"] }],
    };
    savePlan(unsavedEdit);
    expect(updates.at(-1)).toEqual({ plan: unsavedEdit, storageError: PLAN_STORAGE_ERROR });

    // A remote storage event from another tab must NOT clear the fallback or overwrite the edit.
    const countBeforeRemote = updates.length;
    dispatchStorageEvent(target, planKey);
    dispatchStorageEvent(target, null);
    expect(updates).toHaveLength(countBeforeRemote);
    expect(loadPlan("2026-27")).toEqual(unsavedEdit);

    // Once a local save succeeds again, remote storage events resume syncing.
    savePlan(unsavedEdit);
    expect(updates.at(-1)).toEqual({ plan: unsavedEdit, storageError: null });
    local.setItem(planKey, JSON.stringify(samplePlan));
    dispatchStorageEvent(target, planKey);
    expect(updates.at(-1)).toEqual({ plan: samplePlan, storageError: null });

    unsubscribe();
  });

  test("loadPlan returns an empty plan if both sessionStorage and localStorage throw", () => {
    const blocked = createMemoryStorage();
    blocked.getItem.mockImplementation(() => {
      throw new DOMException("Storage blocked", "SecurityError");
    });
    vi.stubGlobal("localStorage", blocked);
    vi.stubGlobal("sessionStorage", blocked);

    expect(loadPlan("2026-27")).toEqual(emptyPlan("2026-27"));
  });
});
