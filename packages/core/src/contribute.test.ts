import { describe, expect, it } from "vitest";
import {
  extractProgramDraftFromHtml,
  extractProgramDraftFromText,
  extractProgramsFromPdfLines,
  formatGitHubContributionIssue,
  PROGRAMS_CSV_TEMPLATE,
  parseProgramsCsv,
  validateCourseRecord,
  validateProgramRecord,
} from "./contribute.ts";

const sampleProgram = {
  id: "example/bsc-synthesis",
  title: "BSc in Synthesis",
  calendarYear: "2026-27",
  officialUrl: "https://calendar.example.edu/2026-27/bsc-synthesis",
  wording: "BSc in Synthesis Requirements (24 units)",
  totalUnits: 24,
  allocation: "exclusive" as const,
  groups: [
    {
      kind: "all" as const,
      id: "core",
      label: "Core synthesis",
      courses: ["SYN 101", "SYN 201"] as [string, ...string[]],
    },
    {
      kind: "units" as const,
      id: "senior",
      label: "Senior synthesis",
      minUnits: 6,
      from: { subjects: ["SYN"] as [string, ...string[]], minLevel: 300 },
    },
    {
      kind: "manual" as const,
      id: "standing",
      label: "Academic standing",
      text: "Verify GPA and residency requirements in the official calendar.",
    },
  ],
};

const sampleCourse = {
  code: "SYN 301",
  title: "Applied Synthesis",
  credits: 3,
  offered: ["Fall", "Winter"] as ("Fall" | "Winter")[],
  calendarYear: "2026-27",
  prerequisiteWording: "Prerequisite: SYN 201 or EXM 210.",
  rule: {
    kind: "oneOf" as const,
    of: [
      { kind: "course" as const, code: "SYN 201" },
      { kind: "course" as const, code: "EXM 210" },
    ],
  },
  officialUrls: {
    catalogue: "https://catalogue.example.edu/course/syn/301",
    calendar: "https://calendar.example.edu/2026-27/syn-301",
  },
};

describe("validateProgramRecord", () => {
  it("accepts a valid program", () => {
    const result = validateProgramRecord(sampleProgram);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.id).toBe("example/bsc-synthesis");
      expect(result.value.groups).toHaveLength(3);
    }
  });

  it("rejects invalid calendarYear, http URL, duplicate group ids, and unknown keys", () => {
    const result = validateProgramRecord({
      ...sampleProgram,
      calendarYear: "2026-2027",
      officialUrl: "http://calendar.example.edu/insecure",
      extraField: true,
      groups: [
        { kind: "all", id: "dup", label: "A", courses: ["SYN 101"] },
        { kind: "all", id: "dup", label: "B", courses: ["SYN 201"] },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.includes("calendarYear"))).toBe(true);
      expect(result.errors.some((e) => e.includes("officialUrl"))).toBe(true);
      expect(result.errors.some((e) => e.includes("extraField"))).toBe(true);
      expect(result.errors.some((e) => e.includes('duplicate group id "dup"'))).toBe(true);
    }
  });
});

describe("validateCourseRecord", () => {
  it("accepts a valid course with nested prerequisite rule", () => {
    const result = validateCourseRecord(sampleCourse);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.code).toBe("SYN 301");
    }
  });

  it("rejects invalid terms and malformed exclusion rule", () => {
    const result = validateCourseRecord({
      ...sampleCourse,
      offered: ["Autumn"],
      rule: { kind: "exclusion", codes: ["SYN 301"] },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.includes("offered[0]"))).toBe(true);
      expect(result.errors.some((e) => e.includes("rule.codes"))).toBe(true);
    }
  });
});

describe("parseProgramsCsv", () => {
  it("parses the built-in CSV template into a valid Program array", () => {
    const result = parseProgramsCsv(PROGRAMS_CSV_TEMPLATE);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toHaveLength(1);
      expect(result.value[0]?.id).toBe("example/bsc-example");
      expect(result.value[0]?.groups).toHaveLength(3);
    }
  });

  it("reports missing required columns clearly", () => {
    const result = parseProgramsCsv("id,title\nexample/a,Test");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]).toContain("Missing required CSV column");
    }
  });
});

describe("extractProgramDraftFromHtml", () => {
  it("extracts title, calendar year, official URL, and course groups from saved Calendar HTML", () => {
    const html = `
      <!doctype html>
      <html>
        <head>
          <title>BSc in Example Studies - 2026-2027 Calendar</title>
          <link rel="canonical" href="https://calendar.example.edu/2026-27/bsc-example" />
        </head>
        <body>
          <h1>BSc in Example Studies</h1>
          <p>120 units required for graduation.</p>
          <h2>Core courses</h2>
          <ul><li>SYN 101</li><li>SYN 201</li></ul>
          <h2>Electives</h2>
          <p>Choose at least 6 units from EXM 130, EXM 135, EXM 210.</p>
          <h2>Academic Standing</h2>
          <p>Minimum GPA of 2.0 is required.</p>
        </body>
      </html>
    `;
    const { program, notes } = extractProgramDraftFromHtml(html);
    expect(program.title).toBe("BSc in Example Studies");
    expect(program.calendarYear).toBe("2026-27");
    expect(program.officialUrl).toBe("https://calendar.example.edu/2026-27/bsc-example");
    expect(program.totalUnits).toBe(120);
    expect(program.groups).toHaveLength(3);
    expect(program.groups[0]?.kind).toBe("all");
    expect(program.groups[1]?.kind).toBe("units");
    expect(program.groups[2]?.kind).toBe("manual");
    expect(notes.length).toBeGreaterThan(0);
    expect(validateProgramRecord(program).ok).toBe(true);
  });
});

