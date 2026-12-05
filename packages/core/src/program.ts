import type { Course, PrereqRule } from "./course.generated.ts";
import type { Plan, ResultState } from "./plan.ts";
import type {
  AllCoursesGroup,
  CapGroup,
  CourseSelector,
  ManualGroup,
  Program,
  RequirementGroup,
  UnitsGroup,
} from "./program.generated.ts";

export type ProgramCourse = Pick<Course, "code" | "credits" | "rule">;

export interface ExcludedDuplicate {
  course: string;
  excludedBy: string;
}

export interface ProgramGroupResult {
  id: string;
  label: string;
  kind: RequirementGroup["kind"];
  state: ResultState;
  detail: string;
  /** Planned courses allocated to (or counted by) this group. */
  courses: string[];
  /** Required courses still missing from the plan (for `all` groups). */
  missingCourses: string[];
  /** Units currently counted toward this group (for `units` and `cap` groups). */
  unitsEarned: number | null;
  /** Target or maximum units (for `units` and `cap` groups). */
  unitsRequired: number | null;
}

export interface ProgramProgress {
  program: Pick<Program, "id" | "title" | "calendarYear" | "officialUrl" | "wording"> | null;
  state: ResultState;
  summary: string;
  totalUnits: { earned: number; required: number } | null;
  excludedDuplicates: ExcludedDuplicate[];
  unknownCourses: string[];
  groups: ProgramGroupResult[];
}

const codePattern = /^(.+?)\s+(\d{3,4})[A-Z]?$/;

/** Subject prefix of a course code: "MA PH 251" -> "MA PH", "SYN 301" -> "SYN". */
export function courseSubject(code: string): string | null {
  return codePattern.exec(code.trim())?.[1] ?? null;
}

/** Numeric level of a course code: "SYN 301" -> 301, "CMPUT 400A" -> 400. */
export function courseLevel(code: string): number | null {
  const digits = codePattern.exec(code.trim())?.[2];
  return digits === undefined ? null : Number.parseInt(digits, 10);
}

/** True when a course code matches a program group's CourseSelector. */
export function matchesSelector(code: string, selector: CourseSelector): boolean {
  if (selector.excludeCourses?.includes(code)) return false;
  if (selector.courses && !selector.courses.includes(code)) return false;
  if (selector.subjects) {
    const subject = courseSubject(code);
    if (!subject || !selector.subjects.includes(subject)) return false;
  }
  if (selector.minLevel !== undefined || selector.maxLevel !== undefined) {
    const level = courseLevel(code);
    if (level === null) return false;
    if (selector.minLevel !== undefined && level < selector.minLevel) return false;
    if (selector.maxLevel !== undefined && level > selector.maxLevel) return false;
  }
  return true;
}

/** Exact lookup by program id and entry calendar year; never falls back to another year. */
export function findProgram(
  programs: readonly Program[],
  id: string,
  entryYear: string,
): Program | null {
  return programs.find((p) => p.id === id && p.calendarYear === entryYear) ?? null;
}

function collectExclusions(rule: PrereqRule | null, conflicts: Map<string, Set<string>>) {
  if (!rule) return;
  if (rule.kind === "exclusion") {
    for (const a of rule.codes) {
      let set = conflicts.get(a);
      if (!set) {
        set = new Set();
        conflicts.set(a, set);
      }
      for (const b of rule.codes) {
        if (b !== a) set.add(b);
      }
    }
    return;
  }
  if (rule.kind === "all" || rule.kind === "oneOf") {
    for (const child of rule.of) collectExclusions(child, conflicts);
  }
}

function resolveEligibleCourses(
  plan: Plan,
  courses: readonly ProgramCourse[],
): {
  eligible: ProgramCourse[];
  excludedDuplicates: ExcludedDuplicate[];
  unknownCourses: string[];
} {
  const byCode = new Map(courses.map((c) => [c.code, c]));
  const conflicts = new Map<string, Set<string>>();
  for (const c of courses) collectExclusions(c.rule, conflicts);

  const plannedCodes: string[] = [];
  const seen = new Set<string>();
  for (const term of plan.terms) {
    for (const code of term.courses) {
      if (!seen.has(code)) {
        seen.add(code);
        plannedCodes.push(code);
      }
    }
  }

  const eligible: ProgramCourse[] = [];
  const eligibleCodes = new Set<string>();
  const excludedDuplicates: ExcludedDuplicate[] = [];
  const unknownCourses: string[] = [];

  for (const code of plannedCodes) {
    const course = byCode.get(code);
    if (!course) {
      unknownCourses.push(code);
      continue;
    }
    const clash = [...(conflicts.get(code) ?? [])].find((other) => eligibleCodes.has(other));
    if (clash) {
      excludedDuplicates.push({ course: code, excludedBy: clash });
      continue;
    }
    eligible.push(course);
    eligibleCodes.add(code);
  }

  return { eligible, excludedDuplicates, unknownCourses };
}

