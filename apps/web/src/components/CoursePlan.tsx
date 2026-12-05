import { type Course, checkCourse, courseEntry, termLabel } from "@coursewise/core";
import { useMemo } from "react";
import { usePlan } from "../lib/plan.ts";
import styles from "./CoursePlan.module.css";
import { PlanToggle } from "./PlanToggle.tsx";
import { RequirementLines, uncheckedLines } from "./RequirementLines.tsx";

type CourseProps = {
  course: Pick<Course, "code" | "offered" | "rule" | "prerequisiteWording" | "calendarYear">;
};

/**
 * Course page heading and requirement lines. Server-rendered without plan results, so the page
 * reads the same with JavaScript off; once hydrated it checks each line against the plan.
 */
export function CheckedPrerequisites({
  course,
  headingId,
  availableCodes,
}: CourseProps & { headingId: string; availableCodes: string[] }) {
  const [plan] = usePlan(course.calendarYear);
  const linkedCodes = useMemo(() => new Set(availableCodes), [availableCodes]);
  return (
    <>
      <h2 id={headingId} className={styles.heading}>
        {plan ? "Prerequisites, checked against your plan" : "Prerequisites"}
      </h2>
      <div aria-live="polite">
        <RequirementLines
          rule={course.rule}
          currentCode={course.code}
          availableCodes={linkedCodes}
          lines={plan ? checkCourse(course, plan) : uncheckedLines(course)}
        />
      </div>
    </>
  );
}

/** Course page title tile: where the course is in the plan, and the Add/Remove toggle. */
export function PlanStatus({ course }: CourseProps) {
  const [plan, save, storageError] = usePlan(course.calendarYear);
  if (!plan) return null;
  const entry = courseEntry(plan, course.code);
  return (
    <div className={styles.status}>
      {entry && (
        <span className={styles.where}>
          {entry.status === "taken" ? "Taken in" : "In your plan for"}{" "}
          <strong>{termLabel(entry.term)}</strong>
        </span>
      )}
      <PlanToggle course={course} plan={plan} save={save} />
      {entry && (
        <a className={styles.open} href="/plan">
          Open my plan
        </a>
      )}
      {storageError && (
        <p role="alert" className={styles.error}>
          {storageError}
        </p>
      )}
    </div>
  );
}
