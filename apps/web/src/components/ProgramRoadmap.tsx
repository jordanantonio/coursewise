import {
  buildCourseRoadmap,
  buildProgramRoadmap,
  buildSubjectRoadmap,
  courseSubject,
  findProgram,
  type Program,
  type Roadmap,
  type RoadmapCourse,
} from "@coursewise/core";
import { useEffect, useMemo, useState } from "react";
import { mergeCourses, mergePrograms, useLocalContributions } from "../lib/contributions.ts";
import { calendarLabel } from "../lib/course-format.ts";
import { usePlan } from "../lib/plan.ts";
import styles from "./ProgramRoadmap.module.css";
import { RoadmapGraph } from "./RoadmapGraph.tsx";

interface ProgramMeta {
  id: string;
  title: string;
  years: string[];
}

interface ProgramRoadmapProps {
  courses: RoadmapCourse[];
  programs: Program[];
}

type Mode = "program" | "subject" | "course";

function filterProgramRoadmap(roadmap: Roadmap, filter: string): Roadmap {
  if (filter === "all") return roadmap;

  // Keep matching courses AND all of their upstream prerequisites so chains stay connected.
  const seeds = new Set<string>();
  for (const node of roadmap.nodes) {
    if (filter === "required" && node.role === "required") seeds.add(node.code);
    else if (node.groupIds.includes(filter)) seeds.add(node.code);
  }

  const incoming = new Map<string, string[]>();
  for (const edge of roadmap.edges) {
    const list = incoming.get(edge.to) ?? [];
    list.push(edge.from);
    incoming.set(edge.to, list);
  }

  const kept = new Set<string>(seeds);
  const queue = [...seeds];
  while (queue.length > 0) {
    const curr = queue.shift() as string;
    for (const parent of incoming.get(curr) ?? []) {
      if (!kept.has(parent)) {
        kept.add(parent);
        queue.push(parent);
      }
    }
  }

  const nodes = roadmap.nodes.filter((n) => kept.has(n.code));
  const edges = roadmap.edges.filter((e) => kept.has(e.from) && kept.has(e.to));
  const layers = roadmap.layers
    .map((layer) => ({ ...layer, nodes: layer.nodes.filter((n) => kept.has(n.code)) }))
    .filter((layer) => layer.nodes.length > 0);

  return { ...roadmap, nodes, edges, layers };
}

