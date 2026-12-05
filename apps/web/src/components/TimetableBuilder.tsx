import {
  availableTerms,
  type Course,
  formatSectionMeetings,
  formatTime,
  generateTimetables,
  type Meeting,
  type Section,
  type Term,
  termLabel,
  termOrder,
  type Weekday,
  weekdays,
} from "@coursewise/core";
import { useEffect, useMemo, useState } from "react";
import { courseSlug } from "../lib/courses.ts";
import { usePlan } from "../lib/plan.ts";
import { icons } from "./RequirementLines.tsx";
import styles from "./TimetableBuilder.module.css";

const visuallyHidden = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clipPath: "inset(50%)",
  whiteSpace: "nowrap",
} as const;

const dayNames: Record<Weekday, string> = {
  Mon: "Monday",
  Tue: "Tuesday",
  Wed: "Wednesday",
  Thu: "Thursday",
  Fri: "Friday",
  Sat: "Saturday",
  Sun: "Sunday",
};

const baseDays: readonly Weekday[] = ["Mon", "Tue", "Wed", "Thu", "Fri"];

type TimetableCourse = Pick<Course, "code" | "title" | "calendarYear">;

interface DayBlock {
  section: Section;
  meeting: Meeting;
}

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
  const [plan] = usePlan(calendarYear);
  const byCode = useMemo(() => new Map(courses.map((c) => [c.code, c])), [courses]);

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
  const [pinned, setPinned] = useState<Record<string, string>>({});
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

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset pins and index when active term changes
  useEffect(() => {
    setPinned({});
    setOptionIndex(0);
  }, [activeTerm ? termOrder(activeTerm) : -1]);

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

  const visibleDays = useMemo(() => {
    if (!currentOption) return baseDays;
    const extras = currentOption.activeDays.filter((d) => !baseDays.includes(d));
    return extras.length > 0
      ? weekdays.filter((d) => baseDays.includes(d) || extras.includes(d))
      : baseDays;
  }, [currentOption]);

  const blocksByDay = useMemo(() => {
    const map = new Map<Weekday, DayBlock[]>(visibleDays.map((d) => [d, []]));
    if (!currentOption) return map;
    for (const sec of currentOption.sections) {
      for (const meeting of sec.meetings) {
        for (const day of meeting.days) {
          map.get(day)?.push({ section: sec, meeting });
        }
      }
    }
    for (const list of map.values()) {
      list.sort(
        (a, b) =>
          a.meeting.startMinutes - b.meeting.startMinutes ||
          a.section.courseCode.localeCompare(b.section.courseCode),
      );
    }
    return map;
  }, [currentOption, visibleDays]);

  const tbaSections = useMemo(
    () => currentOption?.sections.filter((s) => s.meetings.length === 0) ?? [],
    [currentOption],
  );

  const selectTerm = (order: number) => {
    setSelectedTermOrder(order);
    const chosen = termChoices.find((t) => termOrder(t) === order);
    if (chosen) announce(`Showing timetable for ${termLabel(chosen)}.`);
  };

  const updatePin = (slotKey: string, sectionId: string, label: string) => {
    setPinned((prev) => {
      const next = { ...prev };
      if (!sectionId) {
        delete next[slotKey];
      } else {
        next[slotKey] = sectionId;
      }
      return next;
    });
    setOptionIndex(0);
    announce(label);
  };

  const clearPins = () => {
    setPinned({});
    setOptionIndex(0);
    announce("Cleared all pinned section choices.");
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

      {plan && activeTerm && plannedCodes.length === 0 && (
        <section className={`${styles.tile} ${styles.empty}`} aria-labelledby="empty-heading">
          <h2 id="empty-heading">No courses planned for {termLabel(activeTerm)}</h2>
          <p className={styles.quiet}>
            Add courses to {termLabel(activeTerm)} in your plan, or switch to another term above to
            compare schedules.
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
                <div className={styles.weekGrid}>
                  {visibleDays.map((day) => {
                    const blocks = blocksByDay.get(day) ?? [];
                    return (
                      <div key={day} className={styles.dayCol}>
                        <h3 className={styles.dayHeading}>{dayNames[day]}</h3>
                        {blocks.length === 0 ? (
                          <p className={styles.dayEmpty}>No classes</p>
                        ) : (
                          <ol className={styles.dayList}>
                            {blocks.map(({ section, meeting }) => {
                              const course = byCode.get(section.courseCode);
                              return (
                                <li
                                  key={`${section.id}-${meeting.startMinutes}`}
                                  className={styles.block}
                                >
                                  <span className={styles.blockTime}>
                                    {formatTime(meeting.startMinutes)}–
                                    {formatTime(meeting.endMinutes)}
                                  </span>
                                  {course ? (
                                    <a
                                      className={styles.blockCode}
                                      href={`/courses/${courseSlug(section.courseCode)}`}
                                    >
                                      {section.courseCode}
                                    </a>
                                  ) : (
                                    <strong className={styles.blockCode}>
                                      {section.courseCode}
                                    </strong>
                                  )}
                                  <span className={styles.blockMeta}>
                                    {section.component} {section.section}
                                    {meeting.location ? ` · ${meeting.location}` : ""}
                                  </span>
                                </li>
                              );
                            })}
                          </ol>
                        )}
                      </div>
                    );
                  })}
                </div>

                {tbaSections.length > 0 && (
                  <div className={styles.tba}>
                    <h3 className={styles.tbaHeading}>Asynchronous / times TBA</h3>
                    <ul className={styles.tbaList}>
                      {tbaSections.map((sec) => {
                        const course = byCode.get(sec.courseCode);
                        return (
                          <li key={sec.id}>
                            {course ? (
                              <a
                                className={styles.courseLink}
                                href={`/courses/${courseSlug(sec.courseCode)}`}
                              >
                                {sec.courseCode}
                              </a>
                            ) : (
                              <strong>{sec.courseCode}</strong>
                            )}{" "}
                            · {sec.component} {sec.section} (Times TBA / Asynchronous)
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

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
