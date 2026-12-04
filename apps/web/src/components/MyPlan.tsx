import {
  type Course,
  checkCourse,
  moveCourse,
  moveTargets,
  type Plan,
  planFile,
  planSummary,
  readPlanFile,
  setTermStatus,
  summarize,
  termLabel,
  termOf,
  termOrder,
  termOrderFix,
} from "@coursewise/core";
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { courseSlug } from "../lib/courses.ts";
import { usePlan } from "../lib/plan.ts";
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
  "code" | "title" | "offered" | "rule" | "prerequisiteWording" | "calendarYear"
>;

/**
 * My plan (/plan): title tile with the summary, "Needs a look" with fixes, and "By term".
 * Renders only the title until the plan is read, since the plan lives only in this browser.
 */
export function MyPlan({ courses }: { courses: PlanCourse[] }) {
  const calendarYear = courses[0]?.calendarYear ?? "";
  const [plan, save] = usePlan(calendarYear);
  const [importError, setImportError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const issuesHeading = useRef<HTMLHeadingElement>(null);
  const byCode = new Map(courses.map((c) => [c.code, c]));
  // A moved row re-renders under its new term: put focus back on its control once it has.
  // A new object each edit, so the same control is refocused again.
  const [refocus, setRefocus] = useState<{ id: string } | null>(null);
  useEffect(() => {
    if (refocus) document.getElementById(refocus.id)?.focus();
  }, [refocus]);
  // Read out by the summary's live region, so each edit is announced once with its result.
  const [announcement, setAnnouncement] = useState("");
  const edit = (next: Plan, id: string, message: string) => {
    save(next);
    setRefocus({ id });
    setAnnouncement(message);
  };

  const planned = plan?.terms.filter((t) => t.status === "planned").flatMap((t) => t.courses) ?? [];
  const issues = planned
    .flatMap((code) => {
      const course = byCode.get(code);
      if (!plan || !course) return [];
      const results = checkCourse(course, plan);
      const state = summarize(results);
      if (state !== "notMet" && state !== "manual") return [];
      const detail = results.filter((r) => r.state === state).map((r) => r.detail);
      return [{ course, state, detail: detail.join(" "), fix: termOrderFix(plan, course) }];
    })
    .toSorted((a, b) => (a.state === b.state ? 0 : a.state === "notMet" ? -1 : 1));
  const count = (state: string) => issues.filter((i) => i.state === state).length;

  const applyFix = (fixed: Plan, message: string) => {
    save(fixed);
    setAnnouncement(message);
    // The button goes away with the issue: keep focus in the list instead of losing it.
    issuesHeading.current?.focus();
  };

  const exportPlan = () => {
    if (!plan) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([planFile(plan)], { type: "application/json" }));
    link.download = `coursewise-plan-${plan.calendarYear}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  // The file is untrusted: the saved plan is replaced only once the whole file checks out.
  const importPlan = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = ""; // so choosing the same file again still fires a change
    if (!file) return;
    const result = readPlanFile(await file.text(), calendarYear);
    if ("error" in result) return setImportError(result.error);
    setImportError("");
    save(result.plan);
  };

  const empty = plan !== null && plan.terms.length === 0;
  const targets = plan ? moveTargets(plan) : [];
  return (
    <>
      <section className={`${styles.tile} ${styles.titleTile}`}>
        <div className={styles.titleText}>
          <h1>My plan</h1>
          <p aria-live="polite">
            {announcement && <span style={visuallyHidden}>{announcement}. </span>}
            {plan &&
              (empty
                ? "No courses in your plan yet."
                : planSummary(planned.length, count("notMet"), count("manual")))}{" "}
            Saved in this browser only.
          </p>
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
        // shortcut: v6 has no empty-plan design yet; this follows the earlier canvas. Update when it lands.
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
      )}

      {plan && !empty && (
        <div className={styles.body}>
          <section className={`${styles.tile} ${styles.main}`} aria-labelledby="issues-heading">
            <h2 id="issues-heading" ref={issuesHeading} tabIndex={-1}>
              Needs a look <span className={styles.count}>{issues.length}</span>
            </h2>
            {issues.length === 0 ? (
              <p className={styles.clear}>Nothing needs a look right now.</p>
            ) : (
              <ul className={styles.issues}>
                {issues.map(({ course, state, detail, fix }) => {
                  const term = termOf(plan, course.code);
                  const fixTerm = fix && termOf(fix, course.code);
                  return (
                    <li key={course.code} className={styles.issue}>
                      {/* Decorative: the state word follows. */}
                      <img src={icons[state]} alt="" width={16} height={16} />
                      <span className={styles.issueText}>
                        <span className={styles.issueName}>
                          <strong>{course.code}</strong> <span>{course.title}</span>{" "}
                          <span className={styles.quiet}>· {term && termLabel(term)}</span>
                        </span>
                        <span className={styles.detail}>
                          <strong className={styles[state]}>{words[state]}.</strong> {detail}
                        </span>
                      </span>
                      {fix && fixTerm ? (
                        <button
                          type="button"
                          className={styles.primary}
                          aria-label={`Move to ${termLabel(fixTerm)}: ${course.code}`}
                          onClick={() =>
                            applyFix(fix, `${course.code} moved to ${termLabel(fixTerm)}`)
                          }
                        >
                          Move to {termLabel(fixTerm)}
                        </button>
                      ) : (
                        state === "manual" && (
                          <a
                            className={styles.secondary}
                            href={`/courses/${courseSlug(course.code)}`}
                            aria-label={`See the rule: ${course.code}`}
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
                        <a className={styles.row} href={`/courses/${courseSlug(code)}`}>
                          <span className={styles.rowCode}>{code}</span>
                          <span className={styles.rowTitle}>{course?.title}</span>
                          {status === "taken" ? (
                            <span className={styles.done}>Done</span>
                          ) : (
                            course && <StatusIcon summary={summarize(checkCourse(course, plan))} />
                          )}
                        </a>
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
