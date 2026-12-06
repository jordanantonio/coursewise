import type { Course, PrereqRule, TermSeason } from "./course.generated.ts";
import type { CourseSelector, Program, RequirementGroup } from "./program.generated.ts";

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

const CALENDAR_YEAR_RE = /^[0-9]{4}-[0-9]{2}$/;
const HTTPS_URL_RE = /^https:\/\/\S+$/;
const TERM_SEASONS = new Set<string>(["Fall", "Winter", "Spring", "Summer"]);

const PROGRAM_KEYS = new Set([
  "id",
  "title",
  "calendarYear",
  "officialUrl",
  "wording",
  "totalUnits",
  "allocation",
  "groups",
]);

const SELECTOR_KEYS = new Set(["courses", "subjects", "minLevel", "maxLevel", "excludeCourses"]);

const COURSE_KEYS = new Set([
  "code",
  "title",
  "credits",
  "offered",
  "calendarYear",
  "prerequisiteWording",
  "rule",
  "officialUrls",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function checkUnknownKeys(
  obj: Record<string, unknown>,
  allowed: Set<string>,
  prefix: string,
  errors: string[],
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      errors.push(`${prefix ? `${prefix}.` : ""}${key}: unexpected property`);
    }
  }
}

function validateUniqueStringArray(
  value: unknown,
  path: string,
  minItems: number,
  errors: string[],
): string[] | null {
  if (!Array.isArray(value)) {
    errors.push(`${path}: must be an array of strings`);
    return null;
  }
  if (value.length < minItems) {
    errors.push(`${path}: must contain at least ${minItems} item(s)`);
    return null;
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (!isNonEmptyString(item)) {
      errors.push(`${path}[${i}]: must be a non-empty string`);
      continue;
    }
    if (seen.has(item)) {
      errors.push(`${path}[${i}]: duplicate item "${item}"`);
      continue;
    }
    seen.add(item);
    out.push(item);
  }
  return out;
}

function validateCourseSelector(
  raw: unknown,
  path: string,
  errors: string[],
): CourseSelector | null {
  if (!isPlainObject(raw)) {
    errors.push(`${path}: must be an object`);
    return null;
  }
  checkUnknownKeys(raw, SELECTOR_KEYS, path, errors);
  const selector: CourseSelector = {};
  let props = 0;

  if (raw.courses !== undefined) {
    props++;
    const list = validateUniqueStringArray(raw.courses, `${path}.courses`, 1, errors);
    if (list) selector.courses = list as [string, ...string[]];
  }
  if (raw.subjects !== undefined) {
    props++;
    const list = validateUniqueStringArray(raw.subjects, `${path}.subjects`, 1, errors);
    if (list) selector.subjects = list as [string, ...string[]];
  }
  if (raw.minLevel !== undefined) {
    props++;
    if (typeof raw.minLevel !== "number" || !Number.isInteger(raw.minLevel) || raw.minLevel < 0) {
      errors.push(`${path}.minLevel: must be a non-negative integer`);
    } else {
      selector.minLevel = raw.minLevel;
    }
  }
  if (raw.maxLevel !== undefined) {
    props++;
    if (typeof raw.maxLevel !== "number" || !Number.isInteger(raw.maxLevel) || raw.maxLevel < 0) {
      errors.push(`${path}.maxLevel: must be a non-negative integer`);
    } else {
      selector.maxLevel = raw.maxLevel;
    }
  }
  if (
    selector.minLevel !== undefined &&
    selector.maxLevel !== undefined &&
    selector.minLevel > selector.maxLevel
  ) {
    errors.push(
      `${path}: minLevel (${selector.minLevel}) cannot exceed maxLevel (${selector.maxLevel})`,
    );
  }
  if (raw.excludeCourses !== undefined) {
    props++;
    const list = validateUniqueStringArray(raw.excludeCourses, `${path}.excludeCourses`, 1, errors);
    if (list) selector.excludeCourses = list as [string, ...string[]];
  }
  if (props === 0) {
    errors.push(
      `${path}: must specify at least one of courses, subjects, minLevel, maxLevel, or excludeCourses`,
    );
  }
  return selector;
}

function validateRequirementGroup(
  raw: unknown,
  path: string,
  errors: string[],
): RequirementGroup | null {
  if (!isPlainObject(raw)) {
    errors.push(`${path}: must be an object`);
    return null;
  }
  const kind = raw.kind;
  if (!isNonEmptyString(raw.id)) {
    errors.push(`${path}.id: must be a non-empty string`);
  }
  if (!isNonEmptyString(raw.label)) {
    errors.push(`${path}.label: must be a non-empty string`);
  }

  if (kind === "all") {
    checkUnknownKeys(raw, new Set(["kind", "id", "label", "courses"]), path, errors);
    const courses = validateUniqueStringArray(raw.courses, `${path}.courses`, 1, errors);
    if (!isNonEmptyString(raw.id) || !isNonEmptyString(raw.label) || !courses) return null;
    return {
      kind: "all",
      id: raw.id,
      label: raw.label,
      courses: courses as [string, ...string[]],
    };
  }

  if (kind === "units") {
    checkUnknownKeys(raw, new Set(["kind", "id", "label", "minUnits", "from"]), path, errors);
    if (typeof raw.minUnits !== "number" || !Number.isFinite(raw.minUnits) || raw.minUnits <= 0) {
      errors.push(`${path}.minUnits: must be a positive number`);
    }
    const from = validateCourseSelector(raw.from, `${path}.from`, errors);
    if (
      !isNonEmptyString(raw.id) ||
      !isNonEmptyString(raw.label) ||
      typeof raw.minUnits !== "number" ||
      !from
    ) {
      return null;
    }
    return {
      kind: "units",
      id: raw.id,
      label: raw.label,
      minUnits: raw.minUnits,
      from,
    };
  }

  if (kind === "cap") {
    checkUnknownKeys(raw, new Set(["kind", "id", "label", "maxUnits", "from"]), path, errors);
    if (typeof raw.maxUnits !== "number" || !Number.isFinite(raw.maxUnits) || raw.maxUnits < 0) {
      errors.push(`${path}.maxUnits: must be a non-negative number`);
    }
    const from = validateCourseSelector(raw.from, `${path}.from`, errors);
    if (
      !isNonEmptyString(raw.id) ||
      !isNonEmptyString(raw.label) ||
      typeof raw.maxUnits !== "number" ||
      !from
    ) {
      return null;
    }
    return {
      kind: "cap",
      id: raw.id,
      label: raw.label,
      maxUnits: raw.maxUnits,
      from,
    };
  }

  if (kind === "manual") {
    checkUnknownKeys(raw, new Set(["kind", "id", "label", "text"]), path, errors);
    if (!isNonEmptyString(raw.text)) {
      errors.push(`${path}.text: must be a non-empty string`);
    }
    if (!isNonEmptyString(raw.id) || !isNonEmptyString(raw.label) || !isNonEmptyString(raw.text)) {
      return null;
    }
    return {
      kind: "manual",
      id: raw.id,
      label: raw.label,
      text: raw.text,
    };
  }

  errors.push(`${path}.kind: must be one of "all", "units", "cap", or "manual"`);
  return null;
}

