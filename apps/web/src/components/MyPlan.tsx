import {
  type Course,
  checkCourse,
  type Plan,
  planSummary,
  summarize,
  termLabel,
  termOf,
  termOrderFix,
} from "@coursewise/core";
import { useRef } from "react";
import { courseSlug } from "../lib/courses.ts";
import { usePlan } from "../lib/plan.ts";
import styles from "./MyPlan.module.css";
import { icons, StatusIcon, words } from "./RequirementLines.tsx";

type PlanCourse = Pick<
  Course,
  "code" | "title" | "offered" | "rule" | "prerequisiteWording" | "calendarYear"
>;

/**
 * My plan (/plan): title tile with the summary, "Needs a look" with fixes, and "By term".
 * Renders only the title until the plan is read, since the plan lives only in this browser.
 */
export function MyPlan({ courses }: { courses: PlanCourse[] }) {
  const [plan, save] = usePlan(courses[0]?.calendarYear ?? "");
  const issuesHeading = useRef<HTMLHeadingElement>(null);
  const byCode = new Map(courses.map((c) => [c.code, c]));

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

  const applyFix = (fixed: Plan) => {
    save(fixed);
    // The button goes away with the issue: keep focus in the list instead of losing it.
    issuesHeading.current?.focus();
  };

  const empty = plan !== null && plan.terms.length === 0;
  return (
    <>
      <section className={`${styles.tile} ${styles.titleTile}`}>
        <div className={styles.titleText}>
          <h1>My plan</h1>
          <p aria-live="polite">
            {plan &&
              (empty
                ? "No courses in your plan yet."
                : planSummary(planned.length, count("notMet"), count("manual")))}{" "}
            Saved in this browser only.
          </p>
        </div>
        {/* #21 wires these up (export/import a plan file). */}
        <span className={styles.actions}>
          <button type="button" className={styles.secondary}>
            Import
          </button>
          <button type="button" className={styles.primary}>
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
                          onClick={() => applyFix(fix)}
                        >
                          Move to {termLabel(fixTerm)}
                        </button>
                      ) : (
                        state === "manual" && (
                          <a
                            className={styles.secondary}
                            href={`/courses/${courseSlug(course.code)}`}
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
            {plan.terms.map(({ term, status, courses: codes }) => (
              <div key={termLabel(term)} className={styles.term}>
                <h3>
                  {termLabel(term)}{" "}
                  <span className={styles.kind}>{status === "taken" ? "Done" : "Planned"}</span>
                </h3>
                <ul className={styles.rows}>
                  {codes.map((code) => {
                    const course = byCode.get(code);
                    return (
                      <li key={code}>
                        <a className={styles.row} href={`/courses/${courseSlug(code)}`}>
                          <span className={styles.rowCode}>{code}</span>
                          <span className={styles.rowTitle}>{course?.title}</span>
                          {status === "taken" ? (
                            <span className={styles.done}>Done</span>
                          ) : (
                            course && <StatusIcon summary={summarize(checkCourse(course, plan))} />
                          )}
                        </a>
                      </li>
                    );
                  })}
                </ul>
                {status === "planned" && (
                  <a className={styles.add} href="/">
                    + Add a course
                  </a>
                )}
              </div>
            ))}
          </aside>
        </div>
      )}
    </>
  );
}
