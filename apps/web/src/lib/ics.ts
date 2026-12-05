import {
  type Course,
  parseCalendarDate,
  type Term,
  type TimetableOption,
  weekdays,
} from "@coursewise/core";

const months = { Fall: [8, 12], Winter: [0, 4], Spring: [4, 6], Summer: [6, 8] } as const;
const codes = { Mon: "MO", Tue: "TU", Wed: "WE", Thu: "TH", Fri: "FR", Sat: "SA", Sun: "SU" };
function escapeText(value: string) {
  return (
    value
      .replaceAll("\\", "\\\\")
      .replace(/\r\n|\r|\n/g, "\\n")
      .replace(/[,;]/g, "\\$&")
      // biome-ignore lint/suspicious/noControlCharactersInRegex: RFC 5545 excludes control characters from TEXT.
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/gu, "")
  );
}
function timestamp(date: Date) {
  return date.toISOString().slice(0, 19).replace(/[-:]/g, "");
}
// RFC 5545 folds at 75 octets, including the continuation space.
function fold(line: string) {
  const encoder = new TextEncoder();
  let length = 0;
  let result = "";
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    if (length + bytes > 75) {
      result += "\r\n ";
      length = 1;
    }
    result += char;
    length += bytes;
  }
  return result;
}
export function calendarFile(
  option: TimetableOption,
  term: Term,
  courses: Pick<Course, "code" | "title">[],
  created: Date,
) {
  const [start, end] = months[term.season];
  const termStart = Date.UTC(term.year, start, 1);
  const termEnd = Date.UTC(term.year, end, 0);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Coursewise//Timetable//EN",
    "CALSCALE:GREGORIAN",
    "X-WR-CALDESC:Approximate term dates and local class times. Verify dates and holidays with your university. Asynchronous and TBA sections are omitted.",
  ];
  for (const section of option.sections) {
    const title = courses.find((c) => c.code === section.courseCode)?.title;
    for (const [index, meeting] of section.meetings.entries()) {
      const days = weekdays.filter((d) => meeting.days.includes(d));
      if (days.length === 0) continue;
      const first = meeting.startDate ? parseCalendarDate(meeting.startDate) : termStart;
      const last = meeting.endDate ? parseCalendarDate(meeting.endDate) : termEnd;
      if (first === null || last === null) continue;
      const firstWeekday = (new Date(first).getUTCDay() + 6) % 7;
      const offset = Math.min(...days.map((d) => (weekdays.indexOf(d) + 7 - firstWeekday) % 7));
      const date = first + offset * 86400000;
      if (date > last) continue;
      const until = timestamp(new Date(last + 86399000));
      lines.push(
        "BEGIN:VEVENT",
        `UID:${term.year}-${term.season}-${encodeURIComponent(section.id)}-${index}@coursewise`,
        `DTSTAMP:${timestamp(created)}Z`,
        `DTSTART:${timestamp(new Date(date + meeting.startMinutes * 60000))}`,
        `DTEND:${timestamp(new Date(date + meeting.endMinutes * 60000))}`,
        `RRULE:FREQ=WEEKLY;BYDAY=${days.map((d) => codes[d]).join(",")};UNTIL=${until}`,
        `SUMMARY:${escapeText([section.courseCode, section.component, section.section, title].filter(Boolean).join(" "))}`,
      );
      if (meeting.location) lines.push(`LOCATION:${escapeText(meeting.location)}`);
      if (section.instructor)
        lines.push(`DESCRIPTION:${escapeText(`Instructor: ${section.instructor}`)}`);
      lines.push("END:VEVENT");
    }
  }
  return [...lines, "END:VCALENDAR", ""].map(fold).join("\r\n");
}
