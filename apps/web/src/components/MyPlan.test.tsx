import { type Plan, planFile } from "@coursewise/core";
import { afterEach, describe, expect, test, vi } from "vitest";
import { downloadPlanFile, PLAN_FILE_READ_ERROR, readSelectedPlanFile } from "./MyPlan.tsx";

const samplePlan: Plan = {
  version: 3,
  calendarYear: "2026-27",
  terms: [{ term: { season: "Fall", year: 2026 }, status: "planned", courses: ["SYN 101"] }],
};

describe("MyPlan file export and import helpers", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  test("downloadPlanFile defers URL.revokeObjectURL instead of revoking synchronously", () => {
    vi.useFakeTimers();
    const click = vi.fn();
    const link = { href: "", download: "", click };
    vi.stubGlobal("document", {
      createElement: vi.fn(() => link),
    });
    const createObjectURL = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:coursewise-plan");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    downloadPlanFile(samplePlan);

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(link.href).toBe("blob:coursewise-plan");
    expect(link.download).toBe("coursewise-plan-2026-27.json");
    expect(click).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).not.toHaveBeenCalled();

    vi.advanceTimersByTime(999);
    expect(revokeObjectURL).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:coursewise-plan");
  });

  test("readSelectedPlanFile returns a clear error when file.text() rejects", async () => {
    const unreadable = {
      text: vi
        .fn()
        .mockRejectedValue(new DOMException("File could not be read", "NotReadableError")),
    };

    const result = await readSelectedPlanFile(unreadable, "2026-27");

    expect(result).toEqual({ error: PLAN_FILE_READ_ERROR });
  });

  test("readSelectedPlanFile parses a valid exported plan file", async () => {
    const file = {
      text: vi.fn().mockResolvedValue(planFile(samplePlan)),
    };

    const result = await readSelectedPlanFile(file, "2026-27");

    expect(result).toEqual({ plan: samplePlan });
  });
});
