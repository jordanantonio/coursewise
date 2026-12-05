import { type Term, termOrder } from "./plan.ts";
import type { Meeting, Section, SectionComponent, Weekday } from "./section.generated.ts";

export const weekdays: readonly Weekday[] = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const componentOrder: Record<SectionComponent, number> = {
  LEC: 0,
  SEM: 1,
  LAB: 2,
  TUT: 3,
};

export interface ConflictInterval {
  days: Weekday[];
  startMinutes: number;
  endMinutes: number;
}

export interface ScheduleConflict {
  first: Section;
  second: Section;
  days: Weekday[];
  startMinutes: number;
  endMinutes: number;
  intervals: ConflictInterval[];
  detail: string;
}

export interface ComponentSlot {
  /** Stable slot key: e.g. "SYN 101:LEC". */
  key: string;
  courseCode: string;
  component: SectionComponent;
  sections: Section[];
}

export interface TimetableOption {
  sections: Section[];
  activeDays: Weekday[];
  earliestMinutes: number | null;
  latestMinutes: number | null;
  gapMinutes: number;
  summary: string;
}

export interface TimetableResult {
  term: Term;
  options: TimetableOption[];
  /** True when more conflict-free options exist beyond `maxOptions`. */
  truncated: boolean;
  /** Requested courses that have no loaded sections in this term. */
  missingCourses: string[];
  /** Required (course, component) slots built from the loaded sections. */
  slots: ComponentSlot[];
  /** Example conflicts when no conflict-free timetable exists (or pinned sections clash). */
  sampleConflicts: ScheduleConflict[];
}

export const slotKey = (courseCode: string, component: SectionComponent) =>
  `${courseCode}:${component}`;

export const sectionLabel = (section: Pick<Section, "courseCode" | "component" | "section">) =>
  `${section.courseCode} ${section.component} ${section.section}`;

/** Formats minutes since midnight into 12-hour clock text: 570 -> "9:30 AM", 840 -> "2:00 PM". */
export function formatTime(minutes: number): string {
  const clamped = Math.max(0, Math.min(1440, Math.round(minutes)));
  const totalHours = Math.floor(clamped / 60) % 24;
  const mins = clamped % 60;
  const period = totalHours >= 12 ? "PM" : "AM";
  const hour12 = totalHours % 12 === 0 ? 12 : totalHours % 12;
  return `${hour12}:${String(mins).padStart(2, "0")} ${period}`;
}

/** Formats a single meeting slot: "Mon, Wed, Fri · 10:00 AM–10:50 AM". */
export function formatMeeting(meeting: Meeting): string {
  const orderedDays = weekdays.filter((d) => meeting.days.includes(d));
  const time = `${formatTime(meeting.startMinutes)}–${formatTime(meeting.endMinutes)}`;
  return `${orderedDays.join(", ")} · ${time}`;
}

/** Formats all meetings for a section, or "Times TBA / Asynchronous" when empty. */
export function formatSectionMeetings(section: Pick<Section, "meetings">): string {
  if (section.meetings.length === 0) return "Times TBA / Asynchronous";
  return section.meetings.map(formatMeeting).join("; ");
}

const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Parses a strict Gregorian YYYY-MM-DD date to UTC midnight ms, or null if invalid. */
export function parseCalendarDate(value: string): number | null {
  const match = CALENDAR_DATE.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date.getTime();
}

/** Shared weekdays on which two meetings overlap in time (back-to-back does not overlap). */
export function meetingsOverlap(a: Meeting, b: Meeting): Weekday[] {
  if (a.startMinutes >= b.endMinutes || b.startMinutes >= a.endMinutes) return [];
  const shared = weekdays.filter((day) => a.days.includes(day) && b.days.includes(day));
  if (shared.length === 0) return [];
  const starts = [a.startDate, b.startDate]
    .map((date) => (date !== undefined ? parseCalendarDate(date) : null))
    .filter((ms): ms is number => ms !== null);
  const ends = [a.endDate, b.endDate]
    .map((date) => (date !== undefined ? parseCalendarDate(date) : null))
    .filter((ms): ms is number => ms !== null);
  if (starts.length === 0 || ends.length === 0) return shared;
  const first = Math.max(...starts);
  const last = Math.min(...ends);
  if (first > last) return [];
  const firstWeekday = (new Date(first).getUTCDay() + 6) % 7;
  const spanDays = (last - first) / 86400000;
  return shared.filter((day) => (weekdays.indexOf(day) + 7 - firstWeekday) % 7 <= spanDays);
}

