import { generateTimetables, type Section } from "@coursewise/core";
import fixtures from "@coursewise/ualberta/fixtures/sections.json" with { type: "json" };
import { expect, test } from "vitest";
import { calendarFile } from "./ics.ts";

test("exports floating weekly meetings, escaping text and folding UTF-8 lines", () => {
  const sections = fixtures as Section[];
  if (!sections[0]) throw new Error("Expected a fixture section");
  const section: Section = {
    ...sections[0],
    instructor: "Doe, J; A\\B\nC",
    meetings: [
      {
        days: ["Sun", "Tue", "Thu", "Sat", "Wed", "Mon", "Fri"],
        startMinutes: 600,
        endMinutes: 650,
        location: "é".repeat(80),
      },
      {
        days: ["Mon"],
        startDate: "2026-10-01",
        endDate: "2026-10-12",
        startMinutes: 600,
        endMinutes: 650,
      },
      { days: ["Mon"], startMinutes: 1380, endMinutes: 1440 },
    ],
  };
  const tba = { ...section, id: "unscheduled", component: "LAB" as const, meetings: [] };
  const option = generateTimetables([section.courseCode], section.term, [section, tba]).options[0];
  expect.assert(option);
  const calendar = calendarFile(option, section.term, [], new Date("2026-01-01T00:00:00Z"));
  expect(calendar.replaceAll("\r\n", "")).not.toMatch(/[\r\n]/);
  expect(calendar.endsWith("END:VCALENDAR\r\n")).toBe(true);
  for (const line of calendar.split("\r\n"))
    expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  const content = calendar.replaceAll("\r\n ", "");
  expect(content.match(/BEGIN:VEVENT/g)).toHaveLength(3);
  expect(content).toContain("DTSTART:20261005T100000");
  expect(content).toContain("BYDAY=MO;UNTIL=20261012T235959");
  expect(content).not.toContain("unscheduled");
  expect(content).toContain("BYDAY=MO,TU,WE,TH,FR,SA,SU;UNTIL=20261231T235959");
  expect(content).toContain("DTSTART:20260907T230000\r\nDTEND:20260908T000000");
  expect(content).toContain("DESCRIPTION:Instructor: Doe\\, J\\; A\\\\B\\nC");
  expect(content).toContain(`LOCATION:${"é".repeat(80)}`);
});

test("skips meetings with malformed or inverted dates instead of throwing", () => {
  const sections = fixtures as Section[];
  if (!sections[0]) throw new Error("Expected a fixture section");
  const section: Section = {
    ...sections[0],
    meetings: [
      {
        days: ["Mon"],
        startDate: "2026-13-01",
        endDate: "2026-13-31",
        startMinutes: 600,
        endMinutes: 650,
      },
      {
        days: ["Tue"],
        startDate: "2026-02-30",
        endDate: "2026-03-10",
        startMinutes: 600,
        endMinutes: 650,
      },
      {
        days: ["Wed"],
        startDate: "2026-10-12",
        endDate: "2026-10-01",
        startMinutes: 600,
        endMinutes: 650,
      },
      {
        days: ["Thu"],
        startDate: "2026-09-03",
        endDate: "2026-09-17",
        startMinutes: 600,
        endMinutes: 650,
      },
    ],
  };
  const option = generateTimetables([section.courseCode], section.term, [section]).options[0];
  expect.assert(option);
  const calendar = calendarFile(option, section.term, [], new Date("2026-01-01T00:00:00Z"));
  const content = calendar.replaceAll("\r\n ", "");
  expect(content.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  expect(content).toContain("DTSTART:20260903T100000");
  expect(content).toContain("BYDAY=TH;UNTIL=20260917T235959");
});
