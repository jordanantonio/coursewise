import type { Course, PrereqRule, TermSeason } from "./course.generated.ts";
import { manualReason, requirementLines } from "./requirements.ts";

/** "Winter 2027" = { season: "Winter", year: 2027 } */
export interface Term {
  season: TermSeason;
  year: number;
}

/** Selected program and entry calendar year for degree-progress checks. */
export interface PlanProgram {
  id: string;
  /** e.g. "2026-27": the calendar year whose program rules apply to this student. */
  entryYear: string;
}

/**
 * A student's plan for one calendar year, stored only in the browser.
 * Same shape as the handoff's export file, so #20 can export it as is.
 */
export interface Plan {
  /** Bump on format changes; loading must migrate older versions. */
  version: 3;
  /** e.g. "2026-27": the calendar whose course rules the plan is checked against. */
  calendarYear: string;
  /**
   * Programs checked for degree progress (e.g. a major and a minor), one per id, the primary
   * first. Omitted when none is selected.
   */
  programs?: PlanProgram[];
  /**
   * Pinned timetable sections: `${termLabel(term)}::${slotKey}` to section id. Omitted when empty.
   */
  pinnedSections?: Record<string, string>;
  /** Sorted by term, one entry per term, no empty terms. */
  terms: { term: Term; status: "taken" | "planned"; courses: string[] }[];
}

export type ResultState = "met" | "notMet" | "manual";

/** One line under "Prerequisites, checked against your plan". */
export interface RequirementResult {
  label: string;
  state: ResultState;
  /** Plain reason naming the course that satisfies it, or what's missing. */
  detail: string;
}

export const termLabel = (term: Term) => `${term.season} ${term.year}`;

// shortcut: one term model for every university (these four seasons, a calendar year starting in
// Fall, "YYYY-YY" parsed by its first year in addCourse), upgrade when a second university or
// calendar year needs a different one.
const seasons: TermSeason[] = ["Winter", "Spring", "Summer", "Fall"];
/** Sortable number for a term: Winter 2027 comes after Fall 2026. */
export const termOrder = (term: Term) => term.year * 4 + seasons.indexOf(term.season);

/** The plan entry holding a course, earliest term first. */
export const courseEntry = (plan: Plan, code: string) =>
  plan.terms
    .filter((t) => t.courses.includes(code))
    .toSorted((a, b) => termOrder(a.term) - termOrder(b.term))[0];

/** Checks each top-level requirement of a course against a plan. */
export function checkCourse(
  course: Pick<Course, "code" | "prerequisiteWording" | "rule">,
  plan: Plan,
): RequirementResult[] {
  const lines = requirementLines(course);
  const { rule } = course;
  if (rule === null) {
    return lines.map((line) => ({ label: line.label, state: "manual", detail: line.manual ?? "" }));
  }
  const own = courseEntry(plan, course.code);
  // A course not in the plan yet can use anything in the plan.
  const before = own ? termOrder(own.term) : Number.POSITIVE_INFINITY;
  const top = rule.kind === "all" ? rule.of : [rule];
  return top.map((r, i) => {
    const { state, detail } = evaluate(r, plan, before, course.code);
    return { label: lines[i]?.label ?? "", state, detail };
  });
}

const rank: Record<ResultState, number> = { met: 0, manual: 1, notMet: 2 };

/** A result plus, when it is not met only because courses are absent, which ones. */
type Check = Omit<RequirementResult, "label"> & { missing?: string[] };