/** Returns the overlap between two sections, or null when they do not conflict. */
export function sectionsConflict(a: Section, b: Section): ScheduleConflict | null {
  if (a.id === b.id || a.meetings.length === 0 || b.meetings.length === 0) return null;
  const rawByDay = new Map<Weekday, { startMinutes: number; endMinutes: number }[]>();

  for (const ma of a.meetings) {
    for (const mb of b.meetings) {
      const sharedDays = meetingsOverlap(ma, mb);
      if (sharedDays.length === 0) continue;
      const startMinutes = Math.max(ma.startMinutes, mb.startMinutes);
      const endMinutes = Math.min(ma.endMinutes, mb.endMinutes);
      for (const day of sharedDays) {
        const list = rawByDay.get(day) ?? [];
        list.push({ startMinutes, endMinutes });
        rawByDay.set(day, list);
      }
    }
  }

  if (rawByDay.size === 0) return null;

  const grouped = new Map<string, ConflictInterval>();
  for (const day of weekdays) {
    const raw = rawByDay.get(day);
    if (!raw) continue;
    const sorted = raw.toSorted(
      (x, y) => x.startMinutes - y.startMinutes || x.endMinutes - y.endMinutes,
    );
    const merged: { startMinutes: number; endMinutes: number }[] = [];
    for (const iv of sorted) {
      const last = merged[merged.length - 1];
      if (last && iv.startMinutes <= last.endMinutes) {
        last.endMinutes = Math.max(last.endMinutes, iv.endMinutes);
      } else {
        merged.push({ startMinutes: iv.startMinutes, endMinutes: iv.endMinutes });
      }
    }
    for (const iv of merged) {
      const key = `${iv.startMinutes}:${iv.endMinutes}`;
      const existing = grouped.get(key);
      if (existing) {
        existing.days.push(day);
      } else {
        grouped.set(key, {
          days: [day],
          startMinutes: iv.startMinutes,
          endMinutes: iv.endMinutes,
        });
      }
    }
  }

  const intervals = [...grouped.values()];
  const days = weekdays.filter((d) => rawByDay.has(d));
  const startMinutes = Math.min(...intervals.map((iv) => iv.startMinutes));
  const endMinutes = Math.max(...intervals.map((iv) => iv.endMinutes));
  const overlapText = intervals
    .map(
      (iv) => `${iv.days.join(", ")} (${formatTime(iv.startMinutes)}–${formatTime(iv.endMinutes)})`,
    )
    .join(", ");
  const detail = `${sectionLabel(a)} and ${sectionLabel(b)} overlap on ${overlapText}.`;
  return { first: a, second: b, days, startMinutes, endMinutes, intervals, detail };
}

/** Finds every conflicting pair among a list of sections. */
export function findConflicts(sections: readonly Section[]): ScheduleConflict[] {
  const conflicts: ScheduleConflict[] = [];
  for (let i = 0; i < sections.length; i++) {
    const a = sections[i];
    if (!a) continue;
    for (let j = i + 1; j < sections.length; j++) {
      const b = sections[j];
      if (!b) continue;
      const conflict = sectionsConflict(a, b);
      if (conflict) conflicts.push(conflict);
    }
  }
  return conflicts;
}

/** Filters sections matching a specific term. */
export function sectionsForTerm(sections: readonly Section[], term: Term): Section[] {
  return sections.filter((s) => s.term.season === term.season && s.term.year === term.year);
}

/** Distinct terms present in a list of sections, sorted chronologically. */
export function availableTerms(sections: readonly Section[]): Term[] {
  const byOrder = new Map<number, Term>();
  for (const s of sections) {
    const order = termOrder(s.term);
    if (!byOrder.has(order)) byOrder.set(order, { season: s.term.season, year: s.term.year });
  }
  return [...byOrder.entries()].toSorted(([a], [b]) => a - b).map(([, term]) => term);
}

function summarizeOption(sections: Section[]): TimetableOption {
  const dayIntervals = new Map<Weekday, { start: number; end: number }[]>();
  let earliest = Number.POSITIVE_INFINITY;
  let latest = Number.NEGATIVE_INFINITY;

  for (const section of sections) {
    for (const m of section.meetings) {
      earliest = Math.min(earliest, m.startMinutes);
      latest = Math.max(latest, m.endMinutes);
      for (const day of m.days) {
        const list = dayIntervals.get(day) ?? [];
        list.push({ start: m.startMinutes, end: m.endMinutes });
        dayIntervals.set(day, list);
      }
    }
  }

  const activeDays = weekdays.filter((d) => dayIntervals.has(d));
  let gapMinutes = 0;
  for (const intervals of dayIntervals.values()) {
    intervals.sort((a, b) => a.start - b.start);
    for (let i = 1; i < intervals.length; i++) {
      const prev = intervals[i - 1];
      const curr = intervals[i];
      if (prev && curr && curr.start > prev.end) {
        gapMinutes += curr.start - prev.end;
      }
    }
  }

  const earliestMinutes = Number.isFinite(earliest) ? earliest : null;
  const latestMinutes = Number.isFinite(latest) ? latest : null;
  const summary =
    activeDays.length === 0
      ? "Asynchronous / times TBA"
      : `${activeDays.length} ${activeDays.length === 1 ? "day" : "days"}/week · ${formatTime(earliestMinutes as number)}–${formatTime(latestMinutes as number)}`;

  return {
    sections,
    activeDays,
    earliestMinutes,
    latestMinutes,
    gapMinutes,
    summary,
  };
}

