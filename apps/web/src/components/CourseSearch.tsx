import { type Course, checkCourse, type Plan, searchCourses, summarize } from "@coursewise/core";
import { useEffect, useRef, useState } from "react";
import { calendarLabel, courseFacts, courseSlug } from "../lib/courses.ts";
import { usePlan } from "../lib/plan.ts";
import styles from "./CourseSearch.module.css";
import { PlanToggle } from "./PlanToggle.tsx";
import { CourseStatus, RequirementLines, uncheckedLines } from "./RequirementLines.tsx";

const filters = ["All", "Fall", "Winter", "No prerequisites"] as const;
type Filter = (typeof filters)[number];

const matchesFilter = (course: Course, filter: Filter) =>
  filter === "All" ||
  (filter === "No prerequisites"
    ? course.prerequisiteWording === null
    : course.offered.includes(filter));

const count = (n: number, query: string) =>
  query === ""
    ? `${n} ${n === 1 ? "course" : "courses"}`
    : `${n} ${n === 1 ? "course matches" : "courses match"} “${query}”`;

/**
 * Courses screen island: results, filter pills and the selected-course panel.
 * The search form lives in the page's title tile (see pages/index.astro); this takes it over by id.
 * The query is kept in `?q=` so searches can be shared and the back button works.
 */
export function CourseSearch({ courses, formId }: { courses: Course[]; formId: string }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("All");
  const [selected, setSelected] = useState<string | null>(null);
  const allPill = useRef<HTMLButtonElement>(null);
  // One calendar year per data file, so every course shares it.
  const [plan, save] = usePlan(courses[0]?.calendarYear ?? "");

  useEffect(() => {
    const form = document.getElementById(formId) as HTMLFormElement;
    const input = form.elements.namedItem("q") as HTMLInputElement;
    const fromUrl = () => {
      const q = new URLSearchParams(location.search).get("q")?.trim() ?? "";
      input.value = q;
      setQuery(q);
      setSelected(null);
    };
    const onSubmit = (event: SubmitEvent) => {
      event.preventDefault();
      const q = input.value.trim();
      history.pushState(null, "", q ? `?${new URLSearchParams({ q })}` : location.pathname);
      setQuery(q);
      setSelected(null);
    };
    fromUrl();
    form.addEventListener("submit", onSubmit);
    addEventListener("popstate", fromUrl);
    return () => {
      form.removeEventListener("submit", onSubmit);
      removeEventListener("popstate", fromUrl);
    };
  }, [formId]);

  const found = searchCourses(courses, query);
  const shown = found.filter((course) => matchesFilter(course, filter));
  // An exact code match sorts first, so it is selected by default.
  const current = shown.find((course) => course.code === selected) ?? shown[0];

  if (found.length === 0) {
    return (
      <section className={`${styles.tile} ${styles.main}`} aria-labelledby="results-heading">
        <h2 id="results-heading" className={styles.heading}>
          No courses match “{query}”
        </h2>
        <ul className={styles.hints}>
          <li>Check the code, or try part of the title.</li>
          <li>The course may not be in this calendar year.</li>
        </ul>
      </section>
    );
  }

  return (
    <div className={styles.body}>
      <section className={`${styles.tile} ${styles.main}`} aria-labelledby="results-heading">
        <div className={styles.bar}>
          <h2 id="results-heading" className={styles.heading}>
            {count(shown.length, query)}
          </h2>
          <fieldset aria-label="Show only" className={styles.pills}>
            {filters.map((f) => (
              <button
                key={f}
                ref={f === "All" ? allPill : undefined}
                type="button"
                className={styles.pill}
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
              >
                {f}
              </button>
            ))}
          </fieldset>
        </div>
        {shown.length > 0 ? (
          <ul className={styles.rows}>
            {shown.map((course) => (
              <CourseRow
                key={course.code}
                course={course}
                current={course === current}
                onSelect={() => setSelected(course.code)}
                plan={plan}
                save={save}
              />
            ))}
          </ul>
        ) : (
          <p className={styles.empty}>
            Nothing matches that filter.{" "}
            <button
              type="button"
              className={styles.showAll}
              onClick={() => {
                setFilter("All");
                allPill.current?.focus();
              }}
            >
              Show all
            </button>
          </p>
        )}
      </section>
      {current && <CoursePanel course={current} plan={plan} save={save} />}
    </div>
  );
}

interface PlanProps {
  /** null until the plan has been read from this browser: no results or toggles yet. */
  plan: Plan | null;
  save: (plan: Plan) => void;
}

function CourseRow({
  course,
  current,
  onSelect,
  plan,
  save,
}: PlanProps & {
  course: Course;
  current: boolean;
  onSelect: () => void;
}) {
  return (
    <li className={styles.row}>
      <button
        type="button"
        className={styles.rowButton}
        aria-current={current || undefined}
        onClick={onSelect}
      >
        <span className={styles.code} data-code>
          {course.code}
        </span>
        <span className={styles.rowText}>
          <span className={styles.title}>{course.title}</span>
          <span className={styles.terms}>{course.offered.join(", ")}</span>
        </span>
        {plan && <CourseStatus summary={summarize(checkCourse(course, plan))} />}
      </button>
      {plan && <PlanToggle course={course} plan={plan} save={save} compact />}
    </li>
  );
}

function CoursePanel({ course, plan, save }: PlanProps & { course: Course }) {
  const calendar = `${calendarLabel(course.calendarYear)} calendar`;
  return (
    <aside
      className={`${styles.tile} ${styles.side}`}
      aria-label="Selected course"
      aria-live="polite"
    >
      <div className={styles.panelHead}>
        <span className={styles.panelCode}>{course.code}</span>
        <h2 className={styles.panelTitle}>{course.title}</h2>
        <span className={styles.facts}>{courseFacts(course)}</span>
      </div>
      <div>
        <h3 className={styles.subheading}>
          {plan ? "Prerequisites, checked against your plan" : "Prerequisites"}
        </h3>
        <RequirementLines lines={plan ? checkCourse(course, plan) : uncheckedLines(course)} />
        {course.prerequisiteWording !== null && (
          <div className={styles.wording}>
            <span className={styles.wordingLabel}>Official wording</span>
            <span>“{course.prerequisiteWording}”</span>
            <a href={course.officialUrls.calendar}>See it in the {calendar}</a>
          </div>
        )}
      </div>
      {plan && <PlanToggle course={course} plan={plan} save={save} />}
      <a className={styles.secondary} href={`/courses/${courseSlug(course.code)}`}>
        Full course page
      </a>
    </aside>
  );
}