/** Validates a candidate Program record against `program.schema.json`. */
export function validateProgramRecord(raw: unknown): ValidationResult<Program> {
  if (!isPlainObject(raw)) {
    return { ok: false, errors: ["Program must be a JSON object"] };
  }
  const errors: string[] = [];
  checkUnknownKeys(raw, PROGRAM_KEYS, "", errors);

  if (!isNonEmptyString(raw.id)) errors.push("id: must be a non-empty string");
  if (!isNonEmptyString(raw.title)) errors.push("title: must be a non-empty string");
  if (typeof raw.calendarYear !== "string" || !CALENDAR_YEAR_RE.test(raw.calendarYear)) {
    errors.push('calendarYear: must match YYYY-YY (for example "2026-27")');
  }
  if (typeof raw.officialUrl !== "string" || !HTTPS_URL_RE.test(raw.officialUrl)) {
    errors.push("officialUrl: must be an https:// URL");
  }
  if (!isNonEmptyString(raw.wording)) errors.push("wording: must be a non-empty string");
  if (raw.totalUnits !== undefined) {
    if (
      typeof raw.totalUnits !== "number" ||
      !Number.isFinite(raw.totalUnits) ||
      raw.totalUnits < 0
    ) {
      errors.push("totalUnits: must be a non-negative number");
    }
  }
  if (raw.allocation !== "exclusive" && raw.allocation !== "shared") {
    errors.push('allocation: must be "exclusive" or "shared"');
  }

  const groups: RequirementGroup[] = [];
  if (!Array.isArray(raw.groups) || raw.groups.length === 0) {
    errors.push("groups: must be a non-empty array of requirement groups");
  } else {
    const seenIds = new Set<string>();
    for (let i = 0; i < raw.groups.length; i++) {
      const group = validateRequirementGroup(raw.groups[i], `groups[${i}]`, errors);
      if (group) {
        if (seenIds.has(group.id)) {
          errors.push(`groups[${i}].id: duplicate group id "${group.id}"`);
        } else {
          seenIds.add(group.id);
          groups.push(group);
        }
      }
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  const program: Program = {
    id: raw.id as string,
    title: raw.title as string,
    calendarYear: raw.calendarYear as string,
    officialUrl: raw.officialUrl as string,
    wording: raw.wording as string,
    allocation: raw.allocation as "exclusive" | "shared",
    groups: groups as [RequirementGroup, ...RequirementGroup[]],
    ...(raw.totalUnits !== undefined ? { totalUnits: raw.totalUnits as number } : {}),
  };
  return { ok: true, value: program };
}

/** Validates a candidate PrereqRule tree against `course.schema.json`. */
export function validatePrereqRule(
  raw: unknown,
  path = "rule",
  errors: string[] = [],
): ValidationResult<PrereqRule> {
  const localErrors = errors;
  const startLen = localErrors.length;

  const parsed = parsePrereqRule(raw, path, localErrors);
  if (localErrors.length > startLen || !parsed) {
    return { ok: false, errors: localErrors };
  }
  return { ok: true, value: parsed };
}

function parsePrereqRule(raw: unknown, path: string, errors: string[]): PrereqRule | null {
  if (!isPlainObject(raw)) {
    errors.push(`${path}: must be an object`);
    return null;
  }

  if (raw.kind === "course") {
    checkUnknownKeys(raw, new Set(["kind", "code", "minGrade", "concurrent"]), path, errors);
    if (!isNonEmptyString(raw.code)) {
      errors.push(`${path}.code: must be a non-empty string`);
    }
    if (raw.minGrade !== undefined && !isNonEmptyString(raw.minGrade)) {
      errors.push(`${path}.minGrade: must be a non-empty string`);
    }
    if (raw.concurrent !== undefined && raw.concurrent !== true) {
      errors.push(`${path}.concurrent: must be true when present`);
    }
    if (!isNonEmptyString(raw.code)) return null;
    return {
      kind: "course",
      code: raw.code,
      ...(raw.minGrade !== undefined ? { minGrade: raw.minGrade as string } : {}),
      ...(raw.concurrent === true ? { concurrent: true } : {}),
    };
  }

  if (raw.kind === "all" || raw.kind === "oneOf") {
    checkUnknownKeys(raw, new Set(["kind", "of"]), path, errors);
    if (!Array.isArray(raw.of) || raw.of.length === 0) {
      errors.push(`${path}.of: must be a non-empty array of rules`);
      return null;
    }
    const children: PrereqRule[] = [];
    for (let i = 0; i < raw.of.length; i++) {
      const child = parsePrereqRule(raw.of[i], `${path}.of[${i}]`, errors);
      if (child) children.push(child);
    }
    if (children.length === 0) return null;
    return {
      kind: raw.kind,
      of: children as [PrereqRule, ...PrereqRule[]],
    };
  }

  if (raw.kind === "exclusion") {
    checkUnknownKeys(raw, new Set(["kind", "codes"]), path, errors);
    const codes = validateUniqueStringArray(raw.codes, `${path}.codes`, 2, errors);
    if (!codes) return null;
    return {
      kind: "exclusion",
      codes: codes as [string, string, ...string[]],
    };
  }

  if (raw.kind === "manual") {
    checkUnknownKeys(raw, new Set(["kind", "text"]), path, errors);
    if (!isNonEmptyString(raw.text)) {
      errors.push(`${path}.text: must be a non-empty string`);
      return null;
    }
    return { kind: "manual", text: raw.text };
  }

  errors.push(`${path}.kind: must be one of "course", "all", "oneOf", "exclusion", or "manual"`);
  return null;
}

/** Validates a candidate Course record against `course.schema.json`. */
export function validateCourseRecord(raw: unknown): ValidationResult<Course> {
  if (!isPlainObject(raw)) {
    return { ok: false, errors: ["Course must be a JSON object"] };
  }
  const errors: string[] = [];
  checkUnknownKeys(raw, COURSE_KEYS, "", errors);

  if (!isNonEmptyString(raw.code)) errors.push("code: must be a non-empty string");
  if (!isNonEmptyString(raw.title)) errors.push("title: must be a non-empty string");
  if (typeof raw.credits !== "number" || !Number.isFinite(raw.credits) || raw.credits < 0) {
    errors.push("credits: must be a non-negative number");
  }

  const offered: TermSeason[] = [];
  if (!Array.isArray(raw.offered)) {
    errors.push("offered: must be an array of term seasons");
  } else {
    const seen = new Set<string>();
    for (let i = 0; i < raw.offered.length; i++) {
      const season = raw.offered[i];
      if (typeof season !== "string" || !TERM_SEASONS.has(season)) {
        errors.push(`offered[${i}]: must be Fall, Winter, Spring, or Summer`);
      } else if (seen.has(season)) {
        errors.push(`offered[${i}]: duplicate term "${season}"`);
      } else {
        seen.add(season);
        offered.push(season as TermSeason);
      }
    }
  }

  if (typeof raw.calendarYear !== "string" || !CALENDAR_YEAR_RE.test(raw.calendarYear)) {
    errors.push('calendarYear: must match YYYY-YY (for example "2026-27")');
  }

  if (raw.prerequisiteWording !== null && typeof raw.prerequisiteWording !== "string") {
    errors.push("prerequisiteWording: must be a string or null");
  }

  let rule: PrereqRule | null = null;
  if (raw.rule !== null) {
    const parsed = parsePrereqRule(raw.rule, "rule", errors);
    rule = parsed;
  }

  let officialUrls: { catalogue: string; calendar: string } | null = null;
  if (!isPlainObject(raw.officialUrls)) {
    errors.push("officialUrls: must be an object with catalogue and calendar URLs");
  } else {
    checkUnknownKeys(raw.officialUrls, new Set(["catalogue", "calendar"]), "officialUrls", errors);
    if (
      typeof raw.officialUrls.catalogue !== "string" ||
      !HTTPS_URL_RE.test(raw.officialUrls.catalogue)
    ) {
      errors.push("officialUrls.catalogue: must be an https:// URL");
    }
    if (
      typeof raw.officialUrls.calendar !== "string" ||
      !HTTPS_URL_RE.test(raw.officialUrls.calendar)
    ) {
      errors.push("officialUrls.calendar: must be an https:// URL");
    }
    if (
      typeof raw.officialUrls.catalogue === "string" &&
      typeof raw.officialUrls.calendar === "string"
    ) {
      officialUrls = {
        catalogue: raw.officialUrls.catalogue,
        calendar: raw.officialUrls.calendar,
      };
    }
  }

  if (errors.length > 0 || !officialUrls) return { ok: false, errors };

  return {
    ok: true,
    value: {
      code: raw.code as string,
      title: raw.title as string,
      credits: raw.credits as number,
      offered,
      calendarYear: raw.calendarYear as string,
      prerequisiteWording: raw.prerequisiteWording as string | null,
      rule,
      officialUrls,
    },
  };
}

/** Validates an array (or single object) of Program records. */
export function validateProgramList(raw: unknown): ValidationResult<Program[]> {
  const items = Array.isArray(raw) ? raw : [raw];
  if (items.length === 0) {
    return { ok: false, errors: ["Expected at least one program record"] };
  }
  const errors: string[] = [];
  const programs: Program[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < items.length; i++) {
    const result = validateProgramRecord(items[i]);
    if (!result.ok) {
      for (const err of result.errors) {
        errors.push(items.length === 1 ? err : `program[${i}].${err}`);
      }
    } else {
      const key = `${result.value.id}::${result.value.calendarYear}`;
      if (seen.has(key)) {
        errors.push(
          `program[${i}]: duplicate program "${result.value.id}" (${result.value.calendarYear})`,
        );
      } else {
        seen.add(key);
        programs.push(result.value);
      }
    }
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value: programs };
}

/** Validates an array (or single object) of Course records. */
export function validateCourseList(raw: unknown): ValidationResult<Course[]> {
  const items = Array.isArray(raw) ? raw : [raw];
  if (items.length === 0) {
    return { ok: false, errors: ["Expected at least one course record"] };
  }
  const errors: string[] = [];
  const courses: Course[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < items.length; i++) {
    const result = validateCourseRecord(items[i]);
    if (!result.ok) {
      for (const err of result.errors) {
        errors.push(items.length === 1 ? err : `course[${i}].${err}`);
      }
    } else {
      const key = `${result.value.code}::${result.value.calendarYear}`;
      if (seen.has(key)) {
        errors.push(
          `course[${i}]: duplicate course "${result.value.code}" (${result.value.calendarYear})`,
        );
      } else {
        seen.add(key);
        courses.push(result.value);
      }
    }
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value: courses };
}

/** RFC 4180 CSV parser returning rows of fields. */
function parseCsvRows(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && clean[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((cell) => cell.trim() !== "")) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim() !== "")) rows.push(row);
  }
  return rows;
}

