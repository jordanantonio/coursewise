import {
  availableTerms,
  type Course,
  clearPinnedSections,
  formatSectionMeetings,
  generateTimetables,
  pinnedSectionsForTerm,
  type Section,
  setPinnedSection,
  type Term,
  termLabel,
  termOrder,
} from "@coursewise/core";
import { useEffect, useMemo, useState } from "react";
import { courseSlug } from "../lib/course-format.ts";
import { calendarFile } from "../lib/ics.ts";
import { usePlan } from "../lib/plan.ts";
import { icons } from "./RequirementLines.tsx";
import styles from "./TimetableBuilder.module.css";
import { TimetableGrid } from "./TimetableGrid.tsx";

const visuallyHidden = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clipPath: "inset(50%)",
  whiteSpace: "nowrap",
} as const;

type TimetableCourse = Pick<Course, "code" | "title" | "calendarYear">;

/**
 * Timetable builder (/timetable): compares conflict-free schedule options for the courses
 * in a student's selected term, lets them pin specific sections, and flags time conflicts.
 */
export function TimetableBuilder({
  courses,
  sections,
}: {
  courses: TimetableCourse[];
  sections: Section[];
}) {
  const calendarYear = courses[0]?.calendarYear ?? "";
  const [plan, save, storageError] = usePlan(calendarYear);
  const termChoices = useMemo(() => {
    const map = new Map<number, Term>();
    for (const t of availableTerms(sections)) map.set(termOrder(t), t);
    for (const entry of plan?.terms ?? []) {
      const order = termOrder(entry.term);
      if (!map.has(order)) map.set(order, entry.term);
    }
    return [...map.entries()].toSorted(([a], [b]) => a - b).map(([, t]) => t);
  }, [sections, plan]);

  const [selectedTermOrder, setSelectedTermOrder] = useState<number | null>(null);
  const [selectedView, setSelectedView] = useState("List");
  const [optionIndex, setOptionIndex] = useState(0);
  const [announcement, setAnnouncement] = useState({ text: "", n: 0 });
  const announce = (text: string) => setAnnouncement(({ n }) => ({ text, n: n + 1 }));

  // Default to the student's first planned term with courses (or first available term).
  const activeTerm = useMemo<Term | null>(() => {
    if (selectedTermOrder !== null) {
      const explicit = termChoices.find((t) => termOrder(t) === selectedTermOrder);
      if (explicit) return explicit;
    }
    const plannedTerm = plan?.terms.find((t) => t.status === "planned" && t.courses.length > 0);
    if (plannedTerm) return plannedTerm.term;
    const anyTerm = plan?.terms.find((t) => t.courses.length > 0);
    if (anyTerm) return anyTerm.term;
    return termChoices[0] ?? null;
  }, [selectedTermOrder, termChoices, plan]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset the option index when the active term changes
  useEffect(() => {
    setOptionIndex(0);
  }, [activeTerm ? termOrder(activeTerm) : -1]);

  // Pins are saved in the plan per term, so they survive reloads and plan export and import.
  const pinned = useMemo(
    () => (plan && activeTerm ? pinnedSectionsForTerm(plan, activeTerm) : {}),
    [plan, activeTerm],
  );

  const plannedCodes = useMemo(() => {
    if (!plan || !activeTerm) return [];
    const targetOrder = termOrder(activeTerm);
    return plan.terms.find((t) => termOrder(t.term) === targetOrder)?.courses ?? [];
  }, [plan, activeTerm]);

  const result = useMemo(() => {
    if (!activeTerm || plannedCodes.length === 0) return null;
    return generateTimetables(plannedCodes, activeTerm, sections, { pinned });
  }, [activeTerm, plannedCodes, sections, pinned]);

  const clampedIndex =
    result && result.options.length > 0 ? Math.min(optionIndex, result.options.length - 1) : 0;
  const currentOption = result?.options[clampedIndex] ?? null;
  const pinnedCount = Object.keys(pinned).length;

  const selectTerm = (order: number) => {
    setSelectedTermOrder(order);
    const chosen = termChoices.find((t) => termOrder(t) === order);
    if (chosen) announce(`Showing timetable for ${termLabel(chosen)}.`);
  };

  const updatePin = (slotKey: string, sectionId: string, label: string) => {
    if (!plan || !activeTerm) return;
    save(setPinnedSection(plan, activeTerm, slotKey, sectionId));
    setOptionIndex(0);
    announce(label);
  };

  const clearPins = () => {
    if (!plan || !activeTerm) return;
    save(clearPinnedSections(plan, activeTerm));
    setOptionIndex(0);
    announce(`Cleared pinned section choices for ${termLabel(activeTerm)}.`);
  };

  const stepOption = (nextIndex: number) => {
    if (!result) return;
    setOptionIndex(nextIndex);
    const opt = result.options[nextIndex];
    if (opt) {
      announce(`Showing option ${nextIndex + 1} of ${result.options.length}. ${opt.summary}.`);
    }
  };

  return (
    <>
      <section className={`${styles.tile} ${styles.titleTile}`}>
        <div className={styles.titleText}>
          <h1>Timetable</h1>
          <p>
            {plan && activeTerm
              ? `Compare conflict-free schedule options for ${termLabel(activeTerm)}.`
              : "Compare schedule options and spot time conflicts for courses in your plan."}
          </p>
          <p role="status" aria-atomic="true" style={visuallyHidden}>
            {announcement.text && <span key={announcement.n}>{announcement.text}</span>}
          </p>
          {storageError && (
            <p role="alert" className={styles.error}>
              {storageError}
            </p>
          )}
        </div>
        {plan && termChoices.length > 0 && activeTerm && (
          <label className={styles.termField} htmlFor="timetable-term">
            <span className={styles.fieldLabel}>Term</span>
            <select
              id="timetable-term"
              className={styles.select}
              value={termOrder(activeTerm)}
              onChange={(e) => selectTerm(Number(e.target.value))}
            >
              {termChoices.map((t) => {
                const count =
                  plan.terms.find((entry) => termOrder(entry.term) === termOrder(t))?.courses
                    .length ?? 0;
                return (
                  <option key={termOrder(t)} value={termOrder(t)}>
                    {termLabel(t)}
                    {count > 0 ? ` (${count} ${count === 1 ? "course" : "courses"})` : ""}
                  </option>
                );
              })}
            </select>
          </label>
        )}
      </section>

      {plan && plannedCodes.length === 0 && (
        <section className={`${styles.tile} ${styles.empty}`} aria-labelledby="empty-heading">
          <h2 id="empty-heading">
            {activeTerm
              ? `No courses planned for ${termLabel(activeTerm)}`
              : "No courses planned yet"}
          </h2>
          <p className={styles.quiet}>
            {activeTerm
              ? `Add courses to ${termLabel(activeTerm)} in your plan, or switch to another term above to compare schedules.`
              : "No section schedules are loaded yet. Add a course to your plan to get started."}
          </p>
          <div className={styles.emptyActions}>
            <a className={styles.primary} href="/">
              Find a course
            </a>
            <a className={styles.secondary} href="/plan">
              Open my plan
            </a>
          </div>
        </section>
      )}

      {plan && activeTerm && result && (
        <div className={styles.body}>
          <section className={`${styles.tile} ${styles.main}`} aria-labelledby="schedule-heading">
            <div className={styles.scheduleHead}>
              <div>
                <h2 id="schedule-heading">Schedule options</h2>
                {currentOption && (
                  <p className={styles.optionMeta}>
                    Option {clampedIndex + 1} of {result.options.length}
                    {result.truncated ? "+" : ""} · {currentOption.summary}
                  </p>
                )}
              </div>
              {result.options.length > 1 && (
                <div className={styles.pager}>
                  <button
                    type="button"
                    className={styles.secondary}
                    disabled={clampedIndex === 0}
                    onClick={() => stepOption(clampedIndex - 1)}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    className={styles.secondary}
                    disabled={clampedIndex >= result.options.length - 1}
                    onClick={() => stepOption(clampedIndex + 1)}
                  >
                    Next
                  </button>
                </div>
              )}
            </div>

            {result.missingCourses.length > 0 && (
              <div className={styles.notice}>
                <img src={icons.manual} alt="" width={18} height={18} />
                <p>
                  <strong className={styles.manual}>Check yourself.</strong> No section times are
                  loaded for {termLabel(activeTerm)}: {result.missingCourses.join(", ")}.
                </p>
              </div>
            )}

            {result.options.length === 0 && result.slots.length > 0 && (
              <div className={styles.conflictBox} role="alert">
                <div className={styles.conflictHead}>
                  <img src={icons.notMet} alt="" width={18} height={18} />
                  <p>
                    <strong className={styles.notMet}>Time conflict.</strong> No conflict-free
                    schedule fits these courses with the current section choices.
                  </p>
                </div>
                {result.sampleConflicts.length > 0 && (
                  <ul className={styles.conflictList}>
                    {result.sampleConflicts.map((c) => (
                      <li key={`${c.first.id}-${c.second.id}`}>{c.detail}</li>
                    ))}
                  </ul>
                )}
                {pinnedCount > 0 && (
                  <button
                    type="button"
                    className={`${styles.secondary} ${styles.conflictAction}`}
                    onClick={clearPins}
                  >
                    Clear pinned sections
                  </button>
                )}
              </div>
            )}

            {currentOption && (
              <>
                <div className={styles.controls}>
                  <fieldset aria-label="Schedule view" className={styles.pager}>
                    {["List", "Weekly grid"].map((view) => (
                      <button
                        type="button"
                        key={view}
                        className={styles.secondary}
                        aria-pressed={view === selectedView}
                        onClick={() => setSelectedView(view)}
                      >
                        {view}
                      </button>
                    ))}
                  </fieldset>
                  {currentOption.sections.some((s) => s.meetings.length) && (
                    <button
                      type="button"
                      className={styles.secondary}
                      onClick={() => {
                        const filename = `coursewise-${activeTerm.season.toLowerCase()}-${activeTerm.year}-option-${clampedIndex + 1}.ics`;
                        const url = URL.createObjectURL(
                          new Blob([calendarFile(currentOption, activeTerm, courses, new Date())], {
                            type: "text/calendar;charset=utf-8",
                          }),
                        );
                        const link = document.createElement("a");
                        link.href = url;
                        link.download = filename;
                        link.click();
                        setTimeout(() => URL.revokeObjectURL(url), 1000);
                        announce(`Started downloading ${filename}.`);
                      }}
                    >
                      Download .ics
                    </button>
                  )}
                </div>
                <TimetableGrid
                  option={currentOption}
                  courses={courses}
                  weekly={selectedView === "Weekly grid"}
                />
                <p className={styles.advisory}>
                  Advisory only — verify live seat availability and registration rules in your
                  university's registration system.
                </p>
              </>
            )}
          </section>

          <aside className={`${styles.tile} ${styles.side}`} aria-labelledby="sections-heading">
            <div className={styles.sideHead}>
              <h2 id="sections-heading">Section choices</h2>
              {pinnedCount > 0 && (
                <button type="button" className={styles.resetLink} onClick={clearPins}>
                  Reset pins
                </button>
              )}
            </div>
            <p className={styles.quiet}>
              Pin a lecture or lab section to narrow the generated schedule options.
            </p>
            {result.slots.length === 0 ? (
              <p className={styles.quiet}>No scheduled sections loaded for this term.</p>
            ) : (
              <ul className={styles.slotList}>
                {result.slots.map((slot) => {
                  const selectId = `pin-${courseSlug(slot.courseCode)}-${slot.component.toLowerCase()}`;
                  const pinnedId = pinned[slot.key] ?? "";
                  const currentPicked = currentOption?.sections.find(
                    (s) => s.courseCode === slot.courseCode && s.component === slot.component,
                  );
                  return (
                    <li key={slot.key} className={styles.slot}>
                      <label className={styles.slotLabel} htmlFor={selectId}>
                        <strong>{slot.courseCode}</strong> <span>{slot.component}</span>
                      </label>
                      <select
                        id={selectId}
                        className={styles.slotSelect}
                        value={pinnedId}
                        onChange={(e) => {
                          const val = e.target.value;
                          const picked = slot.sections.find((s) => s.id === val);
                          updatePin(
                            slot.key,
                            val,
                            picked
                              ? `Pinned ${slot.courseCode} ${slot.component} ${picked.section}.`
                              : `Unpinned ${slot.courseCode} ${slot.component}.`,
                          );
                        }}
                      >
                        <option value="">
                          Any section ({slot.sections.length})
                          {currentPicked && !pinnedId ? ` — showing ${currentPicked.section}` : ""}
                        </option>
                        {slot.sections.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.section} — {formatSectionMeetings(s)}
                          </option>
                        ))}
                      </select>
                    </li>
                  );
                })}
              </ul>
            )}
          </aside>
        </div>
      )}
    </>
  );
}
