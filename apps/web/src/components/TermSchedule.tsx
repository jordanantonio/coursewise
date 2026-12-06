import {
  type Course,
  clearPinnedSections,
  formatSectionMeetings,
  generateTimetables,
  type Plan,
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
import { icons } from "./RequirementLines.tsx";
import styles from "./TermSchedule.module.css";
import { TimetableGrid } from "./TimetableGrid.tsx";

type ScheduleCourse = Pick<Course, "code" | "title" | "calendarYear">;

interface TermScheduleProps {
  term: Term;
  codes: string[];
  plan: Plan;
  courses: ScheduleCourse[];
  sections: Section[];
  defaultExpanded?: boolean;
  onSavePlan: (next: Plan, label: string) => void;
  onAnnounce?: (text: string) => void;
}

/**
 * Embedded weekly class schedule for a single semester inside My plan.
 * Shows conflict-free schedule options, Weekly grid / List toggle, section pinning, and .ics export.
 */
export function TermSchedule({
  term,
  codes,
  plan,
  courses,
  sections,
  defaultExpanded = false,
  onSavePlan,
  onAnnounce,
}: TermScheduleProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [view, setView] = useState<"Weekly grid" | "List">("Weekly grid");
  const [optionIndex, setOptionIndex] = useState(0);

  const pinned = useMemo(() => pinnedSectionsForTerm(plan, term), [plan, term]);
  const pinnedCount = Object.keys(pinned).length;

  const result = useMemo(
    () => (codes.length > 0 ? generateTimetables(codes, term, sections, { pinned }) : null),
    [codes, term, sections, pinned],
  );

  // Reset option index when the term's courses or pins change.
  const codesKey = codes.join(",");
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset option pager when courses or pins change
  useEffect(() => {
    setOptionIndex(0);
  }, [codesKey, pinnedCount]);

  if (!result || codes.length === 0) return null;

  if (result.slots.length === 0) {
    return (
      <div className={styles.schedule}>
        <p className={styles.quiet}>
          Class meeting times aren't published for {termLabel(term)} yet.
        </p>
      </div>
    );
  }

  const clampedIndex =
    result.options.length > 0 ? Math.min(optionIndex, result.options.length - 1) : 0;
  const currentOption = result.options[clampedIndex] ?? null;
  const termKey = termOrder(term);

  const updatePin = (slotKey: string, sectionId: string, label: string) => {
    onSavePlan(setPinnedSection(plan, term, slotKey, sectionId), label);
    setOptionIndex(0);
  };

  const clearPins = () => {
    onSavePlan(clearPinnedSections(plan, term), `Cleared pinned sections for ${termLabel(term)}.`);
    setOptionIndex(0);
  };

  return (
    <div className={styles.schedule}>
      <div className={styles.header}>
        <div className={styles.titleRow}>
          <h4 className={styles.title}>Weekly class schedule</h4>
          {currentOption ? (
            <span className={styles.meta}>
              Option {clampedIndex + 1} of {result.options.length}
              {result.truncated ? "+" : ""} · {currentOption.summary}
            </span>
          ) : (
            <span className={`${styles.meta} ${styles.notMet}`}>Time conflict</span>
          )}
        </div>

        <div className={styles.controls}>
          {expanded && result.options.length > 1 && (
            <div className={styles.group}>
              <button
                type="button"
                className={styles.btn}
                disabled={clampedIndex === 0}
                onClick={() => {
                  const next = clampedIndex - 1;
                  setOptionIndex(next);
                  onAnnounce?.(`Showing option ${next + 1} of ${result.options.length}.`);
                }}
              >
                Previous
              </button>
              <button
                type="button"
                className={styles.btn}
                disabled={clampedIndex >= result.options.length - 1}
                onClick={() => {
                  const next = clampedIndex + 1;
                  setOptionIndex(next);
                  onAnnounce?.(`Showing option ${next + 1} of ${result.options.length}.`);
                }}
              >
                Next
              </button>
            </div>
          )}

          {expanded && currentOption && (
            <>
              <fieldset aria-label={`${termLabel(term)} schedule view`} className={styles.group}>
                {(["Weekly grid", "List"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={styles.btn}
                    aria-pressed={view === mode}
                    onClick={() => setView(mode)}
                  >
                    {mode}
                  </button>
                ))}
              </fieldset>
              {currentOption.sections.some((s) => s.meetings.length > 0) && (
                <button
                  type="button"
                  className={styles.btn}
                  onClick={() => {
                    const filename = `coursewise-${term.season.toLowerCase()}-${term.year}-option-${clampedIndex + 1}.ics`;
                    const url = URL.createObjectURL(
                      new Blob([calendarFile(currentOption, term, courses, new Date())], {
                        type: "text/calendar;charset=utf-8",
                      }),
                    );
                    const link = document.createElement("a");
                    link.href = url;
                    link.download = filename;
                    link.click();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                    onAnnounce?.(`Downloaded ${filename}.`);
                  }}
                >
                  Download .ics
                </button>
              )}
            </>
          )}

          <button
            type="button"
            className={styles.btn}
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? "Hide schedule" : "Show schedule"}
          </button>
        </div>
      </div>

      {expanded && (
        <>
          {result.missingCourses.length > 0 && (
            <div className={styles.notice}>
              <img src={icons.manual} alt="" width={16} height={16} />
              <p>
                <strong className={styles.manual}>Check yourself.</strong> No section times are
                loaded for {termLabel(term)}: {result.missingCourses.join(", ")}.
              </p>
            </div>
          )}

          {result.options.length === 0 && (
            <div className={styles.conflictBox} role="alert">
              <div className={styles.conflictHead}>
                <img src={icons.notMet} alt="" width={16} height={16} />
                <p>
                  <strong className={styles.notMet}>Time conflict.</strong> No conflict-free
                  schedule fits these classes with the current section choices.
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
                <div>
                  <button type="button" className={styles.btn} onClick={clearPins}>
                    Clear pinned sections
                  </button>
                </div>
              )}
            </div>
          )}

          {currentOption && (
            <TimetableGrid
              option={currentOption}
              courses={courses}
              weekly={view === "Weekly grid"}
            />
          )}

          <details className={styles.pins}>
            <summary className={styles.pinsSummary}>
              Section choices ({result.slots.length}
              {pinnedCount > 0 ? ` · ${pinnedCount} pinned` : ""})
            </summary>
            <ul className={styles.slotGrid}>
              {result.slots.map((slot) => {
                const selectId = `pin-${termKey}-${courseSlug(slot.courseCode)}-${slot.component.toLowerCase()}`;
                const pinnedId = pinned[slot.key] ?? "";
                const currentPicked = currentOption?.sections.find(
                  (s) => s.courseCode === slot.courseCode && s.component === slot.component,
                );
                return (
                  <li key={slot.key} className={styles.slot}>
                    <label className={styles.slotLabel} htmlFor={selectId}>
                      <strong>{slot.courseCode}</strong> {slot.component}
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
            {pinnedCount > 0 && (
              <div style={{ marginTop: 10 }}>
                <button type="button" className={styles.btn} onClick={clearPins}>
                  Reset pins for {termLabel(term)}
                </button>
              </div>
            )}
          </details>
        </>
      )}
    </div>
  );
}