export function ProgramRoadmap({
  courses: baseCourses,
  programs: basePrograms,
}: ProgramRoadmapProps) {
  const local = useLocalContributions();
  const courses = useMemo(
    () => mergeCourses(baseCourses, local.courses),
    [baseCourses, local.courses],
  );
  const programs = useMemo(
    () => mergePrograms(basePrograms, local.programs),
    [basePrograms, local.programs],
  );
  const calendarYear = courses[0]?.calendarYear ?? "";
  const [plan, save] = usePlan(calendarYear);

  const uniquePrograms = useMemo(() => {
    const map = new Map<string, ProgramMeta>();
    for (const program of programs) {
      const existing = map.get(program.id);
      if (existing) {
        existing.years.push(program.calendarYear);
      } else {
        map.set(program.id, {
          id: program.id,
          title: program.title,
          years: [program.calendarYear],
        });
      }
    }
    for (const entry of map.values()) {
      entry.years.sort((a, b) => b.localeCompare(a));
    }
    return [...map.values()];
  }, [programs]);

  const subjects = useMemo(() => {
    const set = new Set<string>();
    for (const c of courses) {
      const s = courseSubject(c.code);
      if (s) set.add(s);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [courses]);

  const coursesByCode = useMemo(() => new Map(courses.map((c) => [c.code, c])), [courses]);

  const [mode, setMode] = useState<Mode>(uniquePrograms.length > 0 ? "program" : "subject");
  const [selectedProgramId, setSelectedProgramId] = useState<string>(uniquePrograms[0]?.id ?? "");
  const [selectedYear, setSelectedYear] = useState<string>(uniquePrograms[0]?.years[0] ?? "");
  const [groupFilter, setGroupFilter] = useState<string>("all");
  const [selectedSubject, setSelectedSubject] = useState<string>(subjects[0] ?? "");
  const [selectedCourseCode, setSelectedCourseCode] = useState<string>(courses[0]?.code ?? "");
  const [initializedFromPlan, setInitializedFromPlan] = useState(false);

  // Sync from URL query params (?program=...&year=... or ?course=...) on mount,
  // or fall back to the student's primary program in their browser plan.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const paramProgram = params.get("program");
    const paramYear = params.get("year");
    const paramCourse = params.get("course");

    if (paramCourse && coursesByCode.has(paramCourse)) {
      setMode("course");
      setSelectedCourseCode(paramCourse);
      setInitializedFromPlan(true);
      return;
    }

    if (paramProgram) {
      const meta = uniquePrograms.find((p) => p.id === paramProgram);
      if (meta) {
        setMode("program");
        setSelectedProgramId(meta.id);
        setSelectedYear(
          paramYear && meta.years.includes(paramYear) ? paramYear : (meta.years[0] ?? ""),
        );
        setInitializedFromPlan(true);
        return;
      }
    }
  }, [uniquePrograms, coursesByCode]);

  useEffect(() => {
    if (initializedFromPlan || !plan || uniquePrograms.length === 0) return;
    const primary = plan.programs?.[0];
    if (primary) {
      const meta = uniquePrograms.find((p) => p.id === primary.id);
      if (meta) {
        setSelectedProgramId(meta.id);
        setSelectedYear(
          meta.years.includes(primary.entryYear) ? primary.entryYear : (meta.years[0] ?? ""),
        );
      }
    }
    setInitializedFromPlan(true);
  }, [plan, uniquePrograms, initializedFromPlan]);

  const currentProgramMeta = uniquePrograms.find((p) => p.id === selectedProgramId);
  const activeProgram =
    mode === "program" && currentProgramMeta
      ? findProgram(programs, currentProgramMeta.id, selectedYear)
      : null;

  const rawRoadmap = useMemo((): Roadmap | null => {
    if (mode === "program") {
      return activeProgram ? buildProgramRoadmap(activeProgram, courses, { plan }) : null;
    }
    if (mode === "subject" && selectedSubject) {
      return buildSubjectRoadmap(selectedSubject, courses, { plan });
    }
    if (mode === "course" && selectedCourseCode) {
      return buildCourseRoadmap(selectedCourseCode, courses, { plan });
    }
    return null;
  }, [mode, activeProgram, selectedSubject, selectedCourseCode, courses, plan]);

  const displayRoadmap = useMemo(() => {
    if (!rawRoadmap) return null;
    if (mode !== "program") return rawRoadmap;
    return filterProgramRoadmap(rawRoadmap, groupFilter);
  }, [rawRoadmap, mode, groupFilter]);

  const planPrograms = (plan?.programs ?? []).filter((p) =>
    uniquePrograms.some((meta) => meta.id === p.id),
  );

  const courseGroups = activeProgram
    ? activeProgram.groups.filter((g) => g.kind === "all" || g.kind === "units")
    : [];
  const otherGroups = activeProgram
    ? activeProgram.groups.filter((g) => g.kind === "cap" || g.kind === "manual")
    : [];

  return (
    <>
      <section className={`${styles.tile} ${styles.titleTile}`}>
        <div className={styles.titleText}>
          <h1>Roadmap</h1>
          <p>
            See how courses connect through prerequisites across a program, subject, or single
            course.
          </p>
        </div>

        <div className={styles.modeTabs} role="tablist" aria-label="Roadmap view">
          {uniquePrograms.length > 0 && (
            <button
              type="button"
              role="tab"
              aria-selected={mode === "program"}
              className={`${styles.modeTab} ${mode === "program" ? styles.modeTabActive : ""}`}
              onClick={() => setMode("program")}
            >
              By program
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={mode === "subject"}
            className={`${styles.modeTab} ${mode === "subject" ? styles.modeTabActive : ""}`}
            onClick={() => setMode("subject")}
          >
            By subject
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "course"}
            className={`${styles.modeTab} ${mode === "course" ? styles.modeTabActive : ""}`}
            onClick={() => setMode("course")}
          >
            By course
          </button>
        </div>
      </section>

      <section className={`${styles.tile} ${styles.main}`} aria-label="Roadmap explorer">
        {uniquePrograms.length === 0 && (
          <div className={styles.notice}>
            Program requirement definitions aren't loaded for this catalogue yet. You can explore
            prerequisite chains by subject or by individual course below.
          </div>
        )}

        {mode === "program" && uniquePrograms.length > 0 && (
          <>
            {planPrograms.length > 0 && (
              <div className={styles.myPrograms}>
                <span>In your plan:</span>
                {planPrograms.map((pp) => {
                  const meta = uniquePrograms.find((m) => m.id === pp.id);
                  if (!meta) return null;
                  const active = selectedProgramId === pp.id && selectedYear === pp.entryYear;
                  return (
                    <button
                      key={`${pp.id}-${pp.entryYear}`}
                      type="button"
                      className={`${styles.pill} ${active ? styles.pillActive : ""}`}
                      onClick={() => {
                        setSelectedProgramId(meta.id);
                        setSelectedYear(
                          meta.years.includes(pp.entryYear) ? pp.entryYear : (meta.years[0] ?? ""),
                        );
                        setGroupFilter("all");
                      }}
                    >
                      {meta.title} ({calendarLabel(pp.entryYear)})
                    </button>
                  );
                })}
              </div>
            )}

            <div className={styles.controlsBar}>
              <div className={styles.controls}>
                <label className={styles.field} htmlFor="roadmap-program-select">
                  <span className={styles.fieldLabel}>Program</span>
                  <select
                    id="roadmap-program-select"
                    className={styles.select}
                    value={selectedProgramId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedProgramId(nextId);
                      const meta = uniquePrograms.find((m) => m.id === nextId);
                      if (meta && !meta.years.includes(selectedYear)) {
                        setSelectedYear(meta.years[0] ?? "");
                      }
                      setGroupFilter("all");
                    }}
                  >
                    {uniquePrograms.map((meta) => (
                      <option key={meta.id} value={meta.id}>
                        {meta.title}
                      </option>
                    ))}
                  </select>
                </label>

                {currentProgramMeta && (
                  <label className={styles.field} htmlFor="roadmap-year-select">
                    <span className={styles.fieldLabel}>Entry calendar</span>
                    <select
                      id="roadmap-year-select"
                      className={styles.select}
                      value={selectedYear}
                      onChange={(e) => {
                        setSelectedYear(e.target.value);
                        setGroupFilter("all");
                      }}
                    >
                      {currentProgramMeta.years.map((year) => (
                        <option key={year} value={year}>
                          {calendarLabel(year)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              {displayRoadmap && (
                <div className={styles.stats}>
                  <span>
                    <strong>{displayRoadmap.nodes.length}</strong>{" "}
                    {displayRoadmap.nodes.length === 1 ? "course" : "courses"}
                  </span>
                  <span>
                    <strong>{displayRoadmap.edges.length}</strong>{" "}
                    {displayRoadmap.edges.length === 1 ? "prerequisite link" : "prerequisite links"}
                  </span>
                  <span>
                    <strong>{displayRoadmap.layers.length}</strong>{" "}
                    {displayRoadmap.layers.length === 1 ? "stage" : "stages"}
                  </span>
                </div>
              )}
            </div>

            {courseGroups.length > 0 && (
              <fieldset className={styles.filters}>
                <legend className={styles.srOnly}>Filter by requirement group</legend>
                <button
                  type="button"
                  className={`${styles.pill} ${groupFilter === "all" ? styles.pillActive : ""}`}
                  aria-pressed={groupFilter === "all"}
                  onClick={() => setGroupFilter("all")}
                >
                  All courses
                </button>
                <button
                  type="button"
                  className={`${styles.pill} ${groupFilter === "required" ? styles.pillActive : ""}`}
                  aria-pressed={groupFilter === "required"}
                  onClick={() => setGroupFilter("required")}
                >
                  Required only
                </button>
                {courseGroups.map((group) => (
                  <button
                    key={group.id}
                    type="button"
                    className={`${styles.pill} ${groupFilter === group.id ? styles.pillActive : ""}`}
                    aria-pressed={groupFilter === group.id}
                    onClick={() => setGroupFilter(group.id)}
                  >
                    {group.label}
                  </button>
                ))}
              </fieldset>
            )}
          </>
        )}

        {mode === "subject" && (
          <div className={styles.controlsBar}>
            <div className={styles.controls}>
              <label className={styles.field} htmlFor="roadmap-subject-select">
                <span className={styles.fieldLabel}>Subject</span>
                <select
                  id="roadmap-subject-select"
                  className={styles.select}
                  value={selectedSubject}
                  onChange={(e) => setSelectedSubject(e.target.value)}
                >
                  {subjects.map((subject) => (
                    <option key={subject} value={subject}>
                      {subject}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {displayRoadmap && (
              <div className={styles.stats}>
                <span>
                  <strong>{displayRoadmap.nodes.length}</strong> courses
                </span>
                <span>
                  <strong>{displayRoadmap.edges.length}</strong> prerequisite links
                </span>
                <span>
                  <strong>{displayRoadmap.layers.length}</strong> stages
                </span>
              </div>
            )}
          </div>
        )}

        {mode === "course" && (
          <div className={styles.controlsBar}>
            <div className={styles.controls}>
              <label className={styles.field} htmlFor="roadmap-course-select">
                <span className={styles.fieldLabel}>Course</span>
                <select
                  id="roadmap-course-select"
                  className={styles.select}
                  value={selectedCourseCode}
                  onChange={(e) => setSelectedCourseCode(e.target.value)}
                >
                  {courses.map((course) => (
                    <option key={course.code} value={course.code}>
                      {course.code} — {course.title}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {displayRoadmap && (
              <div className={styles.stats}>
                <span>
                  <strong>{displayRoadmap.nodes.length}</strong> courses
                </span>
                <span>
                  <strong>{displayRoadmap.edges.length}</strong> prerequisite links
                </span>
              </div>
            )}
          </div>
        )}

        {displayRoadmap && (
          <>
            <h2 className={styles.roadmapHeading}>{displayRoadmap.title}</h2>
            <RoadmapGraph
              roadmap={displayRoadmap}
              initialSelectedCode={mode === "course" ? selectedCourseCode : null}
              coursesByCode={coursesByCode}
              plan={plan}
              onSavePlan={save}
              ariaLabel={`Prerequisite roadmap for ${displayRoadmap.title}`}
            />
          </>
        )}

        {mode === "program" && activeProgram && otherGroups.length > 0 && (
          <div className={styles.extraSection}>
            <h2>Additional program rules</h2>
            <ul className={styles.extraList}>
              {otherGroups.map((group) => (
                <li key={group.id} className={styles.extraItem}>
                  <strong>{group.label}:</strong>{" "}
                  {group.kind === "cap"
                    ? `At most ${group.maxUnits} units count toward this program.`
                    : group.text}
                </li>
              ))}
            </ul>
          </div>
        )}

        {mode === "program" && activeProgram && (
          <div className={styles.source}>
            <span className={styles.sourceLabel}>
              Official {calendarLabel(activeProgram.calendarYear)} calendar
            </span>
            <span>“{activeProgram.wording}”</span>
            <a href={activeProgram.officialUrl}>
              See official {calendarLabel(activeProgram.calendarYear)} program rules
            </a>
            <span className={styles.advisory}>
              Advisory only — confirm graduation requirements and course prerequisites with the
              official calendar and an academic advisor.
            </span>
          </div>
        )}
      </section>
    </>
  );
}
