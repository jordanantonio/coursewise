import {
  type Course,
  checkCourse,
  moveCourse,
  moveTargets,
  type Plan,
  type Program,
  planFile,
  planSummary,
  readPlanFile,
  requirementParts,
  setTermStatus,
  summarize,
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
import { courseSlug } from "../lib/course-format.ts";
import { usePlan } from "../lib/plan.ts";
import { DegreeProgress } from "./DegreeProgress.tsx";
import styles from "./MyPlan.module.css";
import { icons, StatusIcon, words } from "./RequirementLines.tsx";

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

/**
 * My plan (/plan): title tile with the summary, "Needs a look" with fixes, "Degree progress", and "By term".
 * Renders only the title until the plan is read, since the plan lives only in this browser.
 */
export function MyPlan({
  courses,
  programs = [],
}: {
  courses: PlanCourse[];
  programs?: Program[];
}) {
  const calendarYear = courses[0]?.calendarYear ?? "";
  const [plan, save, storageError] = usePlan(calendarYear);
  const [importError, setImportError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const byCode = useMemo(() => new Map(courses.map((c) => [c.code, c])), [courses]);
  const availableCodes = useMemo(() => new Set(courses.map((c) => c.code)), [courses]);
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

  const empty = plan !== null && plan.terms.length === 0;
  const targets = plan ? moveTargets(plan) : [];
  return (
    <>
      <section className={`${styles.tile} ${styles.titleTile}`}>
        <div className={styles.titleText}>
          <h1>My plan</h1>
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
            Export plan
          </button>
        </span>
      </section>

      {plan && empty && (
        <div className={styles.stack}>
          {/* shortcut: v6 has no empty-plan design yet; this follows the earlier canvas. Update when it lands. */}
          <section className={`${styles.tile} ${styles.main}`} aria-labelledby="start-heading">
            <h2 id="start-heading">Start your plan</h2>
            <p className={styles.quiet}>
              Add courses from Courses. Each course's prerequisites are checked against the rest of
              your plan.
            </p>
            <a className={styles.primary} href="/">
              Find a course
            </a>
          </section>
          {programs.length > 0 && (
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
          )}
        </div>
      )}

      {plan && !empty && (
        <div className={styles.body}>
          <div className={styles.stack}>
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
                        {/* Decorative: the state word follows. */}
                        <img src={icons[state]} alt="" width={16} height={16} />
                        <span className={styles.issueText}>
                          <span className={styles.issueName}>
                            {course ? (
                              <a className={styles.issueLink} href={`/courses/${courseSlug(code)}`}>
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
                            // The button goes away with the issue: keep focus in the list instead.
                            onClick={() =>
                              edit(fix, "issues-heading", `${code} moved to ${termLabel(fixTerm)}`)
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

            {programs.length > 0 && (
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
            )}
          </div>

          <aside className={`${styles.tile} ${styles.side}`} aria-labelledby="terms-heading">
            <h2 id="terms-heading">By term</h2>
            <p className={styles.quiet}>Mark a term done once you've taken its courses.</p>
            {plan.terms.map(({ term, status, courses: codes }) => (
              <div key={termLabel(term)} className={styles.term}>
                <h3>
                  {termLabel(term)}{" "}
                  <span className={styles.kind}>{status === "taken" ? "Done" : "Planned"}</span>
                </h3>
                <ul className={styles.rows}>
                  {codes.map((code) => {
                    const course = byCode.get(code);
                    const moveId = `move-${courseSlug(code)}`;
                    return (
                      <li key={code} className={styles.rowItem}>
                        {course ? (
                          <a className={styles.row} href={`/courses/${courseSlug(code)}`}>
                            <span className={styles.rowCode}>{code}</span>
                            <span className={styles.rowTitle}>{course.title}</span>
                            {status === "taken" ? (
                              <span className={styles.done}>Done</span>
                            ) : (
                              <StatusIcon summary={summarize(checkCourse(course, plan))} />
                            )}
                          </a>
                        ) : (
                          <span className={styles.row}>
                            <span className={styles.rowCode}>{code}</span>
                            <span className={styles.rowTitle}>Missing from catalogue</span>
                          </span>
                        )}
                        <select
                          id={moveId}
                          className={styles.move}
                          aria-label={`Term for ${code}`}
                          value={termOrder(term)}
                          onChange={(e) => {
                            const to = targets.find((t) => termOrder(t) === Number(e.target.value));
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
                      </li>
                    );
                  })}
                </ul>
                <span className={styles.termActions}>
                  {status === "planned" && (
                    <a className={styles.add} href="/">
                      + Add a course
                    </a>
                  )}
                  <button
                    type="button"
                    id={`status-${termOrder(term)}`}
                    className={styles.add}
                    // Visible text first in the name (WCAG label in name).
                    aria-label={`Mark as ${status === "taken" ? "planned" : "done"}: ${termLabel(term)}`}
                    onClick={() =>
                      edit(
                        setTermStatus(plan, term, status === "taken" ? "planned" : "taken"),
                        `status-${termOrder(term)}`,
                        `${termLabel(term)} marked ${status === "taken" ? "planned" : "done"}`,
                      )
                    }
                  >
                    {status === "taken" ? "Mark as planned" : "Mark as done"}
                  </button>
                </span>
              </div>
            ))}
          </aside>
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
