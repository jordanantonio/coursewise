import {
  addCourse,
  type Course,
  checkCourse,
  moveCourse,
  moveTargets,
  type Plan,
  type Program,
  planFile,
  planSummary,
  readPlanFile,
  removeCourse,
  requirementParts,
  type Section,
  setTermStatus,
  summarize,
  type Term,
  type TermSeason,
  termLabel,
  termOf,
  termOrder,
  termOrderFix,
} from "@coursewise/core";
import {
  type ChangeEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { mergeCourses, mergePrograms, useLocalContributions } from "../lib/contributions.ts";
import { courseSlug } from "../lib/course-format.ts";
import { usePlan } from "../lib/plan.ts";
import { DegreeProgress } from "./DegreeProgress.tsx";
import styles from "./MyPlan.module.css";
import { icons, words } from "./RequirementLines.tsx";
import { TermSchedule } from "./TermSchedule.tsx";

// Heard, not seen: inline because the page's CSS has no shared visually-hidden class.
const visuallyHidden = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clipPath: "inset(50%)",
  whiteSpace: "nowrap",
} as const;

type PlanCourse = Pick<
  Course,
  "code" | "title" | "credits" | "offered" | "rule" | "prerequisiteWording" | "calendarYear"
>;

export const PLAN_FILE_READ_ERROR =
  "Couldn't read that file. Nothing was imported, and your plan hasn't changed. Please select the file again.";

