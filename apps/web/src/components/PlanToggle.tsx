import { addCourse, type Course, type Plan, removeCourse, termOf } from "@coursewise/core";
import styles from "./PlanToggle.module.css";

/**
 * Add/remove toggle: "+ Add" / "In plan" (rows), "Add to my plan" / "In my plan" (panel, course page).
 * Each aria-label contains the visible text (WCAG 2.5.3) plus the course code; aria-pressed gives the state.
 */
export function PlanToggle({
  course,
  plan,
  save,
  compact = false,
}: {
  course: Pick<Course, "code" | "offered" | "rule">;
  plan: Plan;
  save: (plan: Plan) => void;
  compact?: boolean;
}) {
  const added = termOf(plan, course.code) !== undefined;
  const { code } = course;
  const [text, label] = compact
    ? added
      ? ["In plan", `In plan: ${code}`]
      : ["+ Add", `Add ${code} to my plan`]
    : added
      ? ["In my plan", `In my plan: ${code}`]
      : ["Add to my plan", `Add to my plan: ${code}`];
  return (
    <button
      type="button"
      className={compact ? styles.compact : styles.full}
      aria-pressed={added}
      aria-label={label}
      onClick={() => save(added ? removeCourse(plan, code) : addCourse(plan, course))}
    >
      {text}
    </button>
  );
}
