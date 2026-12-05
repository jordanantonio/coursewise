import {
  type Course,
  formatTime,
  type Meeting,
  type Section,
  type TimetableOption,
  type Weekday,
  weekdays,
} from "@coursewise/core";
import { useMemo } from "react";
import { courseSlug } from "../lib/course-format.ts";
import styles from "./TimetableBuilder.module.css";
import grid from "./TimetableGrid.module.css";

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

interface DayBlock {
  section: Section;
  meeting: Meeting;
}

export function TimetableGrid({
  option: currentOption,
  courses,
  weekly = true,
}: {
  option: TimetableOption;
  courses: Pick<Course, "code">[];
  weekly?: boolean;
}) {
  const byCode = useMemo(() => new Map(courses.map((c) => [c.code, c])), [courses]);

  const visibleDays = useMemo(() => {
    const extras = currentOption.activeDays.filter((d) => !baseDays.includes(d));
    return extras.length > 0
      ? weekdays.filter((d) => baseDays.includes(d) || extras.includes(d))
      : baseDays;
  }, [currentOption]);

  const blocksByDay = useMemo(() => {
    const map = new Map<Weekday, DayBlock[]>(visibleDays.map((d) => [d, []]));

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
    () => currentOption.sections.filter((s) => s.meetings.length === 0),
    [currentOption],
  );

  const boundaries = [
    ...new Set(
      currentOption.sections.flatMap((s) =>
        s.meetings.flatMap((m) => [m.startMinutes, m.endMinutes]),
      ),
    ),
  ].sort((a, b) => a - b);
  const tracks = boundaries
    .slice(1)
    .map((end, i) => `minmax(${((end - (boundaries[i] ?? end)) / 60) * 4}rem, auto)`)
    .join(" ");
  return (
    <>
      <section
        aria-label={weekly ? "Weekly schedule" : "Schedule list"}
        className={weekly ? grid.week : styles.weekGrid}
        style={
          weekly
            ? {
                gridTemplateColumns: `repeat(${visibleDays.length}, minmax(0, 1fr))`,
                gridTemplateRows: `auto ${tracks}`,
              }
            : undefined
        }
      >
        {visibleDays.map((day) => {
          const blocks = blocksByDay.get(day) ?? [];
          return (
            <div key={day} className={weekly ? grid.day : styles.dayCol}>
              <h3 className={styles.dayHeading}>{dayNames[day]}</h3>
              {blocks.length === 0 ? (
                <p className={styles.dayEmpty}>No classes</p>
              ) : (
                <ol className={weekly ? grid.blocks : styles.dayList}>
                  {blocks.map(({ section, meeting }) => {
                    const course = byCode.get(section.courseCode);
                    return (
                      <li
                        key={`${section.id}-${meeting.startMinutes}`}
                        className={styles.block}
                        style={
                          weekly
                            ? {
                                gridRow: `${boundaries.indexOf(meeting.startMinutes) + 1} / ${boundaries.indexOf(meeting.endMinutes) + 1}`,
                              }
                            : undefined
                        }
                      >
                        <span className={styles.blockTime}>
                          {formatTime(meeting.startMinutes)}–{formatTime(meeting.endMinutes)}
                        </span>
                        {course ? (
                          <a
                            className={styles.blockCode}
                            href={`/courses/${courseSlug(section.courseCode)}`}
                          >
                            {section.courseCode}
                          </a>
                        ) : (
                          <strong className={styles.blockCode}>{section.courseCode}</strong>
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
      </section>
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
    </>
  );
}