function splitPipe(raw: string | undefined): string[] {
  return (raw ?? "")
    .split("|")
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * Parses a program-requirements CSV matching Coursewise's `ualberta-import programs` format.
 * Columns: id,calendarYear,title,officialUrl,wording,allocation,totalUnits,groupId,kind,label,
 * units,courses,subjects,minLevel,maxLevel,excludeCourses,text
 */
export function parseProgramsCsv(csvText: string): ValidationResult<Program[]> {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) {
    return {
      ok: false,
      errors: ["CSV must contain a header row and at least one requirement row"],
    };
  }
  const headerRow = rows[0];
  if (!headerRow) {
    return {
      ok: false,
      errors: ["CSV must contain a header row and at least one requirement row"],
    };
  }
  const headers = headerRow.map((h) => h.trim());
  const requiredCols = [
    "id",
    "calendarYear",
    "title",
    "officialUrl",
    "wording",
    "allocation",
    "groupId",
    "kind",
    "label",
  ];
  const missingCols = requiredCols.filter((col) => !headers.includes(col));
  if (missingCols.length > 0) {
    return {
      ok: false,
      errors: [`Missing required CSV column(s): ${missingCols.join(", ")}`],
    };
  }

  const errors: string[] = [];
  const byKey = new Map<string, Record<string, unknown>>();

  for (let r = 1; r < rows.length; r++) {
    const lineNum = r + 1;
    const cells = rows[r] ?? [];
    const record: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      const col = headers[c];
      if (col) record[col] = (cells[c] ?? "").trim();
    }

    const id = record.id ?? "";
    const calendarYear = record.calendarYear ?? "";
    const meta: Record<string, unknown> = {
      id,
      calendarYear,
      title: record.title ?? "",
      officialUrl: record.officialUrl ?? "",
      wording: record.wording ?? "",
      allocation: record.allocation ?? "",
    };
    if (record.totalUnits) {
      const total = Number(record.totalUnits);
      if (!Number.isFinite(total) || total < 0) {
        errors.push(`Line ${lineNum}: totalUnits must be a non-negative number`);
        continue;
      }
      meta.totalUnits = total;
    }

    const key = `${id}::${calendarYear}`;
    let program = byKey.get(key);
    if (!program) {
      program = { ...meta, groups: [] };
      byKey.set(key, program);
    } else {
      for (const [k, v] of Object.entries(meta)) {
        if (program[k] !== v) {
          errors.push(`Line ${lineNum}: inconsistent program ${k} for "${id}" (${calendarYear})`);
        }
      }
      if ("totalUnits" in program && !("totalUnits" in meta)) {
        errors.push(
          `Line ${lineNum}: inconsistent program totalUnits for "${id}" (${calendarYear})`,
        );
      }
    }

    const kind = record.kind ?? "";
    const group: Record<string, unknown> = {
      kind,
      id: record.groupId ?? "",
      label: record.label ?? "",
    };

    if (kind === "manual") {
      group.text = record.text ?? "";
    } else if (kind === "all") {
      group.courses = splitPipe(record.courses);
    } else if (kind === "units" || kind === "cap") {
      const units = Number(record.units);
      if (!record.units || !Number.isFinite(units)) {
        errors.push(`Line ${lineNum}: units must be a finite number for "${kind}" groups`);
        continue;
      }
      group[kind === "cap" ? "maxUnits" : "minUnits"] = units;
      const selector: Record<string, unknown> = {};
      const courses = splitPipe(record.courses);
      if (courses.length > 0) selector.courses = courses;
      const subjects = splitPipe(record.subjects);
      if (subjects.length > 0) selector.subjects = subjects;
      if (record.minLevel) {
        const minLevel = Number(record.minLevel);
        if (!Number.isInteger(minLevel)) {
          errors.push(`Line ${lineNum}: minLevel must be an integer`);
          continue;
        }
        selector.minLevel = minLevel;
      }
      if (record.maxLevel) {
        const maxLevel = Number(record.maxLevel);
        if (!Number.isInteger(maxLevel)) {
          errors.push(`Line ${lineNum}: maxLevel must be an integer`);
          continue;
        }
        selector.maxLevel = maxLevel;
      }
      const excludeCourses = splitPipe(record.excludeCourses);
      if (excludeCourses.length > 0) selector.excludeCourses = excludeCourses;
      group.from = selector;
    } else {
      errors.push(`Line ${lineNum}: unknown group kind "${kind}"`);
      continue;
    }

    (program.groups as Record<string, unknown>[]).push(group);
  }

  if (errors.length > 0) return { ok: false, errors };
  return validateProgramList([...byKey.values()]);
}

