import { describe, expect, test } from "vitest";
import {
  availableTerms,
  findConflicts,
  formatMeeting,
  formatSectionMeetings,
  formatTime,
  generateTimetables,
  meetingsOverlap,
  parseCalendarDate,
  type Section,
  sectionsConflict,
  slotKey,
} from "./src/index.ts";

const fall26 = { season: "Fall", year: 2026 } as const;
const winter27 = { season: "Winter", year: 2027 } as const;

const section = (
  id: string,
  courseCode: string,
  component: Section["component"],
  sec: string,
  meetings: Section["meetings"],
  term: Section["term"] = fall26,
): Section => ({
  id,
  courseCode,
  calendarYear: "2026-27",
  term,
  component,
  section: sec,
  meetings,
  officialUrl: `https://catalogue.example.edu/courses/${id}`,
});

describe("time formatting and overlap detection", () => {
  test("formatTime renders 12-hour clock times cleanly", () => {
    expect(formatTime(0)).toBe("12:00 AM");
    expect(formatTime(570)).toBe("9:30 AM");
    expect(formatTime(720)).toBe("12:00 PM");
    expect(formatTime(840)).toBe("2:00 PM");
  });

  test("formatMeeting and formatSectionMeetings handle scheduled and TBA sections", () => {
    expect(formatMeeting({ days: ["Fri", "Mon", "Wed"], startMinutes: 600, endMinutes: 650 })).toBe(
      "Mon, Wed, Fri · 10:00 AM–10:50 AM",
    );
    expect(formatSectionMeetings({ meetings: [] })).toBe("Times TBA / Asynchronous");
  });

  test("meetings conflict only on weekdays within their inclusive date ranges", () => {
    const slot: Section["meetings"][number] = {
      days: ["Mon", "Tue"],
      startMinutes: 600,
      endMinutes: 660,
    };
    const early = { ...slot, startDate: "2026-09-01", endDate: "2026-09-07" };
    expect(meetingsOverlap(early, { ...slot, startDate: "2026-09-08" })).toEqual([]);
    expect(meetingsOverlap(early, { ...slot, startDate: "2026-09-07" })).toEqual(["Mon"]);
    expect(meetingsOverlap(slot, early)).toEqual(["Mon", "Tue"]);
  });

  test("parseCalendarDate rejects impossible calendar dates and accepts leap dates", () => {
    expect(parseCalendarDate("2026-13-01")).toBeNull();
    expect(parseCalendarDate("2026-02-30")).toBeNull();
    expect(parseCalendarDate("2026-02-29")).toBeNull();
    expect(parseCalendarDate("1900-02-29")).toBeNull();
    expect(parseCalendarDate("0000-01-01")).toBeNull();
    expect(parseCalendarDate("not-a-date")).toBeNull();
    expect(parseCalendarDate("2024-02-29")).toBe(Date.UTC(2024, 1, 29));
    expect(parseCalendarDate("2000-02-29")).toBe(Date.UTC(2000, 1, 29));
  });

  test("meetingsOverlap handles malformed and inverted meeting dates without NaN", () => {
    const slot: Section["meetings"][number] = {
      days: ["Mon", "Wed"],
      startMinutes: 600,
      endMinutes: 660,
    };
    const malformed = { ...slot, startDate: "2026-13-01", endDate: "2026-13-31" };
    expect(meetingsOverlap(malformed, slot)).toEqual(["Mon", "Wed"]);
    expect(meetingsOverlap(malformed, malformed)).toEqual(["Mon", "Wed"]);
    const badFeb = { ...slot, startDate: "2026-02-30", endDate: "2026-02-31" };
    expect(meetingsOverlap(badFeb, slot)).toEqual(["Mon", "Wed"]);
    const inverted = { ...slot, startDate: "2026-10-12", endDate: "2026-10-01" };
    expect(meetingsOverlap(inverted, slot)).toEqual([]);
  });

  test("meetingsOverlap detects partial/full overlaps and ignores back-to-back slots", () => {
    const a = { days: ["Mon", "Wed"] as ["Mon", "Wed"], startMinutes: 600, endMinutes: 660 };
    const backToBack = { days: ["Mon"] as ["Mon"], startMinutes: 660, endMinutes: 720 };
    const overlapping = {
      days: ["Wed", "Fri"] as ["Wed", "Fri"],
      startMinutes: 630,
      endMinutes: 700,
    };
    const otherDay = { days: ["Tue"] as ["Tue"], startMinutes: 600, endMinutes: 660 };

    expect(meetingsOverlap(a, backToBack)).toEqual([]);
    expect(meetingsOverlap(a, otherDay)).toEqual([]);
    expect(meetingsOverlap(a, overlapping)).toEqual(["Wed"]);
  });

  test("findConflicts explains overlapping sections and ignores TBA sections", () => {
    const s1 = section("a", "SYN 101", "LEC", "A1", [
      { days: ["Mon", "Wed", "Fri"], startMinutes: 600, endMinutes: 650 },
    ]);
    const s2 = section("b", "EXM 130", "LEC", "A1", [
      { days: ["Mon", "Wed"], startMinutes: 620, endMinutes: 680 },
    ]);
    const tba = section("c", "SYN 399", "SEM", "S1", []);

    expect(sectionsConflict(s1, tba)).toBeNull();
    const conflicts = findConflicts([s1, s2, tba]);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.detail).toBe(
      "SYN 101 LEC A1 and EXM 130 LEC A1 overlap on Mon, Wed (10:20 AM–10:50 AM).",
    );
    expect(conflicts[0]?.intervals).toEqual([
      { days: ["Mon", "Wed"], startMinutes: 620, endMinutes: 650 },
    ]);
  });

  test("sectionsConflict lists distinct overlap intervals separately without merging across days", () => {
    const s1 = section("a", "SYN 101", "LEC", "A1", [
      { days: ["Mon"], startMinutes: 540, endMinutes: 600 },
      { days: ["Fri"], startMinutes: 900, endMinutes: 960 },
    ]);
    const s2 = section("b", "EXM 130", "LEC", "A1", [
      { days: ["Mon"], startMinutes: 540, endMinutes: 570 },
      { days: ["Fri"], startMinutes: 900, endMinutes: 930 },
    ]);

    const conflict = sectionsConflict(s1, s2);
    expect(conflict).not.toBeNull();
    expect(conflict?.days).toEqual(["Mon", "Fri"]);
    expect(conflict?.startMinutes).toBe(540);
    expect(conflict?.endMinutes).toBe(930);
    expect(conflict?.intervals).toEqual([
      { days: ["Mon"], startMinutes: 540, endMinutes: 570 },
      { days: ["Fri"], startMinutes: 900, endMinutes: 930 },
    ]);
    expect(conflict?.detail).toBe(
      "SYN 101 LEC A1 and EXM 130 LEC A1 overlap on Mon (9:00 AM–9:30 AM), Fri (3:00 PM–3:30 PM).",
    );
  });

  test("sectionsConflict groups only days with matching overlap intervals", () => {
    const s1 = section("a", "SYN 101", "LEC", "A1", [
      { days: ["Mon", "Wed"], startMinutes: 540, endMinutes: 590 },
      { days: ["Fri"], startMinutes: 900, endMinutes: 950 },
    ]);
    const s2 = section("b", "EXM 130", "LEC", "A1", [
      { days: ["Mon", "Wed"], startMinutes: 560, endMinutes: 610 },
      { days: ["Fri"], startMinutes: 900, endMinutes: 930 },
    ]);

    const conflict = sectionsConflict(s1, s2);
    expect(conflict?.intervals).toEqual([
      { days: ["Mon", "Wed"], startMinutes: 560, endMinutes: 590 },
      { days: ["Fri"], startMinutes: 900, endMinutes: 930 },
    ]);
    expect(conflict?.detail).toBe(
      "SYN 101 LEC A1 and EXM 130 LEC A1 overlap on Mon, Wed (9:20 AM–9:50 AM), Fri (3:00 PM–3:30 PM).",
    );
  });

  test("sectionsConflict handles multiple disjoint and overlapping intervals on the same day", () => {
    const disjointA = section("a", "SYN 101", "LEC", "A1", [
      { days: ["Mon"], startMinutes: 540, endMinutes: 600 },
      { days: ["Mon"], startMinutes: 840, endMinutes: 900 },
    ]);
    const disjointB = section("b", "EXM 130", "LEC", "A1", [
      { days: ["Mon"], startMinutes: 570, endMinutes: 630 },
      { days: ["Mon"], startMinutes: 870, endMinutes: 930 },
    ]);

    const disjointConflict = sectionsConflict(disjointA, disjointB);
    expect(disjointConflict?.intervals).toEqual([
      { days: ["Mon"], startMinutes: 570, endMinutes: 600 },
      { days: ["Mon"], startMinutes: 870, endMinutes: 900 },
    ]);
    expect(disjointConflict?.detail).toBe(
      "SYN 101 LEC A1 and EXM 130 LEC A1 overlap on Mon (9:30 AM–10:00 AM), Mon (2:30 PM–3:00 PM).",
    );

    const overlappingA = section("c", "SYN 201", "LEC", "A1", [
      { days: ["Tue"], startMinutes: 540, endMinutes: 600 },
      { days: ["Tue"], startMinutes: 570, endMinutes: 630 },
    ]);
    const overlappingB = section("d", "EXM 230", "LEC", "A1", [
      { days: ["Tue"], startMinutes: 540, endMinutes: 660 },
    ]);

    const mergedConflict = sectionsConflict(overlappingA, overlappingB);
    expect(mergedConflict?.intervals).toEqual([
      { days: ["Tue"], startMinutes: 540, endMinutes: 630 },
    ]);
    expect(mergedConflict?.detail).toBe(
      "SYN 201 LEC A1 and EXM 230 LEC A1 overlap on Tue (9:00 AM–10:30 AM).",
    );
  });
});

