import {
  type Course,
  type Program,
  validateCourseRecord,
  validateProgramRecord,
} from "@coursewise/core";
import { useEffect, useState } from "react";

export const contributionsKey = "coursewise:contributions:v1";
export const contributionsChangedEvent = "coursewise:contributions-changed";

export interface LocalContributions {
  programs: Program[];
  courses: Course[];
}

export function emptyContributions(): LocalContributions {
  return { programs: [], courses: [] };
}

function sanitizeContributions(raw: unknown): LocalContributions {
  if (typeof raw !== "object" || raw === null) return emptyContributions();
  const obj = raw as { programs?: unknown; courses?: unknown };
  const programs: Program[] = [];
  if (Array.isArray(obj.programs)) {
    for (const item of obj.programs) {
      const checked = validateProgramRecord(item);
      if (checked.ok) programs.push(checked.value);
    }
  }
  const courses: Course[] = [];
  if (Array.isArray(obj.courses)) {
    for (const item of obj.courses) {
      const checked = validateCourseRecord(item);
      if (checked.ok) courses.push(checked.value);
    }
  }
  return { programs, courses };
}

export function loadLocalContributions(): LocalContributions {
  try {
    if (typeof localStorage === "undefined") return emptyContributions();
    const raw = localStorage.getItem(contributionsKey);
    if (!raw) return emptyContributions();
    return sanitizeContributions(JSON.parse(raw));
  } catch {
    return emptyContributions();
  }
}

export function saveLocalContributions(next: LocalContributions): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    localStorage.setItem(contributionsKey, JSON.stringify(next));
    dispatchEvent(new CustomEvent<LocalContributions>(contributionsChangedEvent, { detail: next }));
    return true;
  } catch {
    return false;
  }
}

export function upsertLocalPrograms(incoming: readonly Program[]): LocalContributions {
  const current = loadLocalContributions();
  const byKey = new Map<string, Program>();
  for (const p of current.programs) byKey.set(`${p.id}::${p.calendarYear}`, p);
  for (const p of incoming) byKey.set(`${p.id}::${p.calendarYear}`, p);
  const next: LocalContributions = {
    ...current,
    programs: [...byKey.values()].sort((a, b) =>
      `${a.title}::${b.calendarYear}`.localeCompare(`${b.title}::${a.calendarYear}`),
    ),
  };
  saveLocalContributions(next);
  return next;
}

export function removeLocalProgram(id: string, calendarYear: string): LocalContributions {
  const current = loadLocalContributions();
  const next: LocalContributions = {
    ...current,
    programs: current.programs.filter((p) => !(p.id === id && p.calendarYear === calendarYear)),
  };
  saveLocalContributions(next);
  return next;
}

export function upsertLocalCourses(incoming: readonly Course[]): LocalContributions {
  const current = loadLocalContributions();
  const byKey = new Map<string, Course>();
  for (const c of current.courses) byKey.set(`${c.code}::${c.calendarYear}`, c);
  for (const c of incoming) byKey.set(`${c.code}::${c.calendarYear}`, c);
  const next: LocalContributions = {
    ...current,
    courses: [...byKey.values()].sort((a, b) => a.code.localeCompare(b.code)),
  };
  saveLocalContributions(next);
  return next;
}

export function removeLocalCourse(code: string, calendarYear: string): LocalContributions {
  const current = loadLocalContributions();
  const next: LocalContributions = {
    ...current,
    courses: current.courses.filter((c) => !(c.code === code && c.calendarYear === calendarYear)),
  };
  saveLocalContributions(next);
  return next;
}

export function clearLocalContributions(): LocalContributions {
  const empty = emptyContributions();
  saveLocalContributions(empty);
  return empty;
}

/** Merges base programs with locally imported programs (local overrides matching id+year). */
export function mergePrograms(base: readonly Program[], local: readonly Program[]): Program[] {
  if (local.length === 0) return [...base];
  const byKey = new Map<string, Program>();
  for (const p of base) byKey.set(`${p.id}::${p.calendarYear}`, p);
  for (const p of local) byKey.set(`${p.id}::${p.calendarYear}`, p);
  return [...byKey.values()];
}

/** Merges base courses with locally imported course/prerequisite overrides (matching code+year). */
export function mergeCourses<
  T extends Pick<
    Course,
    "code" | "title" | "credits" | "offered" | "rule" | "prerequisiteWording" | "calendarYear"
  >,
>(base: readonly T[], local: readonly Course[]): T[] {
  if (local.length === 0) return [...base];
  const byKey = new Map<string, T>();
  for (const c of base) byKey.set(`${c.code}::${c.calendarYear}`, c);
  for (const c of local) {
    byKey.set(`${c.code}::${c.calendarYear}`, c as unknown as T);
  }
  return [...byKey.values()];
}

/** React hook that stays in sync with locally imported programs & course overrides. */
export function useLocalContributions(): LocalContributions {
  const [data, setData] = useState<LocalContributions>(emptyContributions);

  useEffect(() => {
    setData(loadLocalContributions());
    const onCustom = (event: Event) => {
      const custom = event as CustomEvent<LocalContributions>;
      setData(custom.detail ?? loadLocalContributions());
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === contributionsKey) {
        setData(loadLocalContributions());
      }
    };
    addEventListener(contributionsChangedEvent, onCustom);
    addEventListener("storage", onStorage);
    return () => {
      removeEventListener(contributionsChangedEvent, onCustom);
      removeEventListener("storage", onStorage);
    };
  }, []);

  return data;
}
