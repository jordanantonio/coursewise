import {
  addPlanProgram,
  evaluateProgram,
  findProgram,
  type Plan,
  type PlanProgram,
  type Program,
  type ProgramCourse,
  type ResultState,
  removePlanProgram,
  setPlanProgram,
} from "@coursewise/core";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { calendarLabel, courseSlug } from "../lib/course-format.ts";
import styles from "./DegreeProgress.module.css";
import { icons } from "./RequirementLines.tsx";

const stateWords: Record<ResultState, string> = {
  met: "Looks covered",
  notMet: "In progress",
  manual: "Check yourself",
};

interface ProgramMeta {
  id: string;
  title: string;
  years: string[];
}

interface DegreeProgressProps {
  plan: Plan;
  courses: readonly ProgramCourse[];
  programs: readonly Program[];
  availableCodes: ReadonlySet<string>;
  /** Saves the plan with changed programs; `label` is announced. */
  onChange: (next: Plan, label: string) => void;
}

const visuallyHidden = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clipPath: "inset(50%)",
  whiteSpace: "nowrap",
} as const;

const domId = (id: string) => id.replace(/[^a-z0-9]+/gi, "-");

const useIsomorphicLayoutEffect = typeof document !== "undefined" ? useLayoutEffect : useEffect;

/**
 * Advisory degree-progress section on My Plan.
 * Lets a student choose a primary program and entry calendar year, add more (e.g. a minor),
 * and see how their planned courses allocate across each program's requirement groups without
 * silently falling back across calendar years.
 */
