// Suggested data shapes behind the v6 screens. Adjust to the real data pipeline.

export type CalendarYear = `${number}-${number}`; // e.g. "2026-27"
export type TermSeason = "Fall" | "Winter" | "Spring" | "Summer";
export interface Term { season: TermSeason; year: number } // "Winter 2027" = { season: "Winter", year: 2027 }

export interface Course {
  code: string;               // "SYN 301"
  title: string;              // "Applied Synthesis"
  credits: number;
  offered: TermSeason[];
  calendarYear: CalendarYear; // every rule belongs to one calendar year
  prerequisiteWording: string | null; // official text, shown verbatim; null = none listed
  rule: PrereqRule | null;    // parsed rule; null when wording exists but can't be parsed (show wording + a manual check)
  officialUrls: { catalogue: string; calendar: string };
}

// Parsed rule tree. "manual" covers anything that can't be checked automatically:
// consent of department, "or equivalent", program standing, instructor discretion.
export type PrereqRule =
  | { kind: "course"; code: string; minGrade?: string } // minGrade makes the result "manual" once the course is covered
  | { kind: "all"; of: PrereqRule[] }
  | { kind: "oneOf"; of: PrereqRule[] }
  | { kind: "manual"; text: string };

export type ResultState = "met" | "notMet" | "manual";

// One line in "Prerequisites, checked against your plan"
export interface RequirementResult {
  state: ResultState;
  label: string;   // "SYN 201 with a C- or better"
  detail: string;  // plain-language reason: "It's in your plan for Fall 2026, but we can't see grades."
  satisfiedBy?: { code: string; term: Term; status: "taken" | "planned" };
}

// Summary for a whole course: worst of its results (notMet > manual > met). No prerequisites = "None needed".
export function summarize(results: RequirementResult[]): ResultState | "none" {
  if (results.length === 0) return "none";
  if (results.some((r) => r.state === "notMet")) return "notMet";
  if (results.some((r) => r.state === "manual")) return "manual";
  return "met";
}

// Plan: stored only in the browser (localStorage), exportable/importable as a versioned JSON file.
export interface PlanFile {
  version: number;            // bump on format changes; import must migrate older versions
  calendarYear: CalendarYear;
  terms: { term: Term; status: "taken" | "planned"; courses: string[] }[];
}
