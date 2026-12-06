import { usePlan } from "../lib/plan.ts";

/** The nav's "Schedule" text and count badge of planned courses, read as "Schedule, 3 courses". */
export function PlanNavLabel({ calendarYear }: { calendarYear: string }) {
  const [plan] = usePlan(calendarYear);
  const count =
    plan?.terms.filter((t) => t.status === "planned").flatMap((t) => t.courses).length ?? 0;
  if (count === 0) return "Schedule";
  // The whole name is one hidden string: split across elements, it gains a space before the comma.
  return (
    <>
      <span aria-hidden="true">Schedule</span>
      <span className="visually-hidden">
        Schedule, {count} {count === 1 ? "course" : "courses"}
      </span>
      <span className="count" aria-hidden="true">
        {count}
      </span>
    </>
  );
}
