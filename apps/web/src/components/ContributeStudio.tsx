import {
  type Course,
  extractProgramDraftFromHtml,
  extractProgramDraftFromText,
  formatGitHubContributionIssue,
  PROGRAMS_CSV_TEMPLATE,
  type Program,
  parseProgramsCsv,
  type RequirementGroup,
  requirementLines,
  type TermSeason,
  validateCourseList,
  validateCourseRecord,
  validateProgramList,
  validateProgramRecord,
} from "@coursewise/core";
import { type ChangeEvent, useMemo, useRef, useState } from "react";
import {
  clearLocalContributions,
  removeLocalCourse,
  removeLocalProgram,
  upsertLocalCourses,
  upsertLocalPrograms,
  useLocalContributions,
} from "../lib/contributions.ts";
import { extractProgramsFromPdfFile } from "../lib/pdf-extract.ts";
import styles from "./ContributeStudio.module.css";

interface ContributeStudioProps {
  courses: Course[];
  defaultCalendarYear: string;
}

type StudioTab = "program" | "course";

interface GroupDraft {
  _key: string;
  id: string;
  kind: RequirementGroup["kind"];
  label: string;
  courses: string;
  subjects: string;
  minLevel: string;
  maxLevel: string;
  excludeCourses: string;
  units: string;
  text: string;
}

interface ProgramDraft {
  id: string;
  title: string;
  calendarYear: string;
  officialUrl: string;
  wording: string;
  totalUnits: string;
  allocation: "exclusive" | "shared";
  groups: GroupDraft[];
}

type RuleMode = "none" | "course" | "all" | "oneOf" | "exclusion" | "manual" | "json";

interface CourseDraft {
  code: string;
  title: string;
  credits: string;
  calendarYear: string;
  offered: TermSeason[];
  catalogueUrl: string;
  calendarUrl: string;
  prerequisiteWording: string;
  ruleMode: RuleMode;
  ruleCourses: string;
  ruleMinGrade: string;
  ruleConcurrent: boolean;
  ruleManualText: string;
  ruleJson: string;
}

const SEASONS: TermSeason[] = ["Fall", "Winter", "Spring", "Summer"];