/**
 * Allocates courses exclusively across `units` groups so a valid plan is not misreported by
 * greedy ordering. Maximizes satisfied groups first, then capped progress units.
 */
function allocateUnitsExclusive(groups: UnitsGroup[], pool: ProgramCourse[]): ProgramCourse[][] {
  const result: ProgramCourse[][] = groups.map(() => []);
  if (groups.length === 0 || pool.length === 0) return result;

  const fixed = groups.map((): ProgramCourse[] => []);
  const fixedEarned = groups.map(() => 0);
  const ambiguous: { course: ProgramCourse; candidates: number[] }[] = [];

  for (const course of pool) {
    const candidates: number[] = [];
    for (let i = 0; i < groups.length; i++) {
      const group = groups[i];
      if (group && matchesSelector(course.code, group.from)) candidates.push(i);
    }
    if (candidates.length === 1) {
      const idx = candidates[0] as number;
      fixed[idx]?.push(course);
      fixedEarned[idx] = (fixedEarned[idx] ?? 0) + course.credits;
    } else if (candidates.length > 1) {
      ambiguous.push({ course, candidates });
    }
  }

  // Sort ambiguous courses: fewest candidate groups first, then larger credits first.
  ambiguous.sort(
    (a, b) => a.candidates.length - b.candidates.length || b.course.credits - a.course.credits,
  );

  // Suffix upper bound of credits each group can still receive from ambiguous[pos..].
  const remainingCredits: number[][] = Array.from({ length: ambiguous.length + 1 }, () =>
    groups.map(() => 0),
  );
  for (let i = ambiguous.length - 1; i >= 0; i--) {
    const next = remainingCredits[i + 1] as number[];
    const curr = remainingCredits[i] as number[];
    for (let g = 0; g < groups.length; g++) curr[g] = next[g] ?? 0;
    const item = ambiguous[i];
    if (item) {
      for (const g of item.candidates) {
        curr[g] = (curr[g] ?? 0) + item.course.credits;
      }
    }
  }

  const earned = [...fixedEarned];
  const currentChoice = new Array<number>(ambiguous.length).fill(-1);
  let bestChoice = new Array<number>(ambiguous.length).fill(-1);
  let bestSatisfied = -1;
  let bestProgress = -1;
  let visited = 0;
  const maxStates = 20_000;

  const score = () => {
    let satisfied = 0;
    let progress = 0;
    for (let g = 0; g < groups.length; g++) {
      const req = groups[g]?.minUnits ?? 0;
      const got = earned[g] ?? 0;
      if (got >= req) satisfied++;
      progress += Math.min(got, req);
    }
    return { satisfied, progress };
  };

  const search = (pos: number) => {
    visited++;
    if (visited > maxStates) return;

    if (pos === ambiguous.length) {
      const { satisfied, progress } = score();
      if (satisfied > bestSatisfied || (satisfied === bestSatisfied && progress > bestProgress)) {
        bestSatisfied = satisfied;
        bestProgress = progress;
        bestChoice = [...currentChoice];
      }
      return;
    }

    // Upper bound pruning on satisfied groups and progress.
    const rem = remainingCredits[pos] as number[];
    let maxSatisfied = 0;
    let maxProgress = 0;
    for (let g = 0; g < groups.length; g++) {
      const req = groups[g]?.minUnits ?? 0;
      const pot = (earned[g] ?? 0) + (rem[g] ?? 0);
      if (pot >= req) maxSatisfied++;
      maxProgress += Math.min(pot, req);
    }
    if (
      maxSatisfied < bestSatisfied ||
      (maxSatisfied === bestSatisfied && maxProgress <= bestProgress)
    ) {
      return;
    }

    const item = ambiguous[pos];
    if (!item) return;

    // Prefer unsatisfied candidate groups first; if every candidate is already satisfied, no need to branch.
    const unsatisfied = item.candidates.filter(
      (g) => (earned[g] ?? 0) < (groups[g]?.minUnits ?? 0),
    );
    if (unsatisfied.length === 0) {
      currentChoice[pos] = -1;
      search(pos + 1);
      return;
    }

    // Order candidates by tightest slack (least surplus remaining) so solutions are found quickly.
    unsatisfied.sort((a, b) => {
      const slackA = (earned[a] ?? 0) + (rem[a] ?? 0) - (groups[a]?.minUnits ?? 0);
      const slackB = (earned[b] ?? 0) + (rem[b] ?? 0) - (groups[b]?.minUnits ?? 0);
      return slackA - slackB || a - b;
    });

    for (const g of unsatisfied) {
      currentChoice[pos] = g;
      earned[g] = (earned[g] ?? 0) + item.course.credits;
      search(pos + 1);
      earned[g] = (earned[g] ?? 0) - item.course.credits;
    }
  };

  search(0);

  for (let g = 0; g < groups.length; g++) {
    const assigned = [...(fixed[g] ?? [])];
    for (let i = 0; i < ambiguous.length; i++) {
      const item = ambiguous[i];
      if (bestChoice[i] === g && item) assigned.push(item.course);
    }
    result[g] = assigned;
  }
  return result;
}

