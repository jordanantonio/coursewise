import {
  evaluateProgram,
  findProgram,
  type Plan,
  type PlanProgram,
  type Program,
  type ProgramCourse,
  type ResultState,
} from "@coursewise/core";
import { calendarLabel, courseSlug } from "../lib/course-format.ts";
import styles from "./DegreeProgress.module.css";
import { icons } from "./RequirementLines.tsx";

const stateWords: Record<ResultState, string> = {
  met: "Looks covered",
  notMet: "In progress",
  manual: "Check yourself",
};

interface DegreeProgressProps {
  plan: Plan;
  courses: readonly ProgramCourse[];
  programs: readonly Program[];
  availableCodes: ReadonlySet<string>;
  onSelectProgram: (program: PlanProgram | undefined, label: string) => void;
}

/**
 * Advisory degree-progress section on My Plan.
 * Lets a student choose a program and entry calendar year and see how their planned courses
 * allocate across requirement groups without silently falling back across calendar years.
 */
export function DegreeProgress({
  plan,
  courses,
  programs,
  availableCodes,
  onSelectProgram,
}: DegreeProgressProps) {
  const uniquePrograms = new Map<string, { id: string; title: string; years: string[] }>();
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

  const selected = plan.program;
  const selectedMeta = selected ? uniquePrograms.get(selected.id) : undefined;
  const yearsForSelected = selected
    ? [
        ...(selectedMeta?.years ?? []),
        ...(selectedMeta?.years.includes(selected.entryYear) ? [] : [selected.entryYear]),
      ]
    : [];

  const matchedProgram = selected ? findProgram(programs, selected.id, selected.entryYear) : null;
  const progress = selected ? evaluateProgram(matchedProgram, plan, courses, selected) : null;

  const handleProgramChange = (id: string) => {
    if (!id) {
      onSelectProgram(undefined, "Degree program cleared");
      return;
    }
    const meta = uniquePrograms.get(id);
    if (!meta) return;
    const preferredYear = meta.years.includes(plan.calendarYear)
      ? plan.calendarYear
      : (meta.years[0] ?? plan.calendarYear);
    onSelectProgram(
      { id, entryYear: preferredYear },
      `Selected ${meta.title} (${calendarLabel(preferredYear)} calendar)`,
    );
  };

  const handleYearChange = (entryYear: string) => {
    if (!selected) return;
    const title = selectedMeta?.title ?? selected.id;
    onSelectProgram(
      { id: selected.id, entryYear },
      `Entry calendar changed to ${calendarLabel(entryYear)} for ${title}`,
    );
  };

  return (
    <section className={styles.tile} aria-labelledby="degree-heading">
      <div className={styles.head}>
        <h2 id="degree-heading">Degree progress</h2>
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
            <label className={styles.field} htmlFor="entry-year-select">
              <span className={styles.fieldLabel}>Entry calendar</span>
              <select
                id="entry-year-select"
                className={styles.select}
                value={selected.entryYear}
                onChange={(e) => handleYearChange(e.target.value)}
              >
                {yearsForSelected.map((year) => {
                  const loaded = Boolean(selectedMeta?.years.includes(year));
                  return (
                    <option key={year} value={year}>
                      {calendarLabel(year)}
                      {loaded ? "" : " (not loaded)"}
                    </option>
                  );
                })}
              </select>
            </label>
          )}
        </div>
      </div>

      {!progress ? (
        <p className={styles.quiet}>
          Choose a program and entry calendar year to see how your planned courses line up with its
          requirements.
        </p>
      ) : (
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
                        <CourseLinkList
                          codes={group.missingCourses}
                          availableCodes={availableCodes}
                        />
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
      )}
    </section>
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