function splitCodes(raw: string): string[] {
  return raw
    .split(/[\n,|]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

let nextGroupKey = 1;

function emptyGroup(index: number): GroupDraft {
  return {
    _key: `grp-${nextGroupKey++}`,
    id: `group-${index}`,
    kind: "all",
    label: "",
    courses: "",
    subjects: "",
    minLevel: "",
    maxLevel: "",
    excludeCourses: "",
    units: "6",
    text: "",
  };
}

function emptyProgramDraft(calendarYear: string): ProgramDraft {
  return {
    id: "",
    title: "",
    calendarYear,
    officialUrl: "",
    wording: "",
    totalUnits: "",
    allocation: "exclusive",
    groups: [
      {
        ...emptyGroup(1),
        id: "core",
        kind: "all",
        label: "Core required courses",
      },
    ],
  };
}

function programToDraft(program: Program): ProgramDraft {
  return {
    id: program.id,
    title: program.title,
    calendarYear: program.calendarYear,
    officialUrl: program.officialUrl,
    wording: program.wording,
    totalUnits: program.totalUnits !== undefined ? String(program.totalUnits) : "",
    allocation: program.allocation,
    groups: program.groups.map((group) => {
      if (group.kind === "all") {
        return {
          ...emptyGroup(1),
          id: group.id,
          kind: "all",
          label: group.label,
          courses: group.courses.join(", "),
        };
      }
      if (group.kind === "manual") {
        return {
          ...emptyGroup(1),
          id: group.id,
          kind: "manual",
          label: group.label,
          text: group.text,
        };
      }
      const from = group.from;
      return {
        ...emptyGroup(1),
        id: group.id,
        kind: group.kind,
        label: group.label,
        units: String(group.kind === "cap" ? group.maxUnits : group.minUnits),
        courses: (from.courses ?? []).join(", "),
        subjects: (from.subjects ?? []).join(", "),
        minLevel: from.minLevel !== undefined ? String(from.minLevel) : "",
        maxLevel: from.maxLevel !== undefined ? String(from.maxLevel) : "",
        excludeCourses: (from.excludeCourses ?? []).join(", "),
      };
    }),
  };
}

function buildProgramCandidate(draft: ProgramDraft): Record<string, unknown> {
  const groups = draft.groups.map((g) => {
    const id = g.id.trim();
    const label = g.label.trim();
    if (g.kind === "all") {
      return { kind: "all", id, label, courses: splitCodes(g.courses) };
    }
    if (g.kind === "manual") {
      return { kind: "manual", id, label, text: g.text.trim() };
    }
    const selector: Record<string, unknown> = {};
    const courses = splitCodes(g.courses);
    if (courses.length > 0) selector.courses = courses;
    const subjects = splitCodes(g.subjects);
    if (subjects.length > 0) selector.subjects = subjects;
    if (g.minLevel.trim()) selector.minLevel = Number(g.minLevel.trim());
    if (g.maxLevel.trim()) selector.maxLevel = Number(g.maxLevel.trim());
    const exclude = splitCodes(g.excludeCourses);
    if (exclude.length > 0) selector.excludeCourses = exclude;

    return {
      kind: g.kind,
      id,
      label,
      [g.kind === "cap" ? "maxUnits" : "minUnits"]: Number(g.units.trim()),
      from: selector,
    };
  });

  const candidate: Record<string, unknown> = {
    id: draft.id.trim(),
    title: draft.title.trim(),
    calendarYear: draft.calendarYear.trim(),
    officialUrl: draft.officialUrl.trim(),
    wording: draft.wording.trim(),
    allocation: draft.allocation,
    groups,
  };
  if (draft.totalUnits.trim()) {
    candidate.totalUnits = Number(draft.totalUnits.trim());
  }
  return candidate;
}

function emptyCourseDraft(calendarYear: string): CourseDraft {
  return {
    code: "",
    title: "",
    credits: "3",
    calendarYear,
    offered: ["Fall", "Winter"],
    catalogueUrl: "",
    calendarUrl: "",
    prerequisiteWording: "",
    ruleMode: "none",
    ruleCourses: "",
    ruleMinGrade: "",
    ruleConcurrent: false,
    ruleManualText: "",
    ruleJson: "",
  };
}

function courseToDraft(course: Course): CourseDraft {
  let ruleMode: RuleMode = "none";
  let ruleCourses = "";
  let ruleMinGrade = "";
  let ruleConcurrent = false;
  let ruleManualText = "";
  let ruleJson = "";

  if (course.rule) {
    if (course.rule.kind === "course") {
      ruleMode = "course";
      ruleCourses = course.rule.code;
      ruleMinGrade = course.rule.minGrade ?? "";
      ruleConcurrent = course.rule.concurrent === true;
    } else if (course.rule.kind === "manual") {
      ruleMode = "manual";
      ruleManualText = course.rule.text;
    } else if (course.rule.kind === "exclusion") {
      ruleMode = "exclusion";
      ruleCourses = course.rule.codes.join(", ");
    } else if (
      (course.rule.kind === "all" || course.rule.kind === "oneOf") &&
      course.rule.of.every(
        (child) => child.kind === "course" && !child.minGrade && !child.concurrent,
      )
    ) {
      ruleMode = course.rule.kind;
      ruleCourses = course.rule.of
        .map((child) => (child.kind === "course" ? child.code : ""))
        .join(", ");
    } else {
      ruleMode = "json";
      ruleJson = JSON.stringify(course.rule, null, 2);
    }
  }

  return {
    code: course.code,
    title: course.title,
    credits: String(course.credits),
    calendarYear: course.calendarYear,
    offered: [...course.offered],
    catalogueUrl: course.officialUrls.catalogue,
    calendarUrl: course.officialUrls.calendar,
    prerequisiteWording: course.prerequisiteWording ?? "",
    ruleMode,
    ruleCourses,
    ruleMinGrade,
    ruleConcurrent,
    ruleManualText,
    ruleJson,
  };
}

function buildCourseCandidate(draft: CourseDraft): {
  candidate: Record<string, unknown>;
  parseError: string | null;
} {
  let rule: unknown = null;
  if (draft.ruleMode === "course") {
    const code = splitCodes(draft.ruleCourses)[0] ?? "";
    rule = {
      kind: "course",
      code,
      ...(draft.ruleMinGrade.trim() ? { minGrade: draft.ruleMinGrade.trim() } : {}),
      ...(draft.ruleConcurrent ? { concurrent: true } : {}),
    };
  } else if (draft.ruleMode === "all" || draft.ruleMode === "oneOf") {
    const codes = splitCodes(draft.ruleCourses);
    rule = {
      kind: draft.ruleMode,
      of: codes.map((code) => ({ kind: "course", code })),
    };
  } else if (draft.ruleMode === "exclusion") {
    rule = {
      kind: "exclusion",
      codes: splitCodes(draft.ruleCourses),
    };
  } else if (draft.ruleMode === "manual") {
    rule = {
      kind: "manual",
      text: draft.ruleManualText.trim(),
    };
  } else if (draft.ruleMode === "json") {
    if (!draft.ruleJson.trim()) {
      return { candidate: {}, parseError: "rule: enter a valid JSON rule object" };
    }
    try {
      rule = JSON.parse(draft.ruleJson);
    } catch {
      return { candidate: {}, parseError: "rule: invalid JSON syntax" };
    }
  }

  return {
    parseError: null,
    candidate: {
      code: draft.code.trim(),
      title: draft.title.trim(),
      credits: Number(draft.credits.trim()),
      offered: draft.offered,
      calendarYear: draft.calendarYear.trim(),
      prerequisiteWording: draft.prerequisiteWording.trim() || null,
      rule,
      officialUrls: {
        catalogue: draft.catalogueUrl.trim(),
        calendar: draft.calendarUrl.trim(),
      },
    },
  };
}

function downloadTextFile(filename: string, content: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ContributeStudio({ courses, defaultCalendarYear }: ContributeStudioProps) {
  const [tab, setTab] = useState<StudioTab>("program");
  const local = useLocalContributions();

  // Program state
  const [programDraft, setProgramDraft] = useState<ProgramDraft>(() =>
    emptyProgramDraft(defaultCalendarYear),
  );
  const [programBatch, setProgramBatch] = useState<Program[] | null>(null);
  const [programNotice, setProgramNotice] = useState<string[]>([]);
  const [programError, setProgramError] = useState<string[]>([]);
  const [pasteUrl, setPasteUrl] = useState("");
  const [pasteText, setPasteText] = useState("");
  const [draggingProgramFile, setDraggingProgramFile] = useState(false);
  const [readingPdf, setReadingPdf] = useState(false);
  const programFileRef = useRef<HTMLInputElement>(null);

  // Course state
  const [courseDraft, setCourseDraft] = useState<CourseDraft>(() =>
    emptyCourseDraft(defaultCalendarYear),
  );
  const [courseBatch, setCourseBatch] = useState<Course[] | null>(null);
  const [courseFilter, setCourseFilter] = useState("");
  const [courseNotice, setCourseNotice] = useState<string[]>([]);
  const [courseError, setCourseError] = useState<string[]>([]);
  const courseFileRef = useRef<HTMLInputElement>(null);

  const [statusMessage, setStatusMessage] = useState("");

  // Live validation for Program
  const programValidation = useMemo(() => {
    if (programBatch) return { ok: true as const, value: programBatch };
    const result = validateProgramRecord(buildProgramCandidate(programDraft));
    return result.ok
      ? { ok: true as const, value: [result.value] }
      : { ok: false as const, errors: result.errors };
  }, [programDraft, programBatch]);

  // Live validation for Course
  const courseValidation = useMemo(() => {
    if (courseBatch) return { ok: true as const, value: courseBatch };
    const { candidate, parseError } = buildCourseCandidate(courseDraft);
    if (parseError) return { ok: false as const, errors: [parseError] };
    const result = validateCourseRecord(candidate);
    return result.ok
      ? { ok: true as const, value: [result.value] }
      : { ok: false as const, errors: result.errors };
  }, [courseDraft, courseBatch]);

  const matchingCourses = useMemo(() => {
    const q = courseFilter.trim().toLowerCase();
    if (!q) return courses.slice(0, 30);
    return courses
      .filter((c) => c.code.toLowerCase().includes(q) || c.title.toLowerCase().includes(q))
      .slice(0, 30);
  }, [courses, courseFilter]);

  const previewRuleLines = useMemo(() => {
    if (!courseValidation.ok || courseBatch) return [];
    const course = courseValidation.value[0];
    return course ? requirementLines(course) : [];
  }, [courseValidation, courseBatch]);

  async function processProgramFile(file: File) {
    setProgramError([]);
    setProgramNotice([]);
    setStatusMessage("");

    const lower = file.name.toLowerCase();
    if (lower.endsWith(".pdf")) {
      setReadingPdf(true);
      try {
        const { programs: extracted, notes } = await extractProgramsFromPdfFile(file, {
          fallbackYear: defaultCalendarYear,
          officialUrl: pasteUrl || programDraft.officialUrl,
        });
        if (extracted.length === 0) {
          setProgramError(
            notes.length > 0
              ? notes
              : [`Could not extract program requirements from ${file.name}.`],
          );
          return;
        }
        if (extracted.length === 1 && extracted[0]) {
          setProgramBatch(null);
          setProgramDraft(programToDraft(extracted[0]));
        } else {
          setProgramBatch(extracted);
        }
        setProgramNotice(notes);
      } catch {
        setProgramError([
          `Could not read ${file.name} as a PDF. Make sure you used "Print this page" → Save as PDF.`,
        ]);
      } finally {
        setReadingPdf(false);
      }
      return;
    }

    let text: string;
    try {
      text = await file.text();
    } catch {
      setProgramError(["Could not read the selected file."]);
      return;
    }

    if (lower.endsWith(".csv")) {
      const parsed = parseProgramsCsv(text);
      if (!parsed.ok) {
        setProgramError(parsed.errors);
        return;
      }
      if (parsed.value.length === 1 && parsed.value[0]) {
        setProgramBatch(null);
        setProgramDraft(programToDraft(parsed.value[0]));
        setProgramNotice([`Loaded "${parsed.value[0].title}" from ${file.name}.`]);
      } else {
        setProgramBatch(parsed.value);
        setProgramNotice([
          `Loaded ${parsed.value.length} valid programs from ${file.name}. You can preview all of them locally or submit them together.`,
        ]);
      }
      return;
    }

    if (lower.endsWith(".html") || lower.endsWith(".htm")) {
      const { program, notes } = extractProgramDraftFromHtml(text, {
        fallbackYear: defaultCalendarYear,
        officialUrl: pasteUrl || programDraft.officialUrl,
      });
      setProgramBatch(null);
      setProgramDraft(programToDraft(program));
      setProgramNotice(notes);
      return;
    }

    // Default: JSON
    try {
      const raw: unknown = JSON.parse(text);
      const parsed = validateProgramList(raw);
      if (!parsed.ok) {
        setProgramError(parsed.errors);
        return;
      }
      if (parsed.value.length === 1 && parsed.value[0]) {
        setProgramBatch(null);
        setProgramDraft(programToDraft(parsed.value[0]));
        setProgramNotice([`Loaded "${parsed.value[0].title}" from ${file.name}.`]);
      } else {
        setProgramBatch(parsed.value);
        setProgramNotice([`Loaded ${parsed.value.length} valid programs from ${file.name}.`]);
      }
    } catch {
      setProgramError([`Could not parse ${file.name} as JSON, CSV, or HTML.`]);
    }
  }

  async function handleProgramUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    await processProgramFile(file);
  }

  function handleExtractFromPastedText() {
    setProgramError([]);
    setProgramNotice([]);
    setStatusMessage("");
    if (!pasteText.trim()) {
      setProgramError(["Paste text copied from a Calendar program page first."]);
      return;
    }
    const { program, notes } = extractProgramDraftFromText(pasteText, {
      officialUrl: pasteUrl || programDraft.officialUrl,
      fallbackYear: defaultCalendarYear,
    });
    setProgramBatch(null);
    setProgramDraft(programToDraft(program));
    setProgramNotice(notes);
  }

  async function handleCourseUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setCourseError([]);
    setCourseNotice([]);
    setStatusMessage("");

    try {
      const raw: unknown = JSON.parse(await file.text());
      const parsed = validateCourseList(raw);
      if (!parsed.ok) {
        setCourseError(parsed.errors);
        return;
      }
      if (parsed.value.length === 1 && parsed.value[0]) {
        setCourseBatch(null);
        setCourseDraft(courseToDraft(parsed.value[0]));
        setCourseNotice([`Loaded ${parsed.value[0].code} from ${file.name}.`]);
      } else {
        setCourseBatch(parsed.value);
        setCourseNotice([`Loaded ${parsed.value.length} valid courses from ${file.name}.`]);
      }
    } catch {
      setCourseError([`Could not parse ${file.name} as valid Course JSON.`]);
    }
  }

  function handleSaveProgramsLocally() {
    if (!programValidation.ok) return;
    upsertLocalPrograms(programValidation.value);
    const n = programValidation.value.length;
    setStatusMessage(
      `Saved ${n} program${n === 1 ? "" : "s"} to this browser. Open My plan or Roadmap to test them now.`,
    );
  }

  function handleSaveCoursesLocally() {
    if (!courseValidation.ok) return;
    upsertLocalCourses(courseValidation.value);
    const n = courseValidation.value.length;
    setStatusMessage(
      `Saved ${n} course override${n === 1 ? "" : "s"} to this browser. Open My plan or Roadmap to see the updated rules.`,
    );
  }

  async function handleCopyJson(records: Program[] | Course[]) {
    try {
      await navigator.clipboard.writeText(JSON.stringify(records, null, 2));
      setStatusMessage("Copied validated JSON to clipboard.");
    } catch {
      setStatusMessage("Clipboard unavailable — use Download JSON instead.");
    }
  }

  async function handleSubmitGitHub(kind: "program" | "course", records: Program[] | Course[]) {
    const first = records[0];
    const officialUrl =
      kind === "program" ? (first as Program).officialUrl : (first as Course).officialUrls.calendar;
    const calendarYear = first?.calendarYear ?? defaultCalendarYear;
    const issue = formatGitHubContributionIssue({
      kind,
      records,
      officialUrl,
      calendarYear,
      summary:
        kind === "program"
          ? `Contributed ${records.length} program requirement record(s).`
          : `Contributed ${records.length} course / prerequisite record(s).`,
    });

    if (issue.truncatedForUrl) {
      try {
        await navigator.clipboard.writeText(JSON.stringify(records, null, 2));
        setStatusMessage(
          "Payload is large for a URL — copied the JSON to your clipboard. Paste it into the GitHub Issue that opens.",
        );
      } catch {
        setStatusMessage(
          "Payload is large for a URL — click Download JSON or Copy JSON and paste it into the GitHub Issue.",
        );
      }
    }
    window.open(issue.url, "_blank", "noopener,noreferrer");
  }

  const updateGroup = (index: number, patch: Partial<GroupDraft>) => {
    setProgramBatch(null);
    setProgramDraft((prev) => ({
      ...prev,
      groups: prev.groups.map((g, i) => (i === index ? { ...g, ...patch } : g)),
    }));
  };

  return (
    <div className={styles.wrap}>
      <section className={styles.tile} aria-label="Contribution mode">
        <div className={styles.tabs} role="tablist" aria-label="Contribution type">
          <button
            type="button"
            role="tab"
            id="tab-program"
            aria-selected={tab === "program"}
            aria-controls="panel-program"
            className={styles.tab}
            onClick={() => {
              setTab("program");
              setStatusMessage("");
            }}
          >
            Degree program &amp; requirements
          </button>
          <button
            type="button"
            role="tab"
            id="tab-course"
            aria-selected={tab === "course"}
            aria-controls="panel-course"
            className={styles.tab}
            onClick={() => {
              setTab("course");
              setStatusMessage("");
            }}
          >
            Course / prerequisite fix
          </button>
        </div>
        <p className={styles.quiet}>
          Real university data stays out of git history (ADR-0003). Contributions are reviewed via
          GitHub Issues and published to the private data bundle — submit only structured facts,
          course codes, unit thresholds, and links to official calendar pages.
        </p>
      </section>

      {tab === "program" ? (
        <section
          id="panel-program"
          role="tabpanel"
          aria-labelledby="tab-program"
          className={styles.tile}
        >
          <h2>Degree program &amp; requirements</h2>

          <div className={styles.quickBox}>
            <h3>Import from a Print-Friendly Calendar PDF (recommended)</h3>
            <ol className={styles.stepsList}>
              <li>
                Open your degree page in the{" "}
                <a
                  href="https://calendar.ualberta.ca/content.php?catoid=69&navoid=20886"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  official UAlberta Calendar
                </a>{" "}
                and copy its URL into the field below.
              </li>
              <li>
                Click the <strong>Print this page</strong> (printer) icon at the top right, then
                choose <strong>Save as PDF</strong>.
              </li>
              <li>
                Drop the saved <code>.pdf</code> file below — Coursewise extracts every program
                option (Honors, Major, Minor) and its requirement groups automatically.
              </li>
            </ol>

            <div className={styles.grid}>
              <label className={`${styles.field} ${styles.fieldWide}`}>
                <span className={styles.label}>Official Calendar page URL</span>
                <input
                  className={styles.input}
                  type="url"
                  placeholder="https://calendar.ualberta.ca/preview_program.php?catoid=69&poid=..."
                  value={pasteUrl}
                  onChange={(e) => {
                    const nextUrl = e.target.value;
                    setPasteUrl(nextUrl);
                    if (programBatch && /^https:\/\/\S+$/.test(nextUrl.trim())) {
                      setProgramBatch(
                        programBatch.map((p) => ({ ...p, officialUrl: nextUrl.trim() })),
                      );
                    }
                  }}
                />
              </label>
            </div>

            {/* biome-ignore lint/a11y/noStaticElementInteractions: drop zone wraps an accessible file input */}
            <div
              className={`${styles.dropZone} ${draggingProgramFile ? styles.dropZoneActive : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDraggingProgramFile(true);
              }}
              onDragLeave={() => setDraggingProgramFile(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDraggingProgramFile(false);
                const file = e.dataTransfer.files?.[0];
                if (file) void processProgramFile(file);
              }}
            >
              <label htmlFor="program-file-upload">
                {readingPdf ? (
                  <strong>Reading Print-Friendly PDF…</strong>
                ) : (
                  <>
                    Drop a Calendar <code>.pdf</code> here (or <code>.html</code>, <code>.csv</code>
                    , <code>.json</code>):
                  </>
                )}
              </label>
              <input
                ref={programFileRef}
                id="program-file-upload"
                type="file"
                accept=".pdf,.json,.csv,.html,.htm"
                disabled={readingPdf}
                onChange={handleProgramUpload}
              />
            </div>

            <details>
              <summary className={styles.label} style={{ cursor: "pointer" }}>
                Or paste copied text / download CSV template
              </summary>
              <div className={styles.grid} style={{ marginTop: 10 }}>
                <label className={`${styles.field} ${styles.fieldWide}`}>
                  <span className={styles.label}>Paste copied Calendar page text</span>
                  <textarea
                    className={styles.textarea}
                    placeholder="Paste program requirements text here, then click Extract draft..."
                    value={pasteText}
                    onChange={(e) => setPasteText(e.target.value)}
                  />
                </label>
              </div>
              <div className={styles.actions} style={{ marginTop: 10 }}>
                <button
                  type="button"
                  className={styles.secondary}
                  disabled={!pasteText.trim()}
                  onClick={handleExtractFromPastedText}
                >
                  Extract draft from pasted text
                </button>
                <button
                  type="button"
                  className={styles.secondary}
                  onClick={() =>
                    downloadTextFile(
                      "coursewise-programs-template.csv",
                      PROGRAMS_CSV_TEMPLATE,
                      "text/csv",
                    )
                  }
                >
                  Download CSV template
                </button>
                {programBatch?.[0] && (
                  <button
                    type="button"
                    className={styles.secondary}
                    onClick={() => {
                      const first = programBatch[0];
                      if (first) setProgramDraft(programToDraft(first));
                      setProgramBatch(null);
                    }}
                  >
                    Edit first program in form
                  </button>
                )}
              </div>
            </details>
          </div>

          {programError.length > 0 && (
            <div className={styles.statusErr} role="alert">
              <strong>Could not import file:</strong>
              <ul className={styles.errorList}>
                {programError.map((err) => (
                  <li key={err}>{err}</li>
                ))}
              </ul>
            </div>
          )}

          {programNotice.length > 0 && (
            <div className={styles.statusNote}>
              {programNotice.map((note) => (
                <div key={note}>{note}</div>
              ))}
            </div>
          )}

          {programBatch ? (
            <div>
              <h3>Batch ready ({programBatch.length} programs)</h3>
              <ul className={styles.previewList}>
                {programBatch.map((p) => (
                  <li key={`${p.id}-${p.calendarYear}`} className={styles.previewItem}>
                    <div>
                      <strong>{p.title}</strong>{" "}
                      <span className={styles.previewMeta}>
                        ({p.id} · {p.calendarYear} · {p.groups.length} groups)
                      </span>
                    </div>
                    <button
                      type="button"
                      className={styles.secondary}
                      onClick={() => {
                        setProgramDraft(programToDraft(p));
                        setProgramBatch(null);
                      }}
                    >
                      Edit in form
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <>
              <div className={styles.grid}>
                <label className={styles.field}>
                  <span className={styles.label}>Program ID</span>
                  <input
                    className={styles.input}
                    placeholder="e.g. ualberta/bsc-computing-science"
                    value={programDraft.id}
                    onChange={(e) => setProgramDraft({ ...programDraft, id: e.target.value })}
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.label}>Program title</span>
                  <input
                    className={styles.input}
                    placeholder="e.g. BSc Major in Computing Science"
                    value={programDraft.title}
                    onChange={(e) => setProgramDraft({ ...programDraft, title: e.target.value })}
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.label}>Calendar year (YYYY-YY)</span>
                  <input
                    className={styles.input}
                    placeholder="2026-27"
                    value={programDraft.calendarYear}
                    onChange={(e) =>
                      setProgramDraft({ ...programDraft, calendarYear: e.target.value })
                    }
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.label}>Total units (optional)</span>
                  <input
                    className={styles.input}
                    type="number"
                    min="0"
                    step="0.5"
                    placeholder="120"
                    value={programDraft.totalUnits}
                    onChange={(e) =>
                      setProgramDraft({ ...programDraft, totalUnits: e.target.value })
                    }
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.label}>Course allocation</span>
                  <select
                    className={styles.select}
                    value={programDraft.allocation}
                    onChange={(e) =>
                      setProgramDraft({
                        ...programDraft,
                        allocation: e.target.value as "exclusive" | "shared",
                      })
                    }
                  >
                    <option value="exclusive">
                      Exclusive (each course fills at most one group)
                    </option>
                    <option value="shared">
                      Shared (courses may count across multiple groups)
                    </option>
                  </select>
                </label>
                <label className={`${styles.field} ${styles.fieldWide}`}>
                  <span className={styles.label}>Official calendar URL (https://)</span>
                  <input
                    className={styles.input}
                    type="url"
                    placeholder="https://calendar.ualberta.ca/preview_program.php?..."
                    value={programDraft.officialUrl}
                    onChange={(e) =>
                      setProgramDraft({ ...programDraft, officialUrl: e.target.value })
                    }
                  />
                </label>
                <label className={`${styles.field} ${styles.fieldWide}`}>
                  <span className={styles.label}>Short calendar heading / summary</span>
                  <input
                    className={styles.input}
                    placeholder="e.g. BSc Major in Computing Science Requirements (2026-27)"
                    value={programDraft.wording}
                    onChange={(e) => setProgramDraft({ ...programDraft, wording: e.target.value })}
                  />
                </label>
              </div>

              <div className={styles.groups}>
                <div className={styles.groupHead}>
                  <h3>Requirement groups</h3>
                  <button
                    type="button"
                    className={styles.secondary}
                    onClick={() =>
                      setProgramDraft((prev) => ({
                        ...prev,
                        groups: [...prev.groups, emptyGroup(prev.groups.length + 1)],
                      }))
                    }
                  >
                    + Add requirement group
                  </button>
                </div>

                {programDraft.groups.map((group, index) => (
                  <div key={group._key} className={styles.groupCard}>
                    <div className={styles.groupHead}>
                      <strong>Group {index + 1}</strong>
                      {programDraft.groups.length > 1 && (
                        <button
                          type="button"
                          className={styles.secondary}
                          onClick={() =>
                            setProgramDraft((prev) => ({
                              ...prev,
                              groups: prev.groups.filter((_, i) => i !== index),
                            }))
                          }
                        >
                          Remove group
                        </button>
                      )}
                    </div>
                    <div className={styles.grid}>
                      <label className={styles.field}>
                        <span className={styles.label}>Group kind</span>
                        <select
                          className={styles.select}
                          value={group.kind}
                          onChange={(e) =>
                            updateGroup(index, {
                              kind: e.target.value as RequirementGroup["kind"],
                            })
                          }
                        >
                          <option value="all">All courses required (all)</option>
                          <option value="units">Minimum units from selector (units)</option>
                          <option value="cap">Maximum units cap (cap)</option>
                          <option value="manual">Manual / advisory check (manual)</option>
                        </select>
                      </label>
                      <label className={styles.field}>
                        <span className={styles.label}>Group ID (unique)</span>
                        <input
                          className={styles.input}
                          placeholder="e.g. core"
                          value={group.id}
                          onChange={(e) => updateGroup(index, { id: e.target.value })}
                        />
                      </label>
                      <label className={styles.field}>
                        <span className={styles.label}>Label</span>
                        <input
                          className={styles.input}
                          placeholder="e.g. Core CMPUT courses"
                          value={group.label}
                          onChange={(e) => updateGroup(index, { label: e.target.value })}
                        />
                      </label>

                      {group.kind === "all" && (
                        <label className={`${styles.field} ${styles.fieldWide}`}>
                          <span className={styles.label}>Required courses (comma-separated)</span>
                          <input
                            className={styles.input}
                            placeholder="e.g. CMPUT 174, CMPUT 175, CMPUT 201"
                            value={group.courses}
                            onChange={(e) => updateGroup(index, { courses: e.target.value })}
                          />
                        </label>
                      )}

                      {(group.kind === "units" || group.kind === "cap") && (
                        <>
                          <label className={styles.field}>
                            <span className={styles.label}>
                              {group.kind === "cap" ? "Max units" : "Min units"}
                            </span>
                            <input
                              className={styles.input}
                              type="number"
                              min="0"
                              step="0.5"
                              value={group.units}
                              onChange={(e) => updateGroup(index, { units: e.target.value })}
                            />
                          </label>
                          <label className={styles.field}>
                            <span className={styles.label}>
                              Subjects (optional, comma-separated)
                            </span>
                            <input
                              className={styles.input}
                              placeholder="e.g. CMPUT, MATH"
                              value={group.subjects}
                              onChange={(e) => updateGroup(index, { subjects: e.target.value })}
                            />
                          </label>
                          <label className={styles.field}>
                            <span className={styles.label}>Explicit courses (optional)</span>
                            <input
                              className={styles.input}
                              placeholder="e.g. STAT 151, STAT 252"
                              value={group.courses}
                              onChange={(e) => updateGroup(index, { courses: e.target.value })}
                            />
                          </label>
                          <label className={styles.field}>
                            <span className={styles.label}>Min level (optional)</span>
                            <input
                              className={styles.input}
                              type="number"
                              min="0"
                              placeholder="300"
                              value={group.minLevel}
                              onChange={(e) => updateGroup(index, { minLevel: e.target.value })}
                            />
                          </label>
                          <label className={styles.field}>
                            <span className={styles.label}>Max level (optional)</span>
                            <input
                              className={styles.input}
                              type="number"
                              min="0"
                              placeholder="499"
                              value={group.maxLevel}
                              onChange={(e) => updateGroup(index, { maxLevel: e.target.value })}
                            />
                          </label>
                          <label className={styles.field}>
                            <span className={styles.label}>Exclude courses (optional)</span>
                            <input
                              className={styles.input}
                              placeholder="e.g. CMPUT 101"
                              value={group.excludeCourses}
                              onChange={(e) =>
                                updateGroup(index, { excludeCourses: e.target.value })
                              }
                            />
                          </label>
                        </>
                      )}

                      {group.kind === "manual" && (
                        <label className={`${styles.field} ${styles.fieldWide}`}>
                          <span className={styles.label}>Advisory check text</span>
                          <input
                            className={styles.input}
                            placeholder="e.g. Maintain minimum GPA and residence rules in the official calendar."
                            value={group.text}
                            onChange={(e) => updateGroup(index, { text: e.target.value })}
                          />
                        </label>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {programValidation.ok ? (
            <div className={styles.statusOk}>
              <strong>Valid program schema.</strong> {programValidation.value.length} program record
              {programValidation.value.length === 1 ? "" : "s"} ready to preview locally or submit
              via GitHub.
            </div>
          ) : (
            <div className={styles.statusErr}>
              <strong>Complete these fields to validate:</strong>
              <ul className={styles.errorList}>
                {programValidation.errors.map((err) => (
                  <li key={err}>{err}</li>
                ))}
              </ul>
            </div>
          )}

          <div className={styles.actions}>
            <button
              type="button"
              className={styles.primary}
              disabled={!programValidation.ok}
              onClick={handleSaveProgramsLocally}
            >
              Try locally on My plan &amp; Roadmap
            </button>
            <button
              type="button"
              className={styles.secondary}
              disabled={!programValidation.ok}
              onClick={() =>
                programValidation.ok && handleSubmitGitHub("program", programValidation.value)
              }
            >
              Submit via GitHub Issue
            </button>
            <button
              type="button"
              className={styles.secondary}
              disabled={!programValidation.ok}
              onClick={() =>
                programValidation.ok &&
                downloadTextFile(
                  "programs.json",
                  `${JSON.stringify(programValidation.value, null, 2)}\n`,
                  "application/json",
                )
              }
            >
              Download JSON
            </button>
            <button
              type="button"
              className={styles.secondary}
              disabled={!programValidation.ok}
              onClick={() => programValidation.ok && handleCopyJson(programValidation.value)}
            >
              Copy JSON
            </button>
          </div>
        </section>
      ) : (
        <section
          id="panel-course"
          role="tabpanel"
          aria-labelledby="tab-course"
          className={styles.tile}
        >
          <h2>Course / prerequisite fix</h2>

          <div className={styles.importBar}>
            <label htmlFor="course-file-upload">Import course JSON (.json):</label>
            <input
              ref={courseFileRef}
              id="course-file-upload"
              type="file"
              accept=".json"
              onChange={handleCourseUpload}
            />
            <label htmlFor="course-lookup">Or pre-fill from catalogue:</label>
            <input
              id="course-lookup"
              className={styles.input}
              style={{ maxWidth: 200 }}
              placeholder="Filter (e.g. CMPUT 201)"
              value={courseFilter}
              onChange={(e) => setCourseFilter(e.target.value)}
            />
            <select
              aria-label="Pick existing course to pre-fill"
              className={styles.select}
              style={{ maxWidth: 280 }}
              defaultValue=""
              onChange={(e) => {
                const picked = courses.find((c) => c.code === e.target.value);
                if (picked) {
                  setCourseBatch(null);
                  setCourseDraft(courseToDraft(picked));
                  setCourseNotice([`Pre-filled ${picked.code} (${picked.title}).`]);
                }
              }}
            >
              <option value="">Choose a course…</option>
              {matchingCourses.map((c) => (
                <option key={`${c.code}-${c.calendarYear}`} value={c.code}>
                  {c.code} — {c.title}
                </option>
              ))}
            </select>
          </div>

          {courseError.length > 0 && (
            <div className={styles.statusErr} role="alert">
              <strong>Could not import file:</strong>
              <ul className={styles.errorList}>
                {courseError.map((err) => (
                  <li key={err}>{err}</li>
                ))}
              </ul>
            </div>
          )}

          {courseNotice.length > 0 && (
            <div className={styles.statusNote}>
              {courseNotice.map((note) => (
                <div key={note}>{note}</div>
              ))}
            </div>
          )}

          {courseBatch ? (
            <div>
              <h3>Batch ready ({courseBatch.length} courses)</h3>
              <ul className={styles.previewList}>
                {courseBatch.map((c) => (
                  <li key={`${c.code}-${c.calendarYear}`} className={styles.previewItem}>
                    <div>
                      <strong>{c.code}</strong> — {c.title}{" "}
                      <span className={styles.previewMeta}>({c.calendarYear})</span>
                    </div>
                    <button
                      type="button"
                      className={styles.secondary}
                      onClick={() => {
                        setCourseDraft(courseToDraft(c));
                        setCourseBatch(null);
                      }}
                    >
                      Edit in form
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <>
              <div className={styles.grid}>
                <label className={styles.field}>
                  <span className={styles.label}>Course code</span>
                  <input
                    className={styles.input}
                    placeholder="e.g. CMPUT 201"
                    value={courseDraft.code}
                    onChange={(e) => setCourseDraft({ ...courseDraft, code: e.target.value })}
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.label}>Course title</span>
                  <input
                    className={styles.input}
                    placeholder="e.g. Practical Programming Methodology"
                    value={courseDraft.title}
                    onChange={(e) => setCourseDraft({ ...courseDraft, title: e.target.value })}
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.label}>Credits (units)</span>
                  <input
                    className={styles.input}
                    type="number"
                    min="0"
                    step="0.5"
                    value={courseDraft.credits}
                    onChange={(e) => setCourseDraft({ ...courseDraft, credits: e.target.value })}
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.label}>Calendar year (YYYY-YY)</span>
                  <input
                    className={styles.input}
                    value={courseDraft.calendarYear}
                    onChange={(e) =>
                      setCourseDraft({ ...courseDraft, calendarYear: e.target.value })
                    }
                  />
                </label>
                <div className={`${styles.field} ${styles.fieldWide}`}>
                  <span className={styles.label}>Terms offered</span>
                  <div className={styles.checks}>
                    {SEASONS.map((season) => (
                      <label key={season} className={styles.checkLabel}>
                        <input
                          type="checkbox"
                          checked={courseDraft.offered.includes(season)}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? [...courseDraft.offered, season]
                              : courseDraft.offered.filter((s) => s !== season);
                            setCourseDraft({ ...courseDraft, offered: next });
                          }}
                        />
                        {season}
                      </label>
                    ))}
                  </div>
                </div>
                <label className={styles.field}>
                  <span className={styles.label}>Official catalogue URL (https://)</span>
                  <input
                    className={styles.input}
                    type="url"
                    placeholder="https://apps.ualberta.ca/catalogue/course/..."
                    value={courseDraft.catalogueUrl}
                    onChange={(e) =>
                      setCourseDraft({ ...courseDraft, catalogueUrl: e.target.value })
                    }
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.label}>Official calendar URL (https://)</span>
                  <input
                    className={styles.input}
                    type="url"
                    placeholder="https://calendar.ualberta.ca/..."
                    value={courseDraft.calendarUrl}
                    onChange={(e) =>
                      setCourseDraft({ ...courseDraft, calendarUrl: e.target.value })
                    }
                  />
                </label>
                <label className={`${styles.field} ${styles.fieldWide}`}>
                  <span className={styles.label}>Prerequisite wording (optional)</span>
                  <input
                    className={styles.input}
                    placeholder="Leave blank if none listed"
                    value={courseDraft.prerequisiteWording}
                    onChange={(e) =>
                      setCourseDraft({ ...courseDraft, prerequisiteWording: e.target.value })
                    }
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.label}>Parsed prerequisite rule</span>
                  <select
                    className={styles.select}
                    value={courseDraft.ruleMode}
                    onChange={(e) =>
                      setCourseDraft({ ...courseDraft, ruleMode: e.target.value as RuleMode })
                    }
                  >
                    <option value="none">None (null)</option>
                    <option value="course">Single prerequisite course</option>
                    <option value="all">All of these courses (AND)</option>
                    <option value="oneOf">One of these courses (OR)</option>
                    <option value="exclusion">Credit exclusion</option>
                    <option value="manual">Manual check</option>
                    <option value="json">Custom nested JSON rule</option>
                  </select>
                </label>

                {courseDraft.ruleMode === "course" && (
                  <>
                    <label className={styles.field}>
                      <span className={styles.label}>Prerequisite course code</span>
                      <input
                        className={styles.input}
                        placeholder="e.g. CMPUT 175"
                        value={courseDraft.ruleCourses}
                        onChange={(e) =>
                          setCourseDraft({ ...courseDraft, ruleCourses: e.target.value })
                        }
                      />
                    </label>
                    <label className={styles.field}>
                      <span className={styles.label}>Minimum grade (optional)</span>
                      <input
                        className={styles.input}
                        placeholder="e.g. B-"
                        value={courseDraft.ruleMinGrade}
                        onChange={(e) =>
                          setCourseDraft({ ...courseDraft, ruleMinGrade: e.target.value })
                        }
                      />
                    </label>
                    <label className={styles.checkLabel}>
                      <input
                        type="checkbox"
                        checked={courseDraft.ruleConcurrent}
                        onChange={(e) =>
                          setCourseDraft({ ...courseDraft, ruleConcurrent: e.target.checked })
                        }
                      />
                      Corequisite (may be taken concurrently)
                    </label>
                  </>
                )}

                {(courseDraft.ruleMode === "all" ||
                  courseDraft.ruleMode === "oneOf" ||
                  courseDraft.ruleMode === "exclusion") && (
                  <label className={`${styles.field} ${styles.fieldWide}`}>
                    <span className={styles.label}>Course codes (comma-separated)</span>
                    <input
                      className={styles.input}
                      placeholder="e.g. CMPUT 175, CMPUT 272"
                      value={courseDraft.ruleCourses}
                      onChange={(e) =>
                        setCourseDraft({ ...courseDraft, ruleCourses: e.target.value })
                      }
                    />
                  </label>
                )}

                {courseDraft.ruleMode === "manual" && (
                  <label className={`${styles.field} ${styles.fieldWide}`}>
                    <span className={styles.label}>Manual check instruction</span>
                    <input
                      className={styles.input}
                      placeholder="e.g. Consent of department required."
                      value={courseDraft.ruleManualText}
                      onChange={(e) =>
                        setCourseDraft({ ...courseDraft, ruleManualText: e.target.value })
                      }
                    />
                  </label>
                )}

                {courseDraft.ruleMode === "json" && (
                  <label className={`${styles.field} ${styles.fieldWide}`}>
                    <span className={styles.label}>PrereqRule JSON</span>
                    <textarea
                      className={styles.textarea}
                      placeholder='{"kind":"all","of":[{"kind":"course","code":"CMPUT 175"}]}'
                      value={courseDraft.ruleJson}
                      onChange={(e) => setCourseDraft({ ...courseDraft, ruleJson: e.target.value })}
                    />
                  </label>
                )}
              </div>

              {previewRuleLines.length > 0 && (
                <div className={styles.statusNote}>
                  <strong>Parsed rule preview:</strong>{" "}
                  {previewRuleLines.map((line) => line.label).join(" · ")}
                </div>
              )}
            </>
          )}

          {courseValidation.ok ? (
            <div className={styles.statusOk}>
              <strong>Valid course schema.</strong> {courseValidation.value.length} course record
              {courseValidation.value.length === 1 ? "" : "s"} ready to preview locally or submit
              via GitHub.
            </div>
          ) : (
            <div className={styles.statusErr}>
              <strong>Complete these fields to validate:</strong>
              <ul className={styles.errorList}>
                {courseValidation.errors.map((err) => (
                  <li key={err}>{err}</li>
                ))}
              </ul>
            </div>
          )}

          <div className={styles.actions}>
            <button
              type="button"
              className={styles.primary}
              disabled={!courseValidation.ok}
              onClick={handleSaveCoursesLocally}
            >
              Try locally on My plan &amp; Roadmap
            </button>
            <button
              type="button"
              className={styles.secondary}
              disabled={!courseValidation.ok}
              onClick={() =>
                courseValidation.ok && handleSubmitGitHub("course", courseValidation.value)
              }
            >
              Submit via GitHub Issue
            </button>
            <button
              type="button"
              className={styles.secondary}
              disabled={!courseValidation.ok}
              onClick={() =>
                courseValidation.ok &&
                downloadTextFile(
                  "courses.json",
                  `${JSON.stringify(courseValidation.value, null, 2)}\n`,
                  "application/json",
                )
              }
            >
              Download JSON
            </button>
            <button
              type="button"
              className={styles.secondary}
              disabled={!courseValidation.ok}
              onClick={() => courseValidation.ok && handleCopyJson(courseValidation.value)}
            >
              Copy JSON
            </button>
          </div>
        </section>
      )}

      {statusMessage && (
        <div className={styles.statusOk} role="status" aria-live="polite">
          {statusMessage} <a href="/plan">Open My plan</a> · <a href="/roadmap">Open Roadmap</a>
        </div>
      )}

      <section className={styles.tile} aria-labelledby="local-imports-heading">
        <div className={styles.groupHead}>
          <h2 id="local-imports-heading">Loaded locally in this browser</h2>
          {(local.programs.length > 0 || local.courses.length > 0) && (
            <button
              type="button"
              className={styles.secondary}
              onClick={() => {
                clearLocalContributions();
                setStatusMessage("Cleared all locally imported programs and course overrides.");
              }}
            >
              Clear all local imports
            </button>
          )}
        </div>

        {local.programs.length === 0 && local.courses.length === 0 ? (
          <p className={styles.quiet}>
            Nothing imported locally yet. Use &ldquo;Try locally on My plan &amp; Roadmap&rdquo;
            above to test a program or prerequisite fix right away in this browser.
          </p>
        ) : (
          <>
            {local.programs.length > 0 && (
              <div>
                <h3>Programs ({local.programs.length})</h3>
                <ul className={styles.previewList}>
                  {local.programs.map((program) => (
                    <li
                      key={`${program.id}-${program.calendarYear}`}
                      className={styles.previewItem}
                    >
                      <div>
                        <strong>{program.title}</strong>{" "}
                        <span className={styles.previewMeta}>
                          {program.calendarYear} · {program.groups.length} groups ·{" "}
                          <a href="/plan">My plan</a> ·{" "}
                          <a
                            href={`/roadmap?program=${encodeURIComponent(program.id)}&year=${encodeURIComponent(program.calendarYear)}`}
                          >
                            Roadmap
                          </a>
                        </span>
                      </div>
                      <div className={styles.actions}>
                        <button
                          type="button"
                          className={styles.secondary}
                          onClick={() => {
                            setTab("program");
                            setProgramBatch(null);
                            setProgramDraft(programToDraft(program));
                          }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className={styles.secondary}
                          onClick={() => removeLocalProgram(program.id, program.calendarYear)}
                        >
                          Remove
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {local.courses.length > 0 && (
              <div>
                <h3>Course overrides ({local.courses.length})</h3>
                <ul className={styles.previewList}>
                  {local.courses.map((course) => (
                    <li
                      key={`${course.code}-${course.calendarYear}`}
                      className={styles.previewItem}
                    >
                      <div>
                        <strong>{course.code}</strong> — {course.title}{" "}
                        <span className={styles.previewMeta}>{course.calendarYear}</span>
                      </div>
                      <div className={styles.actions}>
                        <button
                          type="button"
                          className={styles.secondary}
                          onClick={() => {
                            setTab("course");
                            setCourseBatch(null);
                            setCourseDraft(courseToDraft(course));
                          }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className={styles.secondary}
                          onClick={() => removeLocalCourse(course.code, course.calendarYear)}
                        >
                          Remove
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