describe("extractProgramDraftFromText", () => {
  it("extracts groups, calendar year, and official URL from copied plain text", () => {
    const copied = [
      "BSc Major in Example Studies (2026-2027)",
      "120 units required",
      "Core courses",
      "SYN 101 - Intro to Synthesis",
      "SYN 201 - Intermediate Synthesis",
      "Senior Options",
      "Choose at least 6 units from EXM 301, EXM 310, EXM 320",
      "Academic Standing",
      "Minimum GPA of 2.0 required.",
    ].join("\n");

    const { program } = extractProgramDraftFromText(copied, {
      officialUrl: "https://calendar.example.edu/preview_program.php?catoid=69&poid=1",
    });

    expect(program.title).toContain("BSc Major in Example Studies");
    expect(program.calendarYear).toBe("2026-27");
    expect(program.officialUrl).toBe(
      "https://calendar.example.edu/preview_program.php?catoid=69&poid=1",
    );
    expect(program.totalUnits).toBe(120);
    expect(program.groups).toHaveLength(3);
    expect(program.groups[0]?.kind).toBe("all");
    expect(program.groups[1]?.kind).toBe("units");
    expect(program.groups[2]?.kind).toBe("manual");
    expect(validateProgramRecord(program).ok).toBe(true);
  });
});

describe("extractProgramsFromPdfLines", () => {
  it("extracts multiple programs, unit choices, subject-level selectors, and ignores print dates", () => {
    const lines = [
      {
        text: "Program: BSc Synthesis Subject Area https://calendar.example.edu/preview_program.php?catoid=69&poid=1...",
        fontSize: 10,
      },
      { text: "Example University Calendar 2026-2027", fontSize: 15 },
      { text: "Bachelor of Science Synthesis Subject Area", fontSize: 14 },
      { text: "Courses for Subject Area Requirements", fontSize: 13 },
      { text: "• Major in Synthesis (54 units)", fontSize: 9 },
      { text: "• Minor in Synthesis (24 units)", fontSize: 9 },
      { text: "Major in Synthesis Requirements", fontSize: 13 },
      { text: "Foundation Courses", fontSize: 12 },
      { text: "• SYN 101 - Foundations I", fontSize: 9 },
      { text: "• SYN 102 - Foundations II", fontSize: 9 },
      { text: "3 units from", fontSize: 11 },
      { text: "• EXM 130 - Calculus I", fontSize: 9 },
      { text: "• EXM 135 - Honors Calculus I", fontSize: 9 },
      { text: "Senior Courses", fontSize: 12 },
      { text: "15 units from", fontSize: 11 },
      { text: "• any 300- and 400-level SYN course", fontSize: 9 },
      { text: "Notes", fontSize: 12 },
      { text: "1. Consult your advisor for substitutions.", fontSize: 9 },
      { text: "1 of 2 2026-12-05, 1:42 p.m.", fontSize: 10 },
      { text: "Minor in Synthesis Requirements", fontSize: 13 },
      { text: "Foundation Courses", fontSize: 12 },
      { text: "• SYN 101 - Foundations I", fontSize: 9 },
      { text: "Senior Courses", fontSize: 12 },
      { text: "6 units from", fontSize: 11 },
      { text: "• any 400-level SYN course", fontSize: 9 },
      { text: "2 of 2 2026-12-05, 1:42 p.m.", fontSize: 10 },
    ];

    const { programs } = extractProgramsFromPdfLines(lines, {
      officialUrl: "https://calendar.example.edu/preview_program.php?catoid=69&poid=1",
    });

    expect(programs).toHaveLength(2);
    expect(programs[0]?.title).toBe("Major in Synthesis");
    expect(programs[0]?.calendarYear).toBe("2026-27");
    expect(programs[0]?.totalUnits).toBe(54);
    expect(programs[0]?.groups).toHaveLength(4);
    expect(programs[0]?.groups[0]?.kind).toBe("all");
    expect(programs[0]?.groups[1]?.kind).toBe("units");
    expect(programs[0]?.groups[2]).toMatchObject({
      kind: "units",
      minUnits: 15,
      from: { subjects: ["SYN"], minLevel: 300, maxLevel: 499 },
    });
    expect(programs[0]?.groups[3]?.kind).toBe("manual");

    expect(programs[1]?.title).toBe("Minor in Synthesis");
    expect(programs[1]?.totalUnits).toBe(24);
    expect(programs[1]?.groups[1]).toMatchObject({
      kind: "units",
      minUnits: 6,
      from: { subjects: ["SYN"], minLevel: 400, maxLevel: 499 },
    });
  });
});

describe("formatGitHubContributionIssue", () => {
  it("builds a pre-filled GitHub issue URL with validated JSON", () => {
    const validated = validateProgramRecord(sampleProgram);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    const issue = formatGitHubContributionIssue({
      kind: "program",
      records: [validated.value],
      officialUrl: validated.value.officialUrl,
      calendarYear: validated.value.calendarYear,
      summary: "Added synthetic BSc program.",
    });

    expect(issue.title).toContain("BSc in Synthesis");
    expect(issue.body).toContain("```json");
    expect(issue.url).toContain("https://github.com/jordanantonio/coursewise/issues/new?");
    expect(issue.truncatedForUrl).toBe(false);
  });
});
