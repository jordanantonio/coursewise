import type { Course, Program } from "@coursewise/core";
import { beforeEach, describe, expect, it } from "vitest";
import {
  clearLocalContributions,
  loadLocalContributions,
  mergeCourses,
  mergePrograms,
  removeLocalCourse,
  removeLocalProgram,
  upsertLocalCourses,
  upsertLocalPrograms,
} from "./contributions.ts";

const storage = new Map<string, string>();
const mockLocalStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => {
    storage.set(key, value);
  },
  removeItem: (key: string) => {
    storage.delete(key);
  },
  clear: () => {
    storage.clear();
  },
};

const programA: Program = {
  id: "example/bsc-a",
  title: "BSc A",
  calendarYear: "2026-27",
  officialUrl: "https://calendar.example.edu/2026-27/bsc-a",
  wording: "BSc A Requirements",
  allocation: "exclusive",
  groups: [{ kind: "all", id: "core", label: "Core", courses: ["SYN 101"] }],
};

const courseA: Course = {
  code: "SYN 101",
  title: "Updated Synthesis",
  credits: 3,
  offered: ["Fall"],
  calendarYear: "2026-27",
  prerequisiteWording: null,
  rule: null,
  officialUrls: {
    catalogue: "https://catalogue.example.edu/syn/101",
    calendar: "https://calendar.example.edu/2026-27/syn-101",
  },
};

beforeEach(() => {
  storage.clear();
  Object.defineProperty(globalThis, "localStorage", {
    value: mockLocalStorage,
    configurable: true,
  });
  Object.defineProperty(globalThis, "dispatchEvent", {
    value: () => true,
    configurable: true,
  });
});

describe("local contributions storage", () => {
  it("upserts, loads, removes, and clears programs and courses", () => {
    upsertLocalPrograms([programA]);
    upsertLocalCourses([courseA]);

    const loaded = loadLocalContributions();
    expect(loaded.programs).toHaveLength(1);
    expect(loaded.courses).toHaveLength(1);

    removeLocalProgram("example/bsc-a", "2026-27");
    expect(loadLocalContributions().programs).toHaveLength(0);

    removeLocalCourse("SYN 101", "2026-27");
    expect(loadLocalContributions().courses).toHaveLength(0);

    upsertLocalPrograms([programA]);
    clearLocalContributions();
    expect(loadLocalContributions()).toEqual({ programs: [], courses: [] });
  });

  it("merges local overrides over base programs and courses by key", () => {
    const updatedProgram: Program = { ...programA, title: "BSc A (Updated)" };
    const mergedPrograms = mergePrograms([programA], [updatedProgram]);
    expect(mergedPrograms).toHaveLength(1);
    expect(mergedPrograms[0]?.title).toBe("BSc A (Updated)");

    const baseCourse: Course = { ...courseA, title: "Original Title" };
    const mergedCourses = mergeCourses([baseCourse], [courseA]);
    expect(mergedCourses).toHaveLength(1);
    expect(mergedCourses[0]?.title).toBe("Updated Synthesis");
  });
});
