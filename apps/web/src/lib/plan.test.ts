import { emptyPlan, type Plan } from "@coursewise/core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  loadPlan,
  PLAN_STORAGE_ERROR,
  type PlanChangeDetail,
  planChangedEvent,
  planKey,
  resetPlanMemory,
  savePlan,
} from "./plan.ts";

const samplePlan: Plan = {
  version: 3,
  calendarYear: "2026-27",
  terms: [{ term: { season: "Fall", year: 2026 }, status: "planned", courses: ["SYN 101"] }],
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

describe("plan storage fallback", () => {
  let target: EventTarget;

  beforeEach(() => {
    resetPlanMemory();
    target = new EventTarget();
    vi.stubGlobal("dispatchEvent", (event: Event) => target.dispatchEvent(event));
    vi.stubGlobal("addEventListener", target.addEventListener.bind(target));
    vi.stubGlobal("removeEventListener", target.removeEventListener.bind(target));
  });

  afterEach(() => {
    resetPlanMemory();
    vi.unstubAllGlobals();
  });

  test("persists to localStorage and dispatches plan-changed with no error when storage works", () => {
    const storage = createMemoryStorage();
    vi.stubGlobal("localStorage", storage);

    const received: PlanChangeDetail[] = [];
    target.addEventListener(planChangedEvent, (event) => {
      received.push((event as CustomEvent<PlanChangeDetail>).detail);
    });

    const outcome = savePlan(samplePlan);

    expect(outcome).toEqual({ saved: true, storageError: null });
    expect(storage.setItem).toHaveBeenCalledWith(planKey, JSON.stringify(samplePlan));
    expect(received).toEqual([{ plan: samplePlan, storageError: null }]);
    expect(loadPlan("2026-27")).toEqual(samplePlan);
  });

  test.each([
    ["QuotaExceededError", new DOMException("Quota exceeded", "QuotaExceededError")],
    ["SecurityError", new DOMException("Storage blocked", "SecurityError")],
  ])(
    "catches %s, retains the updated plan in memory, and notifies islands with storageError",
    (_name, error) => {
      const storage = createMemoryStorage();
      storage.setItem.mockImplementation(() => {
        throw error;
      });
      vi.stubGlobal("localStorage", storage);

      const received: PlanChangeDetail[] = [];
      target.addEventListener(planChangedEvent, (event) => {
        received.push((event as CustomEvent<PlanChangeDetail>).detail);
      });

      const outcome = savePlan(samplePlan);

      expect(outcome).toEqual({ saved: false, storageError: PLAN_STORAGE_ERROR });
      expect(received).toEqual([{ plan: samplePlan, storageError: PLAN_STORAGE_ERROR }]);
      // Subsequent reads in the same session still see the in-memory plan so edits and export work.
      expect(loadPlan("2026-27")).toEqual(samplePlan);
      // Different calendar years still fall back to an empty plan.
      expect(loadPlan("2025-26")).toEqual(emptyPlan("2025-26"));
    },
  );

  test("clears storageError and in-memory fallback when a subsequent save succeeds", () => {
    const storage = createMemoryStorage();
    storage.setItem.mockImplementationOnce(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    vi.stubGlobal("localStorage", storage);

    const first = savePlan(samplePlan);
    expect(first).toEqual({ saved: false, storageError: PLAN_STORAGE_ERROR });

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
    expect(JSON.parse(storage.getItem(planKey) ?? "null")).toEqual(updated);
    expect(loadPlan("2026-27")).toEqual(updated);
  });

  test("loadPlan returns an empty plan if localStorage.getItem throws", () => {
    const storage = createMemoryStorage();
    storage.getItem.mockImplementation(() => {
      throw new DOMException("Storage blocked", "SecurityError");
    });
    vi.stubGlobal("localStorage", storage);

    expect(loadPlan("2026-27")).toEqual(emptyPlan("2026-27"));
  });
});