/** Downloads the plan as a JSON file, deferring Blob URL revocation so Safari/Firefox don't abort. */
export function downloadPlanFile(plan: Plan): void {
  const url = URL.createObjectURL(new Blob([planFile(plan)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `coursewise-plan-${plan.calendarYear}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Reads and validates a selected plan file, returning a clear error if reading fails. */
export async function readSelectedPlanFile(
  file: Pick<File, "text">,
  calendarYear: string,
): Promise<ReturnType<typeof readPlanFile>> {
  let raw: string;
  try {
    raw = await file.text();
  } catch {
    return { error: PLAN_FILE_READ_ERROR };
  }
  return readPlanFile(raw, calendarYear);
}

const EXTRA_TERMS_PREFIX = "coursewise:extra-terms:v1:";
const DEGREE_RANGE_PREFIX = "coursewise:degree-range:v1:";
const SEASONS: TermSeason[] = ["Fall", "Winter", "Spring", "Summer"];

interface DegreeRange {
  start: Term;
  end: Term;
}

function defaultDegreeRange(calendarYear: string): DegreeRange {
  const parsed = Number.parseInt(calendarYear, 10);
  const startYear = Number.isFinite(parsed) && parsed >= 2000 ? parsed : new Date().getFullYear();
  return {
    start: { season: "Fall", year: startYear },
    end: { season: "Winter", year: startYear + 4 },
  };
}

function loadDegreeRange(calendarYear: string): DegreeRange {
  const fallback = defaultDegreeRange(calendarYear);
  try {
    if (typeof localStorage === "undefined") return fallback;
    const raw = localStorage.getItem(`${DEGREE_RANGE_PREFIX}${calendarYear}`);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<DegreeRange>;
    const validTerm = (t: unknown): t is Term =>
      typeof t === "object" &&
      t !== null &&
      typeof (t as Term).year === "number" &&
      SEASONS.includes((t as Term).season);
    if (validTerm(parsed.start) && validTerm(parsed.end)) {
      return termOrder(parsed.end) >= termOrder(parsed.start)
        ? { start: parsed.start, end: parsed.end }
        : { start: parsed.start, end: parsed.start };
    }
  } catch {
    // Fall back to default 4-year range.
  }
  return fallback;
}

function saveDegreeRange(calendarYear: string, range: DegreeRange): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(`${DEGREE_RANGE_PREFIX}${calendarYear}`, JSON.stringify(range));
  } catch {
    // Ignore storage errors for optional timeline preferences.
  }
}

/** Generates Fall/Winter semesters from `start` through `end` (inclusive of boundary Spring/Summer). */
function termsInDegreeRange(range: DegreeRange): Term[] {
  const startOrder = termOrder(range.start);
  const endOrder = Math.max(startOrder, termOrder(range.end));
  const orderedSeasons: TermSeason[] = ["Winter", "Spring", "Summer", "Fall"];
  const terms: Term[] = [];
  for (let o = startOrder; o <= endOrder && terms.length < 24; o++) {
    const season = orderedSeasons[((o % 4) + 4) % 4] as TermSeason;
    const year = Math.floor(o / 4);
    if (season === "Fall" || season === "Winter" || o === startOrder || o === endOrder) {
      terms.push({ season, year });
    }
  }
  return terms;
}

function loadExtraTerms(calendarYear: string): Term[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(`${EXTRA_TERMS_PREFIX}${calendarYear}`);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is Term =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as Term).year === "number" &&
        SEASONS.includes((item as Term).season),
    );
  } catch {
    return [];
  }
}

function saveExtraTerms(calendarYear: string, terms: Term[]): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(`${EXTRA_TERMS_PREFIX}${calendarYear}`, JSON.stringify(terms));
  } catch {
    // Ignore storage errors for optional extra semester slots.
  }
}

/**
 * Schedule (/plan): semester-by-semester class schedules for every term of a degree,
 * with extra semester support and a toggleable Degree progress side panel.
 */
export function MyPlan({
  courses: baseCourses,
  programs: basePrograms = [],
  sections = [],
}: {
  courses: PlanCourse[];
  programs?: Program[];
  sections?: Section[];
}) {
  const local = useLocalContributions();
  const courses = useMemo(
    () => mergeCourses(baseCourses, local.courses),
    [baseCourses, local.courses],
  );
  const programs = useMemo(
    () => mergePrograms(basePrograms, local.programs),
    [basePrograms, local.programs],
  );
  const calendarYear = courses[0]?.calendarYear ?? "";
  const [plan, save, storageError] = usePlan(calendarYear);
  const [importError, setImportError] = useState("");
  const [showProgress, setShowProgress] = useState(true);
  const [degreeRange, setDegreeRange] = useState<DegreeRange>(() =>
    defaultDegreeRange(calendarYear),
  );
  const [extraTerms, setExtraTerms] = useState<Term[]>([]);
  const [showAddSemester, setShowAddSemester] = useState(false);
  const [newSeason, setNewSeason] = useState<TermSeason>("Spring");
  const [newYear, setNewYear] = useState(() => {
    const parsed = Number.parseInt(calendarYear, 10);
    return String(Number.isFinite(parsed) && parsed >= 2000 ? parsed + 1 : 2027);
  });
  const [quickCourseByTerm, setQuickCourseByTerm] = useState<Record<number, string>>({});
  const [dragged, setDragged] = useState<{ code: string; fromOrder: number } | null>(null);
  const [dropTermOrder, setDropTermOrder] = useState<number | null>(null);
  const [dropCourseCode, setDropCourseCode] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const byCode = useMemo(() => new Map(courses.map((c) => [c.code, c])), [courses]);
  const availableCodes = useMemo(() => new Set(courses.map((c) => c.code)), [courses]);

  useEffect(() => {
    setDegreeRange(loadDegreeRange(calendarYear));
    setExtraTerms(loadExtraTerms(calendarYear));
  }, [calendarYear]);
  // A moved row re-renders under its new term: put focus back on its control once it has
  // (before paint, so what's read on focus is the new state). A new object each edit, so the
  // same control is refocused again.
  const [refocus, setRefocus] = useState<{ id: string } | null>(null);
  useLayoutEffect(() => {
    if (refocus) document.getElementById(refocus.id)?.focus();
  }, [refocus]);

  const plannedIn = (p: Plan) =>
    p.terms.filter((t) => t.status === "planned").flatMap((t) => t.courses);
  const issuesIn = (p: Plan) =>
    plannedIn(p)
      .flatMap((code) => {
        const course = byCode.get(code);
        if (!course) {
          return [
            {
              code,
              title: "",
              state: "manual" as const,
              detail:
                "This course is missing from the loaded catalogue. Check its requirements in the official calendar.",
              fix: undefined,
            },
          ];
        }
        const results = checkCourse(course, p);
        const state = summarize(results);
        if (state !== "notMet" && state !== "manual") return [];
        const detail = results.filter((r) => r.state === state).map((r) => r.detail);
        return [
          {
            code,
            title: course.title,
            state,
            detail: detail.join(" "),
            fix: termOrderFix(p, course),
          },
        ];
      })
      .toSorted((a, b) => (a.state === b.state ? 0 : a.state === "notMet" ? -1 : 1));
  const summaryOf = (p: Plan) => {
    if (p.terms.length === 0) return "No courses in your plan yet.";
    const found = issuesIn(p);
    const count = (state: string) => found.filter((i) => i.state === state).length;
    return planSummary(plannedIn(p).length, count("notMet"), count("manual"));
  };
  const issues = plan ? issuesIn(plan) : [];

  // Set only by the student's own actions, so nothing is read on load. `n` re-keys the text so
  // an identical message is a new node and is read again.
  const [announcement, setAnnouncement] = useState({ text: "", n: 0 });
  const announce = (text: string) => setAnnouncement(({ n }) => ({ text, n: n + 1 }));
  // Another tab changed the plan: drop the message, it no longer describes this plan.
  useEffect(() => {
    const clear = () => setAnnouncement(({ n }) => ({ text: "", n }));
    addEventListener("storage", clear);
    return () => removeEventListener("storage", clear);
  }, []);
  const edit = (next: Plan, id: string, action: string) => {
    save(next);
    setRefocus({ id });
    announce(`${action}. ${summaryOf(next)}`);
  };

  const exportPlan = () => {
    if (!plan) return;
    downloadPlanFile(plan);
  };

  // The file is untrusted: the saved plan is replaced only once the whole file checks out.
  const importPlan = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = ""; // so choosing the same file again still fires a change
    if (!file) return;
    const result = await readSelectedPlanFile(file, calendarYear);
    if ("error" in result) return setImportError(result.error);
    setImportError("");
    save(result.plan);
    announce(`Plan imported. ${summaryOf(result.plan)}`);
  };

  const targets = plan ? moveTargets(plan) : [];

  const defaultTerms = useMemo(() => termsInDegreeRange(degreeRange), [degreeRange]);
  const defaultTermOrders = useMemo(
    () => new Set(defaultTerms.map((t) => termOrder(t))),
    [defaultTerms],
  );

  const updateDegreeRange = (next: DegreeRange) => {
    const normalized: DegreeRange =
      termOrder(next.end) < termOrder(next.start) ? { start: next.start, end: next.start } : next;
    setDegreeRange(normalized);
    saveDegreeRange(calendarYear, normalized);
    announce(
      `Degree timeline updated to ${termLabel(normalized.start)} – ${termLabel(normalized.end)}.`,
    );
  };

  const timelineYears = useMemo(() => {
    const base = Number.parseInt(calendarYear, 10);
    const center = Number.isFinite(base) && base >= 2000 ? base : new Date().getFullYear();
    const list: number[] = [];
    for (let y = center - 6; y <= center + 10; y++) list.push(y);
    return list;
  }, [calendarYear]);

  // Merge default 4-year semesters + user-added extra semesters + any terms already in plan.terms.
  const displaySemesters = useMemo(() => {
    const map = new Map<
      number,
      { term: Term; status: "taken" | "planned"; courses: string[]; isExtra: boolean }
    >();
    for (const t of defaultTerms) {
      map.set(termOrder(t), { term: t, status: "planned", courses: [], isExtra: false });
    }
    for (const t of extraTerms) {
      const o = termOrder(t);
      if (!map.has(o)) {
        map.set(o, { term: t, status: "planned", courses: [], isExtra: !defaultTermOrders.has(o) });
      }
    }
    for (const entry of plan?.terms ?? []) {
      const o = termOrder(entry.term);
      map.set(o, {
        term: entry.term,
        status: entry.status,
        courses: entry.courses,
        isExtra: !defaultTermOrders.has(o),
      });
    }
    return [...map.entries()].toSorted(([a], [b]) => a - b).map(([, v]) => v);
  }, [defaultTerms, defaultTermOrders, extraTerms, plan]);

  const handleAddSemester = () => {
    const yearNum = Number.parseInt(newYear, 10);
    if (!Number.isFinite(yearNum) || yearNum < 2000 || yearNum > 2100) return;
    const term: Term = { season: newSeason, year: yearNum };
    const order = termOrder(term);
    if (!defaultTermOrders.has(order) && !extraTerms.some((t) => termOrder(t) === order)) {
      const next = [...extraTerms, term].toSorted((a, b) => termOrder(a) - termOrder(b));
      setExtraTerms(next);
      saveExtraTerms(calendarYear, next);
      announce(`Added ${termLabel(term)} semester.`);
    }
    setShowAddSemester(false);
  };

  const handleRemoveExtraSemester = (term: Term) => {
    const order = termOrder(term);
    const next = extraTerms.filter((t) => termOrder(t) !== order);
    setExtraTerms(next);
    saveExtraTerms(calendarYear, next);
    announce(`Removed ${termLabel(term)} semester.`);
  };

  const handleQuickAddCourse = (term: Term) => {
    if (!plan) return;
    const order = termOrder(term);
    const raw = (quickCourseByTerm[order] ?? "").trim();
    if (!raw) return;
    const exact =
      byCode.get(raw.toUpperCase()) ??
      courses.find((c) => c.code.toLowerCase() === raw.toLowerCase());
    if (!exact) return;
    const added = addCourse(plan, exact);
    const placed = moveCourse(added, exact.code, term);
    save(placed);
    setQuickCourseByTerm((prev) => ({ ...prev, [order]: "" }));
    announce(`Added ${exact.code} to ${termLabel(term)}. ${summaryOf(placed)}`);
  };

  const handleDropOnTerm = (targetTerm: Term) => {
    if (!plan || !dragged) return;
    const targetOrder = termOrder(targetTerm);
    if (dragged.fromOrder !== targetOrder) {
      const next = moveCourse(plan, dragged.code, targetTerm);
      save(next);
      announce(`Moved ${dragged.code} to ${termLabel(targetTerm)}. ${summaryOf(next)}`);
    }
    setDragged(null);
    setDropTermOrder(null);
    setDropCourseCode(null);
  };

  const handleSwapCourses = (targetCode: string, targetTerm: Term) => {
    if (!plan || !dragged) return;
    if (dragged.code === targetCode) {
      setDragged(null);
      setDropTermOrder(null);
      setDropCourseCode(null);
      return;
    }
    const sourceTerm = displaySemesters.find((s) => termOrder(s.term) === dragged.fromOrder)?.term;
    if (!sourceTerm) return;
    const targetOrder = termOrder(targetTerm);
    if (dragged.fromOrder === targetOrder) {
      setDragged(null);
      setDropTermOrder(null);
      setDropCourseCode(null);
      return;
    }
    const afterFirst = moveCourse(plan, dragged.code, targetTerm);
    const swapped = moveCourse(afterFirst, targetCode, sourceTerm);
    save(swapped);
    announce(
      `Swapped ${dragged.code} (${termLabel(targetTerm)}) and ${targetCode} (${termLabel(sourceTerm)}). ${summaryOf(swapped)}`,
    );
    setDragged(null);
    setDropTermOrder(null);
    setDropCourseCode(null);
  };

  const firstPlannedWithCoursesIdx = displaySemesters.findIndex(
    (entry) => entry.status === "planned" && entry.courses.length > 0,
  );

  return (
    <>
      <datalist id="schedule-course-list">
        {courses.map((c) => (
          <option key={c.code} value={c.code}>
            {c.title}
          </option>
        ))}
      </datalist>

      <section className={`${styles.tile} ${styles.titleTile}`}>
        <div className={styles.titleText}>
          <h1>Schedule</h1>
          <p>
            {plan && summaryOf(plan)}
            {storageError ? "" : " Saved in this browser only."}
          </p>
          <p role="status" aria-atomic="true" style={visuallyHidden}>
            {announcement.text && <span key={announcement.n}>{announcement.text}</span>}
          </p>
          {storageError && (
            <p role="alert" className={styles.error}>
              {storageError}
            </p>
          )}
          {importError && (
            <p role="alert" className={styles.error}>
              {importError}
            </p>
          )}
        </div>
        <span className={styles.actions}>
          <button
            type="button"
            className={styles.secondary}
            aria-pressed={showProgress}
            onClick={() => setShowProgress((prev) => !prev)}
          >
            {showProgress ? "Hide degree progress" : "Degree progress"}
            {issues.length > 0 ? ` (${issues.length})` : ""}
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={importPlan}
          />
          <button
            type="button"
            className={styles.secondary}
            onClick={() => fileInput.current?.click()}
          >
            Import
          </button>
          <button type="button" className={styles.primary} onClick={exportPlan}>
            Export
          </button>
        </span>
      </section>

      {plan && (
        <div className={showProgress ? styles.scheduleWithSide : styles.combinedLayout}>
          <section
            className={`${styles.tile} ${styles.schedulesSection}`}
            aria-labelledby="terms-heading"
          >
            <div className={styles.schedulesHeader}>
              <div>
                <h2 id="terms-heading">Semester schedules</h2>
                <p className={styles.quiet}>
                  Drag any class block onto another semester to move it, or drop it onto another
                  class to swap them. Prerequisite and semester-offering warnings update
                  automatically.
                </p>
              </div>
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.secondary}
                  aria-expanded={showAddSemester}
                  onClick={() => setShowAddSemester((prev) => !prev)}
                >
                  + Add semester
                </button>
                <a className={styles.secondary} href="/">
                  Browse courses
                </a>
              </div>
            </div>

            <fieldset className={styles.timelineBar} aria-label="Degree start and graduation dates">
              <div className={styles.timelineGroup}>
                <span className={styles.inlineLabel}>Start</span>
                <select
                  aria-label="Start season"
                  className={styles.move}
                  value={degreeRange.start.season}
                  onChange={(e) =>
                    updateDegreeRange({
                      ...degreeRange,
                      start: { ...degreeRange.start, season: e.target.value as TermSeason },
                    })
                  }
                >
                  {SEASONS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Start year"
                  className={styles.move}
                  value={degreeRange.start.year}
                  onChange={(e) =>
                    updateDegreeRange({
                      ...degreeRange,
                      start: { ...degreeRange.start, year: Number(e.target.value) },
                    })
                  }
                >
                  {timelineYears.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>

              <span className={styles.timelineArrow} aria-hidden="true">
                →
              </span>

              <div className={styles.timelineGroup}>
                <span className={styles.inlineLabel}>Graduation</span>
                <select
                  aria-label="Graduation season"
                  className={styles.move}
                  value={degreeRange.end.season}
                  onChange={(e) =>
                    updateDegreeRange({
                      ...degreeRange,
                      end: { ...degreeRange.end, season: e.target.value as TermSeason },
                    })
                  }
                >
                  {SEASONS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Graduation year"
                  className={styles.move}
                  value={degreeRange.end.year}
                  onChange={(e) =>
                    updateDegreeRange({
                      ...degreeRange,
                      end: { ...degreeRange.end, year: Number(e.target.value) },
                    })
                  }
                >
                  {timelineYears.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>

              <span className={styles.quiet}>
                {displaySemesters.length} {displaySemesters.length === 1 ? "semester" : "semesters"}
              </span>
            </fieldset>

            {showAddSemester && (
              <form
                className={styles.addSemesterForm}
                onSubmit={(e) => {
                  e.preventDefault();
                  handleAddSemester();
                }}
              >
                <label className={styles.inlineField}>
                  <span className={styles.inlineLabel}>Season</span>
                  <select
                    className={styles.move}
                    value={newSeason}
                    onChange={(e) => setNewSeason(e.target.value as TermSeason)}
                  >
                    {SEASONS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={styles.inlineField}>
                  <span className={styles.inlineLabel}>Year</span>
                  <input
                    className={styles.yearInput}
                    type="number"
                    min="2020"
                    max="2045"
                    value={newYear}
                    onChange={(e) => setNewYear(e.target.value)}
                  />
                </label>
                <button type="submit" className={styles.primary}>
                  Add semester
                </button>
                <button
                  type="button"
                  className={styles.secondary}
                  onClick={() => setShowAddSemester(false)}
                >
                  Cancel
                </button>
              </form>
            )}

            <div className={styles.termBoard}>
              {displaySemesters.map(({ term, status, courses: codes, isExtra }, idx) => {
                const order = termOrder(term);
                const termCredits = codes.reduce(
                  (sum, code) => sum + (byCode.get(code)?.credits ?? 0),
                  0,
                );
                const defaultExpanded =
                  firstPlannedWithCoursesIdx >= 0
                    ? idx === firstPlannedWithCoursesIdx
                    : codes.length > 0 && idx === 0;
                const quickVal = quickCourseByTerm[order] ?? "";
                const isColumnDropTarget =
                  dragged !== null && dropTermOrder === order && dragged.fromOrder !== order;

                return (
                  <article
                    key={termLabel(term)}
                    className={`${styles.termColumn} ${isColumnDropTarget ? styles.termColumnDrop : ""}`}
                    onDragOver={(e) => {
                      if (!dragged) return;
                      e.preventDefault();
                      setDropTermOrder(order);
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                        setDropTermOrder((prev) => (prev === order ? null : prev));
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      handleDropOnTerm(term);
                    }}
                  >
                    <div className={styles.termColHead}>
                      <div className={styles.termHeadingRow}>
                        <h3>{termLabel(term)}</h3>
                        <span className={styles.badges}>
                          {codes.length > 0 && (
                            <span className={styles.kind}>
                              {status === "taken" ? "Done" : "Planned"}
                            </span>
                          )}
                          {isExtra && <span className={styles.kind}>Extra</span>}
                        </span>
                      </div>
                      <div className={styles.termColSub}>
                        <span className={styles.quiet}>
                          {codes.length === 0
                            ? "Empty"
                            : `${codes.length} ${codes.length === 1 ? "class" : "classes"}${termCredits > 0 ? ` · ${termCredits}u` : ""}`}
                        </span>
                        <span className={styles.termActions}>
                          {codes.length > 0 && (
                            <button
                              type="button"
                              id={`status-${order}`}
                              className={styles.add}
                              aria-label={`Mark as ${status === "taken" ? "planned" : "done"}: ${termLabel(term)}`}
                              onClick={() =>
                                edit(
                                  setTermStatus(
                                    plan,
                                    term,
                                    status === "taken" ? "planned" : "taken",
                                  ),
                                  `status-${order}`,
                                  `${termLabel(term)} marked ${status === "taken" ? "planned" : "done"}`,
                                )
                              }
                            >
                              {status === "taken" ? "Planned" : "Done"}
                            </button>
                          )}
                          {isExtra && codes.length === 0 && (
                            <button
                              type="button"
                              className={styles.add}
                              onClick={() => handleRemoveExtraSemester(term)}
                            >
                              Remove
                            </button>
                          )}
                        </span>
                      </div>
                    </div>

                    <ul className={styles.blockList}>
                      {codes.length === 0 ? (
                        <li className={styles.emptySlot}>
                          {isColumnDropTarget
                            ? `Drop ${dragged.code} here`
                            : "Drop a class here or add below"}
                        </li>
                      ) : (
                        codes.map((code) => {
                          const course = byCode.get(code);
                          const moveId = `move-${courseSlug(code)}`;
                          const results =
                            course && status === "planned" ? checkCourse(course, plan) : [];
                          const prereqState =
                            course && status === "planned" ? summarize(results) : "met";
                          const prereqIssues = results.filter((r) => r.state === "notMet");
                          const prereqManual = results.filter((r) => r.state === "manual");
                          const notOffered =
                            Boolean(course) &&
                            status === "planned" &&
                            (course?.offered.length ?? 0) > 0 &&
                            !course?.offered.includes(term.season);
                          const fix =
                            course && prereqState === "notMet"
                              ? termOrderFix(plan, course)
                              : undefined;
                          const fixTerm = fix && termOf(fix, code);

                          const blockTone =
                            status === "taken"
                              ? styles.blockDone
                              : prereqState === "notMet" || notOffered
                                ? styles.blockWarn
                                : prereqState === "manual"
                                  ? styles.blockManual
                                  : styles.blockOk;

                          const isSwapTarget =
                            dragged !== null &&
                            dropCourseCode === code &&
                            dragged.code !== code &&
                            dragged.fromOrder !== order;

                          return (
                            <li
                              key={code}
                              draggable
                              className={`${styles.courseBlock} ${blockTone} ${
                                dragged?.code === code ? styles.blockDragging : ""
                              } ${isSwapTarget ? styles.blockSwapTarget : ""}`}
                              onDragStart={(e) => {
                                e.dataTransfer.effectAllowed = "move";
                                e.dataTransfer.setData("text/plain", code);
                                setDragged({ code, fromOrder: order });
                              }}
                              onDragEnd={() => {
                                setDragged(null);
                                setDropTermOrder(null);
                                setDropCourseCode(null);
                              }}
                              onDragOver={(e) => {
                                if (!dragged || dragged.code === code) return;
                                e.preventDefault();
                                e.stopPropagation();
                                setDropTermOrder(order);
                                setDropCourseCode(code);
                              }}
                              onDragLeave={() => {
                                setDropCourseCode((prev) => (prev === code ? null : prev));
                              }}
                              onDrop={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                handleSwapCourses(code, term);
                              }}
                            >
                              <div className={styles.blockTop}>
                                {course ? (
                                  <a
                                    className={styles.blockLink}
                                    href={`/courses/${courseSlug(code)}`}
                                  >
                                    <strong className={styles.blockCode}>{code}</strong>
                                    <span className={styles.blockTitle}>{course.title}</span>
                                  </a>
                                ) : (
                                  <span className={styles.blockLink}>
                                    <strong className={styles.blockCode}>{code}</strong>
                                    <span className={styles.blockTitle}>
                                      Missing from catalogue
                                    </span>
                                  </span>
                                )}
                                <button
                                  type="button"
                                  className={styles.removeBtn}
                                  aria-label={`Remove ${code} from ${termLabel(term)}`}
                                  onClick={() => {
                                    const next = removeCourse(plan, code);
                                    save(next);
                                    announce(`Removed ${code}. ${summaryOf(next)}`);
                                  }}
                                >
                                  ×
                                </button>
                              </div>

                              {isSwapTarget && (
                                <p className={styles.swapHint}>Drop to swap with {dragged.code}</p>
                              )}

                              {notOffered && course && (
                                <p className={styles.blockAlert}>
                                  <img src={icons.notMet} alt="" width={14} height={14} />
                                  <span>
                                    Not offered in {term.season} (offered:{" "}
                                    {course.offered.join(", ")})
                                  </span>
                                </p>
                              )}

                              {prereqIssues.length > 0 && (
                                <div className={styles.blockAlert}>
                                  <img src={icons.notMet} alt="" width={14} height={14} />
                                  <span>
                                    {prereqIssues.map((r) => r.detail).join(" ")}
                                    {fix && fixTerm && (
                                      <>
                                        {" "}
                                        <button
                                          type="button"
                                          className={styles.inlineFixBtn}
                                          onClick={() =>
                                            edit(
                                              fix,
                                              moveId,
                                              `${code} moved to ${termLabel(fixTerm)}`,
                                            )
                                          }
                                        >
                                          Move to {termLabel(fixTerm)}
                                        </button>
                                      </>
                                    )}
                                  </span>
                                </div>
                              )}

                              {prereqIssues.length === 0 && prereqManual.length > 0 && (
                                <p className={styles.blockManualNote}>
                                  <img src={icons.manual} alt="" width={14} height={14} />
                                  <span>{prereqManual[0]?.detail}</span>
                                </p>
                              )}

                              <div className={styles.blockFoot}>
                                <span className={styles.blockMeta}>
                                  {course ? `${course.credits} units` : ""}
                                  {status === "taken" ? " · Done" : ""}
                                </span>
                                <select
                                  id={moveId}
                                  className={styles.blockMove}
                                  aria-label={`Term for ${code}`}
                                  value={order}
                                  onChange={(e) => {
                                    const to = targets.find(
                                      (t) => termOrder(t) === Number(e.target.value),
                                    );
                                    if (to)
                                      edit(
                                        moveCourse(plan, code, to),
                                        moveId,
                                        `${code} moved to ${termLabel(to)}`,
                                      );
                                  }}
                                >
                                  {targets.map((t) => (
                                    <option key={termOrder(t)} value={termOrder(t)}>
                                      {termLabel(t)}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </li>
                          );
                        })
                      )}
                    </ul>

                    <form
                      className={styles.quickAddForm}
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleQuickAddCourse(term);
                      }}
                    >
                      <input
                        className={styles.quickAddInput}
                        list="schedule-course-list"
                        aria-label={`Add a class to ${termLabel(term)}`}
                        placeholder={`+ Add class (${courses[0]?.code ?? "CMPUT 174"})`}
                        value={quickVal}
                        onChange={(e) =>
                          setQuickCourseByTerm((prev) => ({ ...prev, [order]: e.target.value }))
                        }
                      />
                      <button type="submit" className={styles.add} disabled={!quickVal.trim()}>
                        Add
                      </button>
                    </form>

                    {sections.length > 0 && codes.length > 0 && (
                      <TermSchedule
                        term={term}
                        codes={codes}
                        plan={plan}
                        courses={courses}
                        sections={sections}
                        defaultExpanded={defaultExpanded}
                        onSavePlan={(next, label) => {
                          save(next);
                          announce(label);
                        }}
                        onAnnounce={announce}
                      />
                    )}
                  </article>
                );
              })}
            </div>
          </section>

          {showProgress && (
            <aside className={styles.progressRail} aria-label="Degree progress and checks">
              {programs.length > 0 ? (
                <DegreeProgress
                  plan={plan}
                  courses={courses}
                  programs={programs}
                  availableCodes={availableCodes}
                  onChange={(next, label) => {
                    save(next);
                    announce(label);
                  }}
                />
              ) : (
                <section
                  className={`${styles.tile} ${styles.main}`}
                  aria-labelledby="degree-empty-heading"
                >
                  <h2 id="degree-empty-heading">Degree progress</h2>
                  <p className={styles.quiet}>
                    No degree programs are loaded for this calendar yet.{" "}
                    <a href="/contribute">Import or contribute a program</a> to track degree
                    progress in your browser.
                  </p>
                </section>
              )}

              <section className={`${styles.tile} ${styles.main}`} aria-labelledby="issues-heading">
                <h2 id="issues-heading" tabIndex={-1}>
                  Needs a look <span className={styles.count}>{issues.length}</span>
                </h2>
                {issues.length === 0 ? (
                  <p className={styles.clear}>Nothing needs a look right now.</p>
                ) : (
                  <ul className={styles.issues}>
                    {issues.map(({ code, title, state, detail, fix }) => {
                      const term = termOf(plan, code);
                      const fixTerm = fix && termOf(fix, code);
                      const course = byCode.get(code);
                      const detailCodes = course
                        ? [
                            ...new Set(
                              requirementParts(course.rule)
                                .flat()
                                .flatMap((part) =>
                                  typeof part !== "string" && availableCodes.has(part.code)
                                    ? [part.code]
                                    : [],
                                ),
                            ),
                          ]
                        : [];
                      return (
                        <li key={code} className={styles.issue}>
                          <img src={icons[state]} alt="" width={16} height={16} />
                          <span className={styles.issueText}>
                            <span className={styles.issueName}>
                              {course ? (
                                <a
                                  className={styles.issueLink}
                                  href={`/courses/${courseSlug(code)}`}
                                >
                                  <strong>{code}</strong> <span>{title}</span>
                                </a>
                              ) : (
                                <>
                                  <strong>{code}</strong> <span>{title}</span>
                                </>
                              )}{" "}
                              <span className={styles.quiet}>· {term && termLabel(term)}</span>
                            </span>
                            <span className={styles.detail}>
                              <strong className={styles[state]}>{words[state]}.</strong>{" "}
                              <LinkedDetail text={detail} codes={detailCodes} />
                            </span>
                          </span>
                          {fix && fixTerm ? (
                            <button
                              type="button"
                              className={styles.primary}
                              aria-label={`Move to ${termLabel(fixTerm)}: ${code}`}
                              onClick={() =>
                                edit(
                                  fix,
                                  "issues-heading",
                                  `${code} moved to ${termLabel(fixTerm)}`,
                                )
                              }
                            >
                              Move to {termLabel(fixTerm)}
                            </button>
                          ) : (
                            state === "manual" &&
                            byCode.has(code) && (
                              <a
                                className={styles.secondary}
                                href={`/courses/${courseSlug(code)}`}
                                aria-label={`See the rule: ${code}`}
                              >
                                See the rule
                              </a>
                            )
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </aside>
          )}
        </div>
      )}
    </>
  );
}

/** Links exact course codes mentioned in an issue detail string to their course pages. */
function LinkedDetail({ text, codes }: { text: string; codes: string[] }) {
  if (codes.length === 0) return text;
  const escaped = [...codes]
    .sort((a, b) => b.length - a.length)
    .map((code) => code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const pattern = new RegExp(`(?<![A-Z0-9])(${escaped.join("|")})(?![A-Z0-9])`, "g");
  const seen = new Map<string, number>();
  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    const code = match[1] as string;
    if (start > cursor) nodes.push(text.slice(cursor, start));
    const count = seen.get(code) ?? 0;
    seen.set(code, count + 1);
    const key = count === 0 ? code : `${code}-${count}`;
    nodes.push(
      <a key={key} className={styles.detailLink} href={`/courses/${courseSlug(code)}`}>
        {code}
      </a>,
    );
    cursor = start + code.length;
  }
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return nodes;
}