/**
 * Generates ranked, conflict-free schedule options for a set of courses in one term.
 * Picks one section per offered component (e.g. LEC + LAB) for each course, respecting optional
 * `pinned` selections (keyed by `${courseCode}:${component}`).
 */
export function generateTimetables(
  courseCodes: readonly string[],
  term: Term,
  allSections: readonly Section[],
  options: { pinned?: Readonly<Record<string, string>>; maxOptions?: number } = {},
): TimetableResult {
  const maxOptions = options.maxOptions ?? 24;
  const pinned = options.pinned ?? {};
  const termSections = sectionsForTerm(allSections, term);

  const uniqueCodes = [...new Set(courseCodes)];
  const missingCourses: string[] = [];
  const slots: ComponentSlot[] = [];

  for (const code of uniqueCodes) {
    const forCourse = termSections.filter((s) => s.courseCode === code);
    if (forCourse.length === 0) {
      missingCourses.push(code);
      continue;
    }
    const byComp = new Map<SectionComponent, Section[]>();
    for (const s of forCourse) {
      const list = byComp.get(s.component) ?? [];
      list.push(s);
      byComp.set(s.component, list);
    }
    const orderedComps = [...byComp.keys()].toSorted(
      (a, b) => componentOrder[a] - componentOrder[b],
    );
    for (const comp of orderedComps) {
      const list = (byComp.get(comp) ?? []).toSorted((a, b) => a.section.localeCompare(b.section));
      slots.push({
        key: slotKey(code, comp),
        courseCode: code,
        component: comp,
        sections: list,
      });
    }
  }

  if (slots.length === 0) {
    return { term, options: [], truncated: false, missingCourses, slots, sampleConflicts: [] };
  }

  // Apply pinned choices when the pinned section exists in the slot.
  const choicesPerSlot = slots.map((slot) => {
    const pinnedId = pinned[slot.key];
    if (!pinnedId) return slot.sections;
    const match = slot.sections.find((s) => s.id === pinnedId);
    return match ? [match] : slot.sections;
  });

  // Search most-constrained slots first for fast pruning.
  const searchOrder = slots
    .map((_, idx) => idx)
    .toSorted(
      (a, b) => (choicesPerSlot[a]?.length ?? 0) - (choicesPerSlot[b]?.length ?? 0) || a - b,
    );

  const rawSolutions: Section[][] = [];
  const chosen: Section[] = [];
  const collectionCap = Math.max(maxOptions * 4, 100);
  let truncated = false;

  const search = (depth: number) => {
    if (rawSolutions.length >= collectionCap) {
      truncated = true;
      return;
    }
    if (depth === searchOrder.length) {
      const ordered = [...chosen].toSorted(
        (a, b) =>
          uniqueCodes.indexOf(a.courseCode) - uniqueCodes.indexOf(b.courseCode) ||
          componentOrder[a.component] - componentOrder[b.component] ||
          a.section.localeCompare(b.section),
      );
      rawSolutions.push(ordered);
      return;
    }

    const slotIdx = searchOrder[depth] as number;
    const candidates = choicesPerSlot[slotIdx] ?? [];
    for (const candidate of candidates) {
      if (chosen.some((existing) => sectionsConflict(existing, candidate) !== null)) continue;
      chosen.push(candidate);
      search(depth + 1);
      chosen.pop();
      if (rawSolutions.length >= collectionCap) {
        truncated = true;
        return;
      }
    }
  };

  search(0);

  const ranked = rawSolutions.map(summarizeOption).toSorted(
    (a, b) =>
      a.activeDays.length - b.activeDays.length ||
      a.gapMinutes - b.gapMinutes ||
      (a.latestMinutes ?? 0) - (b.latestMinutes ?? 0) ||
      a.sections
        .map((s) => s.id)
        .join(",")
        .localeCompare(b.sections.map((s) => s.id).join(",")),
  );

  if (ranked.length > maxOptions) truncated = true;
  const shown = ranked.slice(0, maxOptions);

  // If no conflict-free schedule exists, show the conflicts from the first candidate per slot.
  const sampleConflicts =
    shown.length === 0
      ? findConflicts(choicesPerSlot.map((list) => list[0]).filter((s): s is Section => Boolean(s)))
      : [];

  return {
    term,
    options: shown,
    truncated,
    missingCourses,
    slots,
    sampleConflicts,
  };
}