export const PROGRAMS_CSV_TEMPLATE = [
  "id,calendarYear,title,officialUrl,wording,allocation,totalUnits,groupId,kind,label,units,courses,subjects,minLevel,maxLevel,excludeCourses,text",
  'example/bsc-example,2026-27,BSc in Example Studies,https://calendar.example.edu/2026-27/bsc-example,"BSc in Example Studies (24 units)",exclusive,24,core,all,Core courses,,SYN 101|SYN 201,,,,,',
  'example/bsc-example,2026-27,BSc in Example Studies,https://calendar.example.edu/2026-27/bsc-example,"BSc in Example Studies (24 units)",exclusive,24,senior,units,Senior SYN courses,6,,SYN,300,,,',
  'example/bsc-example,2026-27,BSc in Example Studies,https://calendar.example.edu/2026-27/bsc-example,"BSc in Example Studies (24 units)",exclusive,24,standing,manual,Academic standing,,,,,,,"Maintain minimum program GPA and residence rules in the official calendar."',
].join("\n");

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/\s+/g, " ")
    .trim();
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, " "));
}

function slugifyId(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || "imported-program";
}

const COURSE_CODE_RE = /\b([A-Z]{2,6}(?:\s+[A-Z]{1,3})?)\s+(\d{3,4}[A-Z]?)\b/g;
const NON_SUBJECTS = new Set([
  "THE",
  "AND",
  "FOR",
  "WITH",
  "FROM",
  "UNITS",
  "UNIT",
  "YEAR",
  "TERM",
  "FALL",
  "WINTER",
  "SPRING",
  "SUMMER",
  "LEVEL",
  "GRADE",
  "PAGE",
  "HTTP",
  "HTTPS",
  "HTML",
  "TABLE",
  "NOTE",
  "TOTAL",
]);

function extractCourseCodes(text: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(COURSE_CODE_RE)) {
    const rawSubject = match[1];
    const num = match[2];
    if (!rawSubject || !num) continue;
    const subject = rawSubject.replace(/\s+/g, " ").trim();
    if (NON_SUBJECTS.has(subject)) continue;
    const code = `${subject} ${num}`;
    if (!seen.has(code)) {
      seen.add(code);
      found.push(code);
    }
  }
  return found;
}

export interface PdfTextLine {
  text: string;
  fontSize: number;
}