/** `self` is the course being checked, which an exclusion names alongside the others. */
function evaluate(rule: PrereqRule, plan: Plan, before: number, self: string): Check {
  switch (rule.kind) {
    case "manual":
      return { state: "manual", detail: manualReason };
    case "course":
      return evaluateCourse(rule, plan, before);
    case "exclusion": {
      const others = rule.codes.filter((c) => c !== self);
      const clash = others.find((c) => courseEntry(plan, c));
      const entry = clash && courseEntry(plan, clash);
      if (!entry) return { state: "met", detail: `${others.join(" and ")} isn't in your plan.` };
      const when = termLabel(entry.term);
      const where =
        entry.status === "taken"
          ? `You took ${clash} in ${when}`
          : `${clash} is in your plan for ${when}`;
      return { state: "notMet", detail: `${where}. You can't get credit for both.` };
    }
    case "oneOf": {
      const checks = rule.of.map((r) => evaluate(r, plan, before, self));
      const best = Math.min(...checks.map((c) => rank[c.state]));
      // Prefer a reason the student can act on (term order) over "not in your plan".
      const pick = checks.find((c) => rank[c.state] === best && !c.missing);
      if (pick) return pick;
      const missing = checks.flatMap((c) => c.missing ?? []);
      return {
        state: "notMet",
        detail: `None of these is in your plan: ${missing.join(", ")}.`,
        missing,
      };
    }
    case "all": {
      const checks = rule.of.map((r) => evaluate(r, plan, before, self));
      const worst = Math.max(...checks.map((c) => rank[c.state]));
      const shown = checks.filter((c) => rank[c.state] === worst);
      const state = shown[0]?.state ?? "met";
      const detail = shown.map((c) => c.detail).join(" ");
      return shown.every((c) => c.missing)
        ? { state, detail, missing: shown.flatMap((c) => c.missing ?? []) }
        : { state, detail };
    }
  }
}

function evaluateCourse(
  rule: Extract<PrereqRule, { kind: "course" }>,
  plan: Plan,
  before: number,
): Check {
  const entry = courseEntry(plan, rule.code);
  if (!entry) {
    return { state: "notMet", detail: `${rule.code} isn't in your plan.`, missing: [rule.code] };
  }
  const when = termLabel(entry.term);
  const order = termOrder(entry.term);
  const sameTerm = order === before;
  if (order > before || (sameTerm && !rule.concurrent)) {
    const where = order === before ? `also in ${when}` : `in ${when}, after this course`;
    return { state: "notMet", detail: `${rule.code} is ${where}. It has to come first.` };
  }
  const taken = entry.status === "taken";
  const placement = sameTerm ? `the same term, ${when}` : when;
  const found = taken
    ? `You took ${rule.code} in ${when}`
    : `${rule.code} is in your plan for ${placement}`;
  if (!rule.minGrade) return { state: "met", detail: `${found}.` };
  const check = taken
    ? `Check you got a ${rule.minGrade} or better.`
    : `Check for a ${rule.minGrade} or better once your marks are out.`;
  return { state: "manual", detail: `${found}, but we can't see grades. ${check}` };
}

/** A course's overall result: the worst of its requirements, or "none" with no prerequisites. */
export function summarize(results: RequirementResult[]): ResultState | "none" {
  if (results.length === 0) return "none";
  return results.reduce<ResultState>((w, r) => (rank[r.state] > rank[w] ? r.state : w), "met");
}

export const emptyPlan = (calendarYear: string): Plan => ({ version: 3, calendarYear, terms: [] });

/** Sets the plan's programs, keeping the first of each id; an empty list removes the field. */
export function setPlanPrograms(plan: Plan, programs: readonly PlanProgram[]): Plan {
  const { programs: _, ...rest } = plan;
  const unique = programs.filter((p, i) => programs.findIndex((q) => q.id === p.id) === i);
  return unique.length > 0 ? { ...rest, programs: unique } : rest;
}

/**
 * Sets or clears the primary (first) program. A program already on the plan moves to the front;
 * clearing it leaves the other programs, the next one becoming primary.
 */
export function setPlanProgram(plan: Plan, program: PlanProgram | undefined): Plan {
  const [, ...others] = plan.programs ?? [];
  return setPlanPrograms(
    plan,
    program ? [program, ...others.filter((p) => p.id !== program.id)] : others,
  );
}

/** Adds a program after the others, or updates the entry year of one already on the plan. */
export const addPlanProgram = (plan: Plan, program: PlanProgram): Plan =>
  plan.programs?.some((p) => p.id === program.id)
    ? setPlanPrograms(
        plan,
        plan.programs.map((p) => (p.id === program.id ? program : p)),
      )
    : setPlanPrograms(plan, [...(plan.programs ?? []), program]);