export function DegreeProgress({
  plan,
  courses,
  programs,
  availableCodes,
  onChange,
}: DegreeProgressProps) {
  const uniquePrograms = new Map<string, ProgramMeta>();
  for (const program of programs) {
    const existing = uniquePrograms.get(program.id);
    if (existing) {
      existing.years.push(program.calendarYear);
    } else {
      uniquePrograms.set(program.id, {
        id: program.id,
        title: program.title,
        years: [program.calendarYear],
      });
    }
  }
  for (const entry of uniquePrograms.values()) {
    entry.years.sort((a, b) => b.localeCompare(a));
  }
  const titleOf = (id: string) => uniquePrograms.get(id)?.title ?? id;
  const preferredYear = (meta: ProgramMeta) =>
    meta.years.includes(plan.calendarYear)
      ? plan.calendarYear
      : (meta.years[0] ?? plan.calendarYear);

  const [selected, ...additional] = plan.programs ?? [];
  const selectedMeta = selected ? uniquePrograms.get(selected.id) : undefined;
  const chosen = new Set((plan.programs ?? []).map((p) => p.id));
  const addable = [...uniquePrograms.values()].filter((p) => !chosen.has(p.id));
  const [toAdd, setToAdd] = useState("");
  const addId = addable.some((p) => p.id === toAdd) ? toAdd : (addable[0]?.id ?? "");
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Removing an additional program unmounts its section and Remove button: move focus to the
  // section heading after commit (before paint) so keyboard focus doesn't fall back to body.
  const [refocusHeading, setRefocusHeading] = useState(0);
  useIsomorphicLayoutEffect(() => {
    if (refocusHeading > 0) headingRef.current?.focus();
  }, [refocusHeading]);

  const handleProgramChange = (id: string) => {
    if (!id) {
      onChange(setPlanProgram(plan, undefined), "Primary program cleared");
      return;
    }
    const meta = uniquePrograms.get(id);
    if (!meta) return;
    const year = preferredYear(meta);
    onChange(
      setPlanProgram(plan, { id, entryYear: year }),
      `Selected ${meta.title} (${calendarLabel(year)} calendar)`,
    );
  };

  const handleYearChange = (program: PlanProgram, entryYear: string) => {
    const next = { id: program.id, entryYear };
    onChange(
      program === selected ? setPlanProgram(plan, next) : addPlanProgram(plan, next),
      `Entry calendar changed to ${calendarLabel(entryYear)} for ${titleOf(program.id)}`,
    );
  };

  const handleAdd = () => {
    const meta = uniquePrograms.get(addId);
    if (!meta) return;
    const year = preferredYear(meta);
    onChange(
      addPlanProgram(plan, { id: meta.id, entryYear: year }),
      `Added ${meta.title} (${calendarLabel(year)} calendar)`,
    );
  };

  return (
    <section className={styles.tile} aria-labelledby="degree-heading">
      <div className={styles.head}>
        <h2 id="degree-heading" ref={headingRef} tabIndex={-1}>
          Degree progress
        </h2>
        <div className={styles.controls}>
          <label className={styles.field} htmlFor="program-select">
            <span className={styles.fieldLabel}>Program</span>
            <select
              id="program-select"
              className={styles.select}
              value={selected?.id ?? ""}
              onChange={(e) => handleProgramChange(e.target.value)}
            >
              <option value="">No program selected</option>
              {[...uniquePrograms.values()].map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
              {selected && !selectedMeta && <option value={selected.id}>{selected.id}</option>}
            </select>
          </label>
          {selected && (
            <EntryYearSelect
              id="entry-year-select"
              program={selected}
              meta={selectedMeta}
              onChange={(year) => handleYearChange(selected, year)}
            />
          )}
        </div>
      </div>

      {!selected ? (
        <p className={styles.quiet}>
          Choose a program and entry calendar year to see how your planned courses line up with its
          requirements.
        </p>
      ) : (
        <ProgramResult
          plan={plan}
          programs={programs}
          courses={courses}
          program={selected}
          availableCodes={availableCodes}
        />
      )}

      {additional.map((program) => {
        const title = titleOf(program.id);
        const headingId = `program-${domId(program.id)}`;
        return (
          <section key={program.id} className={styles.extra} aria-labelledby={headingId}>
            <div className={styles.head}>
              <h3 id={headingId} className={styles.extraTitle}>
                {title}
              </h3>
              <div className={styles.controls}>
                <EntryYearSelect
                  id={`entry-year-${domId(program.id)}`}
                  program={program}
                  meta={uniquePrograms.get(program.id)}
                  hiddenSuffix={` for ${title}`}
                  onChange={(year) => handleYearChange(program, year)}
                />
                <button
                  type="button"
                  className={styles.button}
                  aria-label={`Remove ${title}`}
                  onClick={() => {
                    onChange(removePlanProgram(plan, program.id), `Removed ${title}`);
                    setRefocusHeading((n) => n + 1);
                  }}
                >
                  Remove
                </button>
              </div>
            </div>
            <ProgramResult
              plan={plan}
              programs={programs}
              courses={courses}
              program={program}
              availableCodes={availableCodes}
            />
          </section>
        );
      })}

      {selected && addable.length > 0 && (
        <form
          className={styles.addForm}
          onSubmit={(e) => {
            e.preventDefault();
            handleAdd();
          }}
        >
          <label className={styles.field} htmlFor="add-program-select">
            <span className={styles.fieldLabel}>Add another program, like a minor</span>
            <select
              id="add-program-select"
              className={styles.select}
              value={addId}
              onChange={(e) => setToAdd(e.target.value)}
            >
              {addable.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className={styles.button}>
            Add program
          </button>
        </form>
      )}
    </section>
  );
}

function EntryYearSelect({
  id,
  program,
  meta,
  hiddenSuffix,
  onChange,
}: {
  id: string;
  program: PlanProgram;
  meta: ProgramMeta | undefined;
  hiddenSuffix?: string;
  onChange: (entryYear: string) => void;
}) {
  const years = [
    ...(meta?.years ?? []),
    ...(meta?.years.includes(program.entryYear) ? [] : [program.entryYear]),
  ];
  return (
    <label className={styles.field} htmlFor={id}>
      <span className={styles.fieldLabel}>
        Entry calendar
        {hiddenSuffix && <span style={visuallyHidden}>{hiddenSuffix}</span>}
      </span>
      <select
        id={id}
        className={styles.select}
        value={program.entryYear}
        onChange={(e) => onChange(e.target.value)}
      >
        {years.map((year) => (
          <option key={year} value={year}>
            {calendarLabel(year)}
            {meta?.years.includes(year) ? "" : " (not loaded)"}
          </option>
        ))}
      </select>
    </label>
  );
}

function ProgramResult({
  plan,
  programs,
  courses,
  program,
  availableCodes,
}: {
  plan: Plan;
  programs: readonly Program[];
  courses: readonly ProgramCourse[];
  program: PlanProgram;
  availableCodes: ReadonlySet<string>;
}) {
  const progress = evaluateProgram(
    findProgram(programs, program.id, program.entryYear),
    plan,
    courses,
    program,
  );
  return (
    <>
      <div className={styles.summaryRow}>
        <img src={icons[progress.state]} alt="" width={18} height={18} />
        <p className={styles.summary}>
          <strong className={styles[progress.state]}>{stateWords[progress.state]}.</strong>{" "}
          {progress.summary}
        </p>
      </div>

      {progress.excludedDuplicates.length > 0 && (
        <ul className={styles.notes}>
          {progress.excludedDuplicates.map((item) => (
            <li key={`${item.course}-${item.excludedBy}`} className={styles.note}>
              {item.course} isn't counted for additional credit because it excludes{" "}
              {item.excludedBy}.
            </li>
          ))}
        </ul>
      )}

      {progress.unknownCourses.length > 0 && (
        <p className={styles.note}>
          Not counted (missing from loaded catalogue): {progress.unknownCourses.join(", ")}.
        </p>
      )}

      {progress.groups.length > 0 && (
        <ul className={styles.groups}>
          {progress.groups.map((group) => (
            <li key={group.id} className={styles.group}>
              <img src={icons[group.state]} alt="" width={18} height={18} />
              <div className={styles.groupText}>
                <div className={styles.groupHeader}>
                  <strong className={styles.groupTitle}>{group.label}</strong>
                  {group.unitsEarned !== null && group.unitsRequired !== null && (
                    <span className={styles.units}>
                      {group.kind === "cap"
                        ? `${group.unitsEarned} / max ${group.unitsRequired} units`
                        : `${group.unitsEarned} / ${group.unitsRequired} units`}
                    </span>
                  )}
                </div>
                <p className={styles.detail}>
                  <strong className={styles[group.state]}>{stateWords[group.state]}.</strong>{" "}
                  {group.detail}
                </p>
                {group.courses.length > 0 && (
                  <p className={styles.courseList}>
                    Counted from your plan:{" "}
                    <CourseLinkList codes={group.courses} availableCodes={availableCodes} />
                  </p>
                )}
                {group.missingCourses.length > 0 && (
                  <p className={styles.courseList}>
                    Missing required:{" "}
                    <CourseLinkList codes={group.missingCourses} availableCodes={availableCodes} />
                  </p>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {progress.program && (
        <div className={styles.source}>
          <span className={styles.sourceLabel}>
            Official {calendarLabel(progress.program.calendarYear)} calendar
          </span>
          <span>“{progress.program.wording}”</span>
          <a
            href={`/roadmap?program=${encodeURIComponent(progress.program.id)}&year=${encodeURIComponent(progress.program.calendarYear)}`}
          >
            View {progress.program.title} prerequisite roadmap
          </a>
          <a href={progress.program.officialUrl}>
            See official {calendarLabel(progress.program.calendarYear)} program rules
          </a>
          <span className={styles.advisory}>
            Advisory only — verify graduation requirements against the official calendar and an
            academic advisor.
          </span>
        </div>
      )}
    </>
  );
}

function CourseLinkList({
  codes,
  availableCodes,
}: {
  codes: string[];
  availableCodes: ReadonlySet<string>;
}) {
  return codes.map((code, index) => (
    <span key={code}>
      {index > 0 ? ", " : ""}
      {availableCodes.has(code) ? (
        <a className={styles.courseLink} href={`/courses/${courseSlug(code)}`}>
          {code}
        </a>
      ) : (
        <span>{code} (not in this catalogue)</span>
      )}
    </span>
  ));
}