function evaluateAllGroup(
  group: AllCoursesGroup,
  pool: ProgramCourse[],
  exclusive: boolean,
): { result: ProgramGroupResult; consumed: Set<string> } {
  const byCode = new Map(pool.map((c) => [c.code, c]));
  const matched: string[] = [];
  const missingCourses: string[] = [];
  const consumed = new Set<string>();

  for (const code of group.courses) {
    if (byCode.has(code)) {
      matched.push(code);
      if (exclusive) consumed.add(code);
    } else {
      missingCourses.push(code);
    }
  }

  const total = group.courses.length;
  const met = missingCourses.length === 0;
  const detail = met
    ? total === 1
      ? `${group.courses[0]} looks covered by your plan.`
      : `All ${total} required courses look covered by your plan.`
    : `${matched.length} of ${total} required courses in your plan. Still missing: ${missingCourses.join(", ")}.`;

  return {
    result: {
      id: group.id,
      label: group.label,
      kind: "all",
      state: met ? "met" : "notMet",
      detail,
      courses: matched,
      missingCourses,
      unitsEarned: null,
      unitsRequired: null,
    },
    consumed,
  };
}

function evaluateUnitsGroup(group: UnitsGroup, assigned: ProgramCourse[]): ProgramGroupResult {
  const unitsEarned = assigned.reduce((sum, c) => sum + c.credits, 0);
  const met = unitsEarned >= group.minUnits;
  const remaining = Math.max(0, group.minUnits - unitsEarned);
  const detail = met
    ? `${unitsEarned} of ${group.minUnits} units look covered by your plan.`
    : `${unitsEarned} of ${group.minUnits} units in your plan (${remaining} more needed).`;

  return {
    id: group.id,
    label: group.label,
    kind: "units",
    state: met ? "met" : "notMet",
    detail,
    courses: assigned.map((c) => c.code),
    missingCourses: [],
    unitsEarned,
    unitsRequired: group.minUnits,
  };
}

function evaluateCapGroup(group: CapGroup, eligible: ProgramCourse[]): ProgramGroupResult {
  const matched = eligible.filter((c) => matchesSelector(c.code, group.from));
  const unitsEarned = matched.reduce((sum, c) => sum + c.credits, 0);
  const met = unitsEarned <= group.maxUnits;
  const detail = met
    ? `${unitsEarned} of at most ${group.maxUnits} units in your plan.`
    : `${unitsEarned} units in your plan; at most ${group.maxUnits} count toward this program.`;

  return {
    id: group.id,
    label: group.label,
    kind: "cap",
    state: met ? "met" : "notMet",
    detail,
    courses: matched.map((c) => c.code),
    missingCourses: [],
    unitsEarned,
    unitsRequired: group.maxUnits,
  };
}

function evaluateManualGroup(group: ManualGroup): ProgramGroupResult {
  return {
    id: group.id,
    label: group.label,
    kind: "manual",
    state: "manual",
    detail: group.text,
    courses: [],
    missingCourses: [],
    unitsEarned: null,
    unitsRequired: null,
  };
}