/** Removes a program by id. */
export const removePlanProgram = (plan: Plan, id: string): Plan =>
  setPlanPrograms(
    plan,
    (plan.programs ?? []).filter((p) => p.id !== id),
  );

const pinPrefix = (term: Term) => `${termLabel(term)}::`;

const withPins = (plan: Plan, pins: Record<string, string>): Plan => {
  const { pinnedSections: _, ...rest } = plan;
  return Object.keys(pins).length > 0 ? { ...rest, pinnedSections: pins } : rest;
};

/** Pins a section for a term's slot (a `slotKey`), or unpins it when `sectionId` is empty. */
export function setPinnedSection(plan: Plan, term: Term, slot: string, sectionId?: string): Plan {
  const { [`${pinPrefix(term)}${slot}`]: _, ...pins } = plan.pinnedSections ?? {};
  return withPins(plan, sectionId ? { ...pins, [`${pinPrefix(term)}${slot}`]: sectionId } : pins);
}

/** Clears pinned sections for one term, or for every term when none is given. */
export const clearPinnedSections = (plan: Plan, term?: Term): Plan =>
  withPins(
    plan,
    term
      ? Object.fromEntries(
          Object.entries(plan.pinnedSections ?? {}).filter(([k]) => !k.startsWith(pinPrefix(term))),
        )
      : {},
  );

/** A term's pins keyed by `slotKey`, as `generateTimetables` takes them. */
export const pinnedSectionsForTerm = (plan: Plan, term: Term): Record<string, string> =>
  Object.fromEntries(
    Object.entries(plan.pinnedSections ?? {})
      .filter(([k]) => k.startsWith(pinPrefix(term)))
      .map(([k, id]) => [k.slice(pinPrefix(term).length), id]),
  );

/** The earliest term a course is in, if it's in the plan. */
export const termOf = (plan: Plan, code: string) => courseEntry(plan, code)?.term;

const termAt = (order: number): Term => ({
  season: seasons[order % 4] as TermSeason,
  year: Math.floor(order / 4),
});

/**
 * The term order a course must come after for its rule, and whether the plan satisfies the rule.
 * Missing courses add nothing. A oneOf uses its earliest satisfied alternative, or its earliest
 * partly planned one when none is satisfied; an all needs every part.
 */
function needed(rule: PrereqRule, plan: Plan): { order: number; complete: boolean } {
  // An exclusion is about credit, not order: it never moves a course.
  if (rule.kind === "manual" || rule.kind === "exclusion") {
    return { order: Number.NEGATIVE_INFINITY, complete: true };
  }
  if (rule.kind === "course") {
    const term = termOf(plan, rule.code);
    // A corequisite may share the term: the course only has to come after the term before it.
    const order = term ? termOrder(term) - (rule.concurrent ? 1 : 0) : Number.NEGATIVE_INFINITY;
    return { order, complete: !!term };
  }
  const parts = rule.of.map((r) => needed(r, plan));
  if (rule.kind === "all") {
    const order = Math.max(Number.NEGATIVE_INFINITY, ...parts.map((p) => p.order));
    return { order, complete: parts.every((p) => p.complete) };
  }
  const complete = parts.some((p) => p.complete);
  const options = parts.filter((p) => p.complete || !complete);
  return { order: Math.min(...options.map((p) => p.order)), complete };
}

/**
 * Adds a course as planned, in the first term it's offered that starts at the calendar year's
 * Fall and comes after its prerequisites already in the plan. `moveCourse` moves it.
 */
export function addCourse(plan: Plan, course: Pick<Course, "code" | "offered" | "rule">): Plan {
  if (termOf(plan, course.code)) return plan;
  const start = termOrder({ season: "Fall", year: Number.parseInt(plan.calendarYear, 10) });
  const after = Math.max(
    start - 1,
    course.rule ? needed(course.rule, plan).order : start - 1,
    // Taken terms are done: new and moved courses go after the last one.
    ...plan.terms.filter((t) => t.status === "taken").map((t) => termOrder(t.term)),
  );
  let order = after + 1;
  // Bounded: a course offered in no term (empty list) lands in the first candidate term.
  while (order < after + 5 && !course.offered.includes(termAt(order).season)) order++;
  if (order === after + 5) order = after + 1;
  return placeCourse(plan, course.code, termAt(order));
}