describe("generateTimetables", () => {
  const sampleSections: Section[] = [
    section("syn101-a1", "SYN 101", "LEC", "A1", [
      { days: ["Mon", "Wed", "Fri"], startMinutes: 600, endMinutes: 650 },
    ]),
    section("syn101-a2", "SYN 101", "LEC", "A2", [
      { days: ["Tue", "Thu"], startMinutes: 660, endMinutes: 740 },
    ]),
    section("syn101-d01", "SYN 101", "LAB", "D01", [
      { days: ["Tue"], startMinutes: 840, endMinutes: 950 },
    ]),
    section("syn101-d02", "SYN 101", "LAB", "D02", [
      { days: ["Thu"], startMinutes: 840, endMinutes: 950 },
    ]),
    section("exm130-a1", "EXM 130", "LEC", "A1", [
      { days: ["Mon", "Wed", "Fri"], startMinutes: 600, endMinutes: 650 },
    ]),
    section("exm130-a2", "EXM 130", "LEC", "A2", [
      { days: ["Mon", "Wed", "Fri"], startMinutes: 720, endMinutes: 770 },
    ]),
    section("syn340-s1", "SYN 340", "SEM", "S1", [
      { days: ["Thu"], startMinutes: 840, endMinutes: 1010 },
    ]),
    section("syn399-s1", "SYN 399", "SEM", "S1", []),
    // Winter 2027 unavoidable clash
    section(
      "syn202-b1",
      "SYN 202",
      "LEC",
      "B1",
      [{ days: ["Tue", "Thu"], startMinutes: 570, endMinutes: 650 }],
      winter27,
    ),
    section(
      "exm135-b1",
      "EXM 135",
      "LEC",
      "B1",
      [{ days: ["Tue", "Thu"], startMinutes: 570, endMinutes: 650 }],
      winter27,
    ),
  ];

  test("availableTerms lists unique terms in chronological order", () => {
    expect(availableTerms(sampleSections)).toEqual([fall26, winter27]);
  });

  test("generates conflict-free schedules across LEC + LAB components and ranks fewer days first", () => {
    const result = generateTimetables(["SYN 101", "EXM 130", "SYN 399"], fall26, sampleSections);

    expect(result.missingCourses).toEqual([]);
    expect(result.sampleConflicts).toEqual([]);
    // SYN 101 A1 conflicts with EXM 130 A1:
    // A1 + A2 + (D01|D02) = 2 options; A2 + (A1|A2) + (D01|D02) = 4 options => 6 total.
    expect(result.options).toHaveLength(6);
    // Fewest active days: A1 (MWF) + A2 (MWF) + D01/D02 (1 day) = 4 days/week comes before 5 days/week.
    expect(result.options[0]?.activeDays).toHaveLength(4);
    for (const option of result.options) {
      expect(findConflicts(option.sections)).toEqual([]);
      expect(option.sections).toHaveLength(4); // SYN 101 LEC, SYN 101 LAB, EXM 130 LEC, SYN 399 SEM
    }
  });

  test("respects pinned sections and reports conflicts when pinned sections clash", () => {
    const pinnedOk = generateTimetables(["SYN 101", "SYN 340"], fall26, sampleSections, {
      pinned: { [slotKey("SYN 101", "LEC")]: "syn101-a2" },
    });
    // SYN 340 is Thu 2:00-4:50 PM, so only LAB D01 (Tue) fits.
    expect(pinnedOk.options).toHaveLength(1);
    expect(pinnedOk.options[0]?.sections.map((s) => s.id)).toEqual([
      "syn101-a2",
      "syn101-d01",
      "syn340-s1",
    ]);

    const pinnedClash = generateTimetables(["SYN 101", "SYN 340"], fall26, sampleSections, {
      pinned: { [slotKey("SYN 101", "LAB")]: "syn101-d02" },
    });
    expect(pinnedClash.options).toHaveLength(0);
    expect(pinnedClash.sampleConflicts[0]?.detail).toContain("SYN 101 LAB D02");
    expect(pinnedClash.sampleConflicts[0]?.detail).toContain("SYN 340 SEM S1");
  });

  test("reports unavoidable conflicts and courses missing from the term", () => {
    const result = generateTimetables(["SYN 202", "EXM 135", "SYN 999"], winter27, sampleSections);
    expect(result.missingCourses).toEqual(["SYN 999"]);
    expect(result.options).toHaveLength(0);
    expect(result.sampleConflicts).toHaveLength(1);
    expect(result.sampleConflicts[0]?.detail).toContain("SYN 202 LEC B1");
    expect(result.sampleConflicts[0]?.detail).toContain("EXM 135 LEC B1");
  });
});