function programSummary(groups: ProgramGroupResult[], totalUnits: ProgramProgress["totalUnits"]) {
  const metCount = groups.filter((g) => g.state === "met").length;
  const notMetCount = groups.filter((g) => g.state === "notMet").length;
  const manualCount = groups.filter((g) => g.state === "manual").length;
  const parts: string[] = [
    `${metCount} of ${groups.length} ${groups.length === 1 ? "group looks" : "groups look"} covered by your plan.`,
  ];
  const notes = [
    notMetCount > 0 && `${notMetCount} ${notMetCount === 1 ? "isn't" : "aren't"} covered yet`,
    manualCount > 0 && `${manualCount} ${manualCount === 1 ? "needs" : "need"} a manual check`,
  ].filter(Boolean);
  if (notes.length > 0) parts.push(`${notes.join(" and ")}.`);
  if (totalUnits) {
    parts.push(`${totalUnits.earned} of ${totalUnits.required} total units in your plan.`);
  }
  return parts.join(" ");
}

/**
 * Evaluates a student's plan against a versioned Program record.
 * When `program` is null (for example, the plan's entry calendar year isn't loaded), returns a
 * manual "Check yourself" result instead of silently checking against another calendar year.
 */
export function evaluateProgram(
  program: Program | null,
  plan: Plan,
  courses: readonly ProgramCourse[],
  requested?: { id: string; entryYear: string },
): ProgramProgress {
  const { eligible, excludedDuplicates, unknownCourses } = resolveEligibleCourses(plan, courses);

  if (!program) {
    const yearNote = requested ? ` for the ${requested.entryYear} entry year` : "";
    return {
      program: null,
      state: "manual",
      summary: `Coursewise doesn't have program rules loaded${yearNote}. Check your degree requirements in the official calendar for your entry year.`,
      totalUnits: null,
      excludedDuplicates,
      unknownCourses,
      groups: [],
    };
  }

  const exclusive = program.allocation === "exclusive";
  const allResults = new Map<number, ProgramGroupResult>();
  let remainingPool = [...eligible];

  for (const [index, group] of program.groups.entries()) {
    if (group.kind !== "all") continue;
    const { result, consumed } = evaluateAllGroup(group, remainingPool, exclusive);
    allResults.set(index, result);
    if (exclusive && consumed.size > 0) {
      remainingPool = remainingPool.filter((c) => !consumed.has(c.code));
    }
  }

  const unitsEntries = program.groups
    .map((group, index) => ({ group, index }))
    .filter((entry): entry is { group: UnitsGroup; index: number } => entry.group.kind === "units");
  const unitsGroups = unitsEntries.map((entry) => entry.group);
  const unitsAllocated = exclusive
    ? allocateUnitsExclusive(unitsGroups, remainingPool)
    : unitsGroups.map((g) => eligible.filter((c) => matchesSelector(c.code, g.from)));
  const unitsAssignments = new Map<number, ProgramCourse[]>(
    unitsEntries.map((entry, i) => [entry.index, unitsAllocated[i] ?? []]),
  );

  const groups: ProgramGroupResult[] = program.groups.map((group, index): ProgramGroupResult => {
    switch (group.kind) {
      case "all":
        return allResults.get(index) as ProgramGroupResult;
      case "units":
        return evaluateUnitsGroup(group, unitsAssignments.get(index) ?? []);
      case "cap":
        return evaluateCapGroup(group, eligible);
      case "manual":
        return evaluateManualGroup(group);
    }
    throw new Error(`Unsupported group kind: ${String((group as { kind?: unknown }).kind)}`);
  });

  const earnedTotal = eligible.reduce((sum, c) => sum + c.credits, 0);
  const totalUnits =
    program.totalUnits !== undefined ? { earned: earnedTotal, required: program.totalUnits } : null;

  const hasNotMet =
    groups.some((g) => g.state === "notMet") ||
    (totalUnits !== null && totalUnits.earned < totalUnits.required) ||
    excludedDuplicates.length > 0;
  const hasManual = groups.some((g) => g.state === "manual") || unknownCourses.length > 0;
  const state: ResultState = hasNotMet ? "notMet" : hasManual ? "manual" : "met";

  return {
    program: {
      id: program.id,
      title: program.title,
      calendarYear: program.calendarYear,
      officialUrl: program.officialUrl,
      wording: program.wording,
    },
    state,
    summary: programSummary(groups, totalUnits),
    totalUnits,
    excludedDuplicates,
    unknownCourses,
    groups,
  };
}