/** Puts a course (not already in the plan) in a term, joining it or adding it as planned. */
function placeCourse(plan: Plan, code: string, term: Term): Plan {
  const order = termOrder(term);
  const existing = plan.terms.find((t) => termOrder(t.term) === order);
  const terms = existing
    ? plan.terms.map((t) => (t === existing ? { ...t, courses: [...t.courses, code] } : t))
    : [...plan.terms, { term, status: "planned" as const, courses: [code] }].toSorted(
        (a, b) => termOrder(a.term) - termOrder(b.term),
      );
  return { ...plan, terms };
}

/** Moves a course to a term; it takes that term's status (a new term is planned). */
export function moveCourse(plan: Plan, code: string, term: Term): Plan {
  const from = termOf(plan, code);
  // A no-op move must not drop and recreate a sole course's taken term as planned.
  if (from && termOrder(from) === termOrder(term)) return plan;
  return placeCourse(removeCourse(plan, code), code, term);
}

/** Marks a whole term as taken ("Done") or planned. */
export const setTermStatus = (plan: Plan, term: Term, status: "taken" | "planned"): Plan => ({
  ...plan,
  terms: plan.terms.map((t) => (termOrder(t.term) === termOrder(term) ? { ...t, status } : t)),
});

/**
 * Terms a course can move to: four years before the calendar year's Fall (for courses already
 * taken) through four years after, plus any plan term outside that range.
 */
export function moveTargets(plan: Plan): Term[] {
  const start = termOrder({ season: "Fall", year: Number.parseInt(plan.calendarYear, 10) });
  const orders = new Set(plan.terms.map((t) => termOrder(t.term)));
  for (let o = start - 16; o < start + 16; o++) orders.add(o);
  return [...orders].toSorted((a, b) => a - b).map(termAt);
}

/**
 * The "Move to {term}" fix for a planned course that is Not met only because of term order:
 * the plan with the course moved to the next term it's offered after its prerequisites.
 * Undefined when the course is met, taken, or a move wouldn't clear Not met (e.g. a missing course).
 */
export function termOrderFix(
  plan: Plan,
  course: Pick<Course, "code" | "offered" | "rule" | "prerequisiteWording">,
): Plan | undefined {
  if (courseEntry(plan, course.code)?.status !== "planned") return undefined;
  if (summarize(checkCourse(course, plan)) !== "notMet") return undefined;
  const moved = addCourse(removeCourse(plan, course.code), course);
  return summarize(checkCourse(course, moved)) === "notMet" ? undefined : moved;
}

/** My plan's one-sentence summary: "5 courses planned. 1 isn't met yet and 2 need a manual check." */
export function planSummary(planned: number, notMet: number, manual: number) {
  const issues = [
    notMet > 0 && `${notMet} ${notMet === 1 ? "isn't" : "aren't"} met yet`,
    manual > 0 && `${manual} ${manual === 1 ? "needs" : "need"} a manual check`,
  ].filter(Boolean);
  const count = `${planned} ${planned === 1 ? "course" : "courses"} planned.`;
  return issues.length > 0 ? `${count} ${issues.join(" and ")}.` : count;
}

/** Removes a course from every term, dropping terms left empty. */
export function removeCourse(plan: Plan, code: string): Plan {
  const terms = plan.terms
    .map((t) => ({ ...t, courses: t.courses.filter((c) => c !== code) }))
    .filter((t) => t.courses.length > 0);
  const remainingPins = Object.entries(plan.pinnedSections ?? {}).filter(
    ([key]) => !key.startsWith(`${code}:`, key.indexOf("::") + 2),
  );
  return withPins({ ...plan, terms }, Object.fromEntries(remainingPins));
}

const calendarYearPattern = /^\d{4}-\d{2}$/;