function fixPdfLigatures(text: string): string {
  return text
    .replace(/\b([A-Za-z]{2,})\s+(fi|fl)\s+([a-z]{2,})\b/g, "$1$2$3")
    .replace(/\b([A-Za-z]{2,})\s+(fi|fl)\b/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

function parseLevelSubjectSelector(text: string): CourseSelector | null {
  const clean = text.replace(/^[•\-*]\s*/, "").trim();
  const subjects: string[] = [];
  for (const m of clean.matchAll(/\b([A-Z]{2,6}(?:\s+[A-Z]{1,3})?)\b/g)) {
    const token = m[1];
    if (!token || NON_SUBJECTS.has(token) || token.length < 2) continue;
    // Skip single-letter or common words in uppercase
    if (/^(?:OR|IN|OF|AT|TO|AN|BY|ON|AS|ANY|ALL|GPA|ONE|TWO|SEE|AND|THE|NOT)$/.test(token)) {
      continue;
    }
    if (!subjects.includes(token)) subjects.push(token);
  }

  let minLevel: number | undefined;
  let maxLevel: number | undefined;

  const rangeMatch = clean.match(/\b([1-9]00)\s*[-–]\s*(?:and|to|or)\s*([1-9]00)\s*-?\s*level/i);
  const aboveMatch = clean.match(/\b([1-9]00)\s*-?\s*level\s*(?:or\s+(?:above|higher)|\+)/i);
  const singleLevelMatch = clean.match(/\b([1-9]00)\s*-?\s*level\b/i);

  if (rangeMatch?.[1] && rangeMatch[2]) {
    minLevel = Number(rangeMatch[1]);
    maxLevel = Number(rangeMatch[2]) + 99;
  } else if (aboveMatch?.[1]) {
    minLevel = Number(aboveMatch[1]);
  } else if (singleLevelMatch?.[1]) {
    const lvl = Number(singleLevelMatch[1]);
    minLevel = lvl;
    maxLevel = lvl + 99;
  }

  if (subjects.length === 0 && minLevel === undefined && maxLevel === undefined) {
    return null;
  }
  return {
    ...(subjects.length > 0 ? { subjects: subjects as [string, ...string[]] } : {}),
    ...(minLevel !== undefined ? { minLevel } : {}),
    ...(maxLevel !== undefined ? { maxLevel } : {}),
  };
}

/**
 * Extracts one or more validated Program records from structured lines of a
 * browser-printed Calendar PDF (e.g. "Print this page" -> Save as PDF).
 */
export function extractProgramsFromPdfLines(
  rawLines: readonly PdfTextLine[],
  options?: { officialUrl?: string; fallbackYear?: string },
): { programs: Program[]; notes: string[] } {
  const fallbackYear = options?.fallbackYear ?? "2026-27";
  const notes: string[] = [];

  // 1. Clean lines, capture official URL if non-truncated, strip print headers/footers.
  let detectedUrl: string | null = null;
  let calendarYear = fallbackYear;
  const cleaned: PdfTextLine[] = [];

  for (const line of rawLines) {
    const text = fixPdfLigatures(line.text);
    if (!text) continue;

    // Capture full non-truncated URL from browser print header/footer
    const urlMatch = text.match(/https:\/\/[^\s]+/);
    if (urlMatch?.[0] && !urlMatch[0].endsWith("...") && !urlMatch[0].endsWith("…")) {
      detectedUrl ??= urlMatch[0];
    }

    // Drop browser print headers/footers & campus alert banners before year extraction
    if (/^Program:\s+.*https?:\/\//i.test(text)) continue;
    if (/^\d+\s+of\s+\d+\s+\d{4}-\d{2}-\d{2}/i.test(text)) continue;
    if (/^Page\s+\d+\s+of\s+\d+$/i.test(text)) continue;
    if (/^https?:\/\/\S+$/i.test(text)) continue;
    if (/More information\s*»$/i.test(text)) continue;

    // Capture academic calendar year (must be consecutive years, e.g. 2026-2027 or 2026-27)
    const yearMatch = text.match(/\b(20\d{2})\s*[-–]\s*(?:20)?(\d{2})\b/);
    if (yearMatch?.[1] && yearMatch[2]) {
      const startYr = Number(yearMatch[1]);
      const endShort = Number(yearMatch[2]);
      if (endShort === (startYr + 1) % 100) {
        calendarYear = `${yearMatch[1]}-${yearMatch[2]}`;
      }
    }

    cleaned.push({ text, fontSize: line.fontSize });
  }

  const officialUrl =
    options?.officialUrl?.trim() && HTTPS_URL_RE.test(options.officialUrl.trim())
      ? options.officialUrl.trim()
      : (detectedUrl ?? "https://calendar.example.edu/program");

  if (officialUrl === "https://calendar.example.edu/program") {
    notes.push(
      "The PDF print header truncated the URL — paste the full official Calendar URL before submitting.",
    );
  }

  if (cleaned.length === 0) {
    return { programs: [], notes: ["No readable text was found in this PDF."] };
  }

  // 2. Find body font size (mode) to identify heading tiers reliably.
  const sizeCounts = new Map<number, number>();
  for (const line of cleaned) {
    const bucket = Math.round(line.fontSize * 2) / 2;
    sizeCounts.set(bucket, (sizeCounts.get(bucket) ?? 0) + 1);
  }
  let bodySize = 9;
  let maxCount = 0;
  for (const [size, count] of sizeCounts) {
    if (count > maxCount) {
      maxCount = count;
      bodySize = size;
    }
  }

  // 3. Collect total-unit hints from overview bullets, e.g. "• Major in Computing Science (54 units)".
  const totalUnitsByTitle = new Map<string, number>();
  for (const line of cleaned) {
    const m = line.text.match(/^[•\-*]\s*(.+?)\s*\((\d+(?:\.\d+)?)\s*units?\)$/i);
    if (m?.[1] && m[2]) {
      totalUnitsByTitle.set(m[1].trim().toLowerCase(), Number(m[2]));
    }
  }

  // 4. Identify program sections. Multi-program subject-area PDFs have multiple
  //    section headings ending in "Requirements" (e.g. "Major in ... Requirements").
  const isProgramHeading = (line: PdfTextLine): boolean =>
    line.fontSize >= bodySize + 3 &&
    /\bRequirements$/i.test(line.text) &&
    !/^Courses for Subject Area Requirements$/i.test(line.text);

  const programStarts: number[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const line = cleaned[i];
    if (line && isProgramHeading(line)) programStarts.push(i);
  }

  // Fallback for single-program PDFs: find main page title heading.
  const sections: { title: string; lines: PdfTextLine[] }[] = [];
  if (programStarts.length > 0) {
    for (let s = 0; s < programStarts.length; s++) {
      const start = programStarts[s] ?? 0;
      const end = programStarts[s + 1] ?? cleaned.length;
      const heading = cleaned[start]?.text ?? "Imported Program";
      const title = heading.replace(/\s+Requirements$/i, "").trim();
      sections.push({ title, lines: cleaned.slice(start + 1, end) });
    }
  } else {
    const titleLine = cleaned.find(
      (l) => l.fontSize >= bodySize + 3.5 && !/Calendar\s+20\d{2}/i.test(l.text),
    );
    const title = titleLine?.text ?? "Imported Program";
    sections.push({ title, lines: cleaned });
  }

  // 5. Parse each program section into structured requirement groups.
  const programs: Program[] = [];
  const usedProgramIds = new Set<string>();

  for (const section of sections) {
    const groups: RequirementGroup[] = [];
    const usedGroupIds = new Set<string>();
    const makeGroupId = (label: string): string => {
      const base = slugifyId(label);
      let candidate = base;
      let n = 2;
      while (usedGroupIds.has(candidate)) candidate = `${base}-${n++}`;
      usedGroupIds.add(candidate);
      return candidate;
    };

    let currentGroupLabel = "Required courses";
    let inNotes = false;
    let pendingAll: string[] = [];
    let activeUnits: {
      minUnits: number;
      isCap: boolean;
      label: string;
      courses: string[];
      selector: CourseSelector | null;
    } | null = null;

    const flushAll = () => {
      if (pendingAll.length === 0) return;
      const unique = [...new Set(pendingAll)];
      groups.push({
        kind: "all",
        id: makeGroupId(currentGroupLabel),
        label: currentGroupLabel,
        courses: unique as [string, ...string[]],
      });
      pendingAll = [];
    };

    const flushUnits = () => {
      if (!activeUnits) return;
      const uniqueCourses = [...new Set(activeUnits.courses)];
      let from: CourseSelector | null = null;
      let label = activeUnits.label;

      if (uniqueCourses.length > 0) {
        from = { courses: uniqueCourses as [string, ...string[]] };
        const preview =
          uniqueCourses.length <= 3
            ? uniqueCourses.join(" / ")
            : `${uniqueCourses.slice(0, 2).join(" / ")} + ${uniqueCourses.length - 2} more`;
        label = `${currentGroupLabel}: ${activeUnits.minUnits} units (${preview})`;
      } else if (activeUnits.selector) {
        from = activeUnits.selector;
        const subj = from.subjects?.join("/") ?? "courses";
        const lvl =
          from.minLevel !== undefined && from.maxLevel !== undefined
            ? `${from.minLevel}–${from.maxLevel}-level `
            : from.minLevel !== undefined
              ? `${from.minLevel}+ level `
              : "";
        label = `${currentGroupLabel}: ${activeUnits.minUnits} units of ${lvl}${subj}`;
      }

      if (from) {
        if (activeUnits.isCap) {
          groups.push({
            kind: "cap",
            id: makeGroupId(label),
            label,
            maxUnits: activeUnits.minUnits,
            from,
          });
        } else {
          groups.push({
            kind: "units",
            id: makeGroupId(label),
            label,
            minUnits: activeUnits.minUnits,
            from,
          });
        }
      }
      activeUnits = null;
    };

    for (const line of section.lines) {
      const text = line.text;

      // Group heading (e.g. Foundation Courses, Senior Courses, Notes)
      if (line.fontSize >= bodySize + 2.5) {
        flushAll();
        flushUnits();
        if (/^Notes?$/i.test(text)) {
          inNotes = true;
          groups.push({
            kind: "manual",
            id: makeGroupId("program-notes"),
            label: "Program notes & substitutions",
            text: "Review the official calendar notes for permitted course substitutions and GPA/standing rules.",
          });
        } else {
          inNotes = false;
          currentGroupLabel = text;
        }
        continue;
      }

      if (inNotes) continue;

      // Unit subgroup heading (e.g. "3 units from", "18 units from", "Maximum 42 units")
      const unitsHeaderMatch = text.match(
        /^(?:(maximum|max|at most)\s+)?(\d+(?:\.\d+)?)\s*(?:units?|credits?)(?:\s+(?:from|in|of))?$/i,
      );
      if (unitsHeaderMatch?.[2] && (line.fontSize >= bodySize + 1 || /^[0-9]/.test(text))) {
        flushAll();
        flushUnits();
        activeUnits = {
          minUnits: Number(unitsHeaderMatch[2]),
          isCap: Boolean(unitsHeaderMatch[1]),
          label: `${currentGroupLabel}: ${unitsHeaderMatch[2]} units`,
          courses: [],
          selector: null,
        };
        continue;
      }

      // Bullet item or course line
      const codes = extractCourseCodes(text);
      if (activeUnits) {
        if (codes.length > 0) {
          // On a course bullet like "• CMPUT 174 - Intro (See Note 1)", take the leading course code
          const leading = codes[0];
          if (leading) activeUnits.courses.push(leading);
        } else {
          const selector = parseLevelSubjectSelector(text);
          if (selector) activeUnits.selector = selector;
        }
      } else if (codes.length > 0 && /^[•\-*]/.test(text)) {
        const leading = codes[0];
        if (leading) pendingAll.push(leading);
      }
    }

    flushAll();
    flushUnits();

    if (groups.length === 0) continue;

    const baseId = `community/${slugifyId(section.title)}`;
    let id = baseId;
    let n = 2;
    while (usedProgramIds.has(id)) id = `${baseId}-${n++}`;
    usedProgramIds.add(id);

    const totalUnits = totalUnitsByTitle.get(section.title.toLowerCase());
    const candidate: Program = {
      id,
      title: section.title,
      calendarYear,
      officialUrl,
      wording: `${section.title} Requirements (${calendarYear} calendar)`,
      allocation: "exclusive",
      ...(totalUnits !== undefined ? { totalUnits } : {}),
      groups: groups as [RequirementGroup, ...RequirementGroup[]],
    };

    const checked = validateProgramRecord(candidate);
    if (checked.ok) programs.push(checked.value);
  }

  if (programs.length === 0) {
    notes.push("Could not detect structured requirement groups in this PDF.");
  } else {
    notes.push(
      `Extracted ${programs.length} program${programs.length === 1 ? "" : "s"} from the Print-Friendly PDF — review the groups below, then preview on My plan or Roadmap.`,
    );
  }

  return { programs, notes };
}

/**
 * Extracts a best-effort Program draft from plain text copied directly from a
 * Calendar program page (e.g. Cmd+A / Cmd+C in the browser).
 */
export function extractProgramDraftFromText(
  text: string,
  options?: { officialUrl?: string; fallbackYear?: string },
): { program: Program; notes: string[] } {
  const fallbackYear = options?.fallbackYear ?? "2026-27";
  const officialUrl =
    options?.officialUrl?.trim() && HTTPS_URL_RE.test(options.officialUrl.trim())
      ? options.officialUrl.trim()
      : "https://calendar.example.edu/program";
  const notes: string[] = [];

  if (officialUrl === "https://calendar.example.edu/program") {
    notes.push("Paste the official calendar URL above so reviewers can verify the requirements.");
  }

  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  const yearMatch = text.match(/\b(20\d{2})\s*[-–]\s*(?:20)?(\d{2})\b/);
  const calendarYear = yearMatch ? `${yearMatch[1]}-${yearMatch[2]}` : fallbackYear;

  const totalUnitsMatch = text.match(
    /\b(\d{2,3})\s*(?:units|credits)\s*(?:required|total|of\s+coursework|in\s+total)?/i,
  );
  const totalUnits = totalUnitsMatch ? Number(totalUnitsMatch[1]) : undefined;

  const navNoise =
    /^(skip to|home|calendar|print|help|search|my portfolio|back to|table of contents)/i;
  const title =
    lines.find((line) => line.length >= 6 && line.length <= 120 && !navNoise.test(line)) ??
    "Imported Program";

  const sections: { heading: string; body: string }[] = [];
  let currentHeading = "Program requirements";
  let buffer: string[] = [];

  const isHeadingLine = (line: string): boolean => {
    if (line.length < 3 || line.length > 90) return false;
    if (extractCourseCodes(line).length > 0) return false;
    if (/[.;]$/.test(line)) return false;
    return /^(?:year\s+\d|core|required|program|faculty|degree|elective|option|minor|major|honors|honours|specialization|academic\s+standing|residen|note|additional|junior|senior|breadth|science|arts|communication|mathematics|computing)/i.test(
      line,
    );
  };

  for (const line of lines) {
    if (isHeadingLine(line)) {
      if (buffer.length > 0) {
        sections.push({ heading: currentHeading, body: buffer.join("\n") });
        buffer = [];
      }
      currentHeading = line.replace(/:$/, "").trim();
    } else {
      buffer.push(line);
    }
  }
  if (buffer.length > 0) {
    sections.push({ heading: currentHeading, body: buffer.join("\n") });
  }

  const groups: RequirementGroup[] = [];
  const usedIds = new Set<string>();
  const uniqueGroupId = (label: string, fallbackIndex: number): string => {
    const base = slugifyId(label);
    let candidate = base || `group-${fallbackIndex}`;
    let n = 2;
    while (usedIds.has(candidate)) {
      candidate = `${base}-${n++}`;
    }
    usedIds.add(candidate);
    return candidate;
  };

  for (let i = 0; i < sections.length; i++) {
    const section = sections[i];
    if (!section) continue;
    const codes = extractCourseCodes(section.body);
    const unitsMatch = section.body.match(/\b(\d+(?:\.\d+)?)\s*(?:units|credits)\b/i);
    if (codes.length > 0) {
      const id = uniqueGroupId(section.heading, i + 1);
      if (
        unitsMatch &&
        /\b(from|choose|select|of the following|at least|minimum|options?)\b/i.test(section.body)
      ) {
        const minUnits = Number(unitsMatch[1]);
        if (Number.isFinite(minUnits) && minUnits > 0) {
          groups.push({
            kind: "units",
            id,
            label: section.heading,
            minUnits,
            from: { courses: codes as [string, ...string[]] },
          });
          continue;
        }
      }
      groups.push({
        kind: "all",
        id,
        label: section.heading,
        courses: codes as [string, ...string[]],
      });
    } else if (/\b(gpa|standing|residen|approval|permission|placement)\b/i.test(section.body)) {
      const id = uniqueGroupId(section.heading, i + 1);
      groups.push({
        kind: "manual",
        id,
        label: section.heading,
        text: `Verify ${section.heading.toLowerCase()} rules in the official calendar.`,
      });
    }
  }

  if (groups.length === 0) {
    notes.push(
      "No course codes were detected in the pasted text — added a placeholder manual group.",
    );
    groups.push({
      kind: "manual",
      id: "program-requirements",
      label: "Program requirements",
      text: "Add structured course and unit requirement groups from the official calendar.",
    });
  } else {
    notes.push(
      `Extracted ${groups.length} draft requirement group(s) from pasted text — please verify each group against the official calendar.`,
    );
  }

  return {
    program: {
      id: `community/${slugifyId(title)}`,
      title,
      calendarYear,
      officialUrl,
      wording: `${title} (${calendarYear} calendar)`,
      allocation: "exclusive",
      ...(totalUnits !== undefined ? { totalUnits } : {}),
      groups: groups as [RequirementGroup, ...RequirementGroup[]],
    },
    notes,
  };
}

/**
 * Extracts a best-effort Program draft from a locally saved Calendar HTML page
 * (for example, a browser-saved Print Friendly view). Contributors should review
 * and edit every extracted group before previewing or submitting.
 */
export function extractProgramDraftFromHtml(
  html: string,
  fallbackOrOptions: string | { officialUrl?: string; fallbackYear?: string } = "2026-27",
): { program: Program; notes: string[] } {
  const fallbackYear =
    typeof fallbackOrOptions === "string"
      ? fallbackOrOptions
      : (fallbackOrOptions.fallbackYear ?? "2026-27");
  const explicitUrl =
    typeof fallbackOrOptions === "object" &&
    fallbackOrOptions.officialUrl?.trim() &&
    HTTPS_URL_RE.test(fallbackOrOptions.officialUrl.trim())
      ? fallbackOrOptions.officialUrl.trim()
      : null;

  const notes: string[] = [];

  const canonicalMatch = html.match(
    /<link[^>]+rel=["']canonical["'][^>]+href=["'](https:\/\/[^"']+)["']/i,
  );
  const ogUrlMatch = html.match(
    /<meta[^>]+property=["']og:url["'][^>]+content=["'](https:\/\/[^"']+)["']/i,
  );
  const savedFromMatch = html.match(/saved from url=\(\d+\)(https:\/\/[^\s>]+)/i);
  const officialUrl =
    explicitUrl ??
    canonicalMatch?.[1] ??
    ogUrlMatch?.[1] ??
    savedFromMatch?.[1] ??
    "https://calendar.example.edu/program";
  if (!explicitUrl && !canonicalMatch && !ogUrlMatch && !savedFromMatch) {
    notes.push(
      "Could not detect the official calendar URL from the HTML — please paste the official URL.",
    );
  }

  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ");

  const h1Match = cleaned.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const titleMatch = cleaned.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const rawTitle = stripTags(h1Match?.[1] ?? titleMatch?.[1] ?? "Imported Program");
  const title = rawTitle.replace(/\s*[-–|].*calendar.*$/i, "").trim() || "Imported Program";

  const fullText = stripTags(cleaned);
  const yearMatch = fullText.match(/\b(20\d{2})\s*[-–]\s*(?:20)?(\d{2})\b/);
  const calendarYear = yearMatch ? `${yearMatch[1]}-${yearMatch[2]}` : fallbackYear;

  const totalUnitsMatch = fullText.match(
    /\b(\d{2,3})\s*(?:units|credits)\s*(?:required|total|of\s+coursework)/i,
  );
  const totalUnits = totalUnitsMatch ? Number(totalUnitsMatch[1]) : undefined;

  // Split by h2/h3/h4 headings to build requirement group drafts.
  const headingRe = /<h([2-4])[^>]*>([\s\S]*?)<\/h\1>/gi;
  const sections: { heading: string; body: string }[] = [];
  let lastHeading = "Program requirements";
  let lastIndex = 0;

  for (const match of cleaned.matchAll(headingRe)) {
    const start = match.index ?? 0;
    const chunk = cleaned.slice(lastIndex, start);
    if (chunk.trim()) {
      sections.push({ heading: lastHeading, body: stripTags(chunk) });
    }
    lastHeading = stripTags(match[2] ?? "") || "Requirement group";
    lastIndex = start + match[0].length;
  }
  const tail = cleaned.slice(lastIndex);
  if (tail.trim()) {
    sections.push({ heading: lastHeading, body: stripTags(tail) });
  }

  const groups: RequirementGroup[] = [];
  const usedIds = new Set<string>();
  const uniqueGroupId = (label: string, fallbackIndex: number): string => {
    const base = slugifyId(label);
    let candidate = base || `group-${fallbackIndex}`;
    let n = 2;
    while (usedIds.has(candidate)) {
      candidate = `${base}-${n++}`;
    }
    usedIds.add(candidate);
    return candidate;
  };

  for (let i = 0; i < sections.length; i++) {
    const section = sections[i];
    if (!section) continue;
    const codes = extractCourseCodes(section.body);
    const unitsMatch = section.body.match(/\b(\d+(?:\.\d+)?)\s*(?:units|credits)\b/i);
    if (codes.length > 0) {
      const id = uniqueGroupId(section.heading, i + 1);
      if (
        unitsMatch &&
        /\b(from|choose|select|of the following|at least|minimum)\b/i.test(section.body)
      ) {
        const minUnits = Number(unitsMatch[1]);
        if (Number.isFinite(minUnits) && minUnits > 0) {
          groups.push({
            kind: "units",
            id,
            label: section.heading,
            minUnits,
            from: { courses: codes as [string, ...string[]] },
          });
          continue;
        }
      }
      groups.push({
        kind: "all",
        id,
        label: section.heading,
        courses: codes as [string, ...string[]],
      });
    } else if (/\b(gpa|standing|residen|approval|permission|placement)\b/i.test(section.body)) {
      const id = uniqueGroupId(section.heading, i + 1);
      groups.push({
        kind: "manual",
        id,
        label: section.heading,
        text: `Verify ${section.heading.toLowerCase()} rules in the official calendar.`,
      });
    }
  }

  if (groups.length === 0) {
    notes.push(
      "No course codes were automatically detected — added a placeholder manual requirement group.",
    );
    groups.push({
      kind: "manual",
      id: "program-requirements",
      label: "Program requirements",
      text: "Add structured course and unit requirement groups from the official calendar.",
    });
  } else {
    notes.push(
      `Extracted ${groups.length} draft requirement group(s) from HTML — please verify each group against the official calendar.`,
    );
  }

  return {
    program: {
      id: `community/${slugifyId(title)}`,
      title,
      calendarYear,
      officialUrl,
      wording: `${title} (${calendarYear} calendar)`,
      allocation: "exclusive",
      ...(totalUnits !== undefined ? { totalUnits } : {}),
      groups: groups as [RequirementGroup, ...RequirementGroup[]],
    },
    notes,
  };
}

export interface ContributionIssueInput {
  kind: "program" | "course";
  records: Program[] | Course[];
  officialUrl: string;
  calendarYear: string;
  summary: string;
  repo?: string;
}

const DEFAULT_REPO = "jordanantonio/coursewise";
const MAX_GITHUB_URL_LEN = 6500;

/**
 * Formats a validated program or course contribution into a GitHub Issue payload
 * and pre-filled `issues/new` URL (falling back to copy-paste when JSON is large).
 */
export function formatGitHubContributionIssue(input: ContributionIssueInput): {
  title: string;
  body: string;
  url: string;
  truncatedForUrl: boolean;
} {
  const repo = input.repo ?? DEFAULT_REPO;
  const kindLabel = input.kind === "program" ? "Program requirements" : "Course / prerequisite fix";
  const count = input.records.length;
  const firstName =
    input.kind === "program"
      ? ((input.records[0] as Program | undefined)?.title ?? "Program")
      : ((input.records[0] as Course | undefined)?.code ?? "Course");
  const title =
    count === 1
      ? `[Data] ${kindLabel}: ${firstName} (${input.calendarYear})`
      : `[Data] ${kindLabel}: ${count} records (${input.calendarYear})`;

  const jsonPayload = JSON.stringify(input.records, null, 2);
  const body = [
    `### Contribution type`,
    input.kind === "program"
      ? "Program requirements (`program.schema.json`)"
      : "Course / prerequisite fix (`course.schema.json`)",
    "",
    `### Calendar year`,
    input.calendarYear,
    "",
    `### Official source URL`,
    input.officialUrl,
    "",
    `### Summary`,
    input.summary.trim() ||
      `Submitted ${count} ${input.kind} record(s) from Coursewise Contribute.`,
    "",
    `### Validated JSON`,
    "```json",
    jsonPayload,
    "```",
    "",
    `### Data policy checklist`,
    "- [x] Records contain structured factual metadata and links to official pages (no copied calendar prose or personal student data).",
    "- [x] Validated against `@coursewise/core` schema before submission.",
  ].join("\n");

  const baseParams = new URLSearchParams({
    template: "data_contribution.yml",
    title,
    labels: "academic-data,data-contribution",
  });
  const fullParams = new URLSearchParams(baseParams);
  fullParams.set("body", body);
  const fullUrl = `https://github.com/${repo}/issues/new?${fullParams.toString()}`;

  if (fullUrl.length <= MAX_GITHUB_URL_LEN) {
    return { title, body, url: fullUrl, truncatedForUrl: false };
  }

  const shortBody = [
    `### Contribution type`,
    input.kind === "program"
      ? "Program requirements (`program.schema.json`)"
      : "Course / prerequisite fix (`course.schema.json`)",
    "",
    `### Calendar year`,
    input.calendarYear,
    "",
    `### Official source URL`,
    input.officialUrl,
    "",
    `### Summary`,
    input.summary.trim() ||
      `Submitted ${count} ${input.kind} record(s) from Coursewise Contribute.`,
    "",
    `### Validated JSON`,
    "<!-- Paste the copied JSON from Coursewise Contribute below -->",
    "```json",
    "```",
  ].join("\n");
  const shortParams = new URLSearchParams(baseParams);
  shortParams.set("body", shortBody);
  return {
    title,
    body,
    url: `https://github.com/${repo}/issues/new?${shortParams.toString()}`,
    truncatedForUrl: true,
  };
}