function isPlanProgram(value: unknown): value is PlanProgram {
  const program = value as PlanProgram | null;
  return (
    program !== null &&
    typeof program === "object" &&
    typeof program.id === "string" &&
    program.id.length > 0 &&
    typeof program.entryYear === "string" &&
    calendarYearPattern.test(program.entryYear)
  );
}

/** Checks a value read from storage or a file before it is used as a plan. */
export function isPlan(value: unknown): value is Plan {
  const plan = value as Plan | null;
  return (
    plan?.version === 3 &&
    calendarYearPattern.test(plan.calendarYear) &&
    (plan.programs === undefined ||
      (Array.isArray(plan.programs) &&
        plan.programs.length > 0 &&
        plan.programs.every(isPlanProgram) &&
        new Set(plan.programs.map((p) => p.id)).size === plan.programs.length)) &&
    (plan.pinnedSections === undefined ||
      (plan.pinnedSections !== null &&
        typeof plan.pinnedSections === "object" &&
        !Array.isArray(plan.pinnedSections) &&
        Object.keys(plan.pinnedSections).length > 0 &&
        Object.entries(plan.pinnedSections).every(
          ([k, id]) => k.includes("::") && typeof id === "string" && id.length > 0,
        ))) &&
    Array.isArray(plan.terms) &&
    plan.terms.every(
      (t) =>
        seasons.includes(t?.term?.season) &&
        Number.isInteger(t.term.year) &&
        (t.status === "taken" || t.status === "planned") &&
        Array.isArray(t.courses) &&
        t.courses.every((c) => typeof c === "string"),
    )
  );
}

/** Migrates a v0, v1, v2, or v3 plan object to the current Plan version, or null if invalid. */
export function migratePlan(value: unknown): Plan | null {
  if (value === null || typeof value !== "object" || value.constructor !== Object) return null;
  let raw = value as Record<string, unknown>;
  // Version 0 had no `version` field; version 1 predates optional `program`.
  if (raw.version === undefined || raw.version === 1) raw = { ...raw, version: 2 };
  // Version 2 had one optional `program`; version 3 has a `programs` list.
  if (raw.version === 2 && !("programs" in raw)) {
    const { program, ...rest } = raw;
    raw = { ...rest, version: 3, ...(program === undefined ? {} : { programs: [program] }) };
  }
  return isPlan(raw) ? raw : null;
}

/** The text of an exported plan file (pretty JSON, so a student can read it). */
export const planFile = (plan: Plan) => `${JSON.stringify(plan, null, 2)}\n`;

/**
 * Reads an imported plan file, which is untrusted: returns the plan, or a plain error to show
 * when the file can't be used (the current plan is then left as it is).
 */
export function readPlanFile(
  text: string,
  calendarYear: string,
): { plan: Plan } | { error: string } {
  const unchanged = "Nothing was imported, and your plan hasn't changed.";
  let file: Partial<Plan> | null;
  try {
    file = JSON.parse(text);
  } catch {
    file = null;
  }
  if (typeof file?.version === "number" && file.version > 3) {
    return { error: `This plan was saved by a newer version of Coursewise. ${unchanged}` };
  }
  const plan = migratePlan(file);
  if (!plan || !followsPlanRules(plan)) {
    return { error: `This file isn't a Coursewise plan, or it's damaged. ${unchanged}` };
  }
  if (plan.calendarYear !== calendarYear) {
    return {
      error: `This plan is for the ${plan.calendarYear} calendar, and Coursewise only has ${calendarYear} for now. ${unchanged}`,
    };
  }
  return { plan };
}

/** What `isPlan` leaves out: terms in order, each once and not empty, each course once. */
function followsPlanRules(plan: Plan) {
  const codes = plan.terms.flatMap((t) => t.courses);
  const orders = plan.terms.map((t) => termOrder(t.term));
  return (
    plan.terms.every((t) => t.courses.length > 0) &&
    orders.every((order, i) => i === 0 || (orders[i - 1] ?? order) < order) &&
    new Set(codes).size === codes.length
  );
}
