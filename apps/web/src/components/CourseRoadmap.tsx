import { buildCourseRoadmap, type RoadmapCourse } from "@coursewise/core";
import { useMemo } from "react";
import { usePlan } from "../lib/plan.ts";
import { RoadmapGraph } from "./RoadmapGraph.tsx";

interface CourseRoadmapProps {
  courseCode: string;
  calendarYear: string;
  roadmapCourses: RoadmapCourse[];
  headingId: string;
}

/**
 * Interactive prerequisite & unlock roadmap for a single course page.
 * Server-rendered without plan status so the structure is readable with JavaScript off,
 * then hydrates with the student's browser-local plan.
 */
export function CourseRoadmap({
  courseCode,
  calendarYear,
  roadmapCourses,
  headingId,
}: CourseRoadmapProps) {
  const [plan, save] = usePlan(calendarYear);

  const roadmap = useMemo(
    () => buildCourseRoadmap(courseCode, roadmapCourses, { plan }),
    [courseCode, roadmapCourses, plan],
  );

  const coursesByCode = useMemo(
    () => new Map(roadmapCourses.map((c) => [c.code, c])),
    [roadmapCourses],
  );

  if (roadmap.nodes.length <= 1) {
    return (
      <>
        <h2 id={headingId}>Course roadmap</h2>
        <p style={{ margin: 0, color: "var(--cw-text-2)", font: "var(--cw-text-small)" }}>
          No prerequisite chain or follow-up courses are linked to {courseCode} in this catalogue
          yet.
        </p>
      </>
    );
  }

  const upstreamCount = roadmap.nodes.filter((n) => n.role === "prerequisite").length;
  const downstreamCount = roadmap.nodes.filter((n) => n.role === "unlocks").length;
  const summaryParts = [
    upstreamCount > 0
      ? `${upstreamCount} ${upstreamCount === 1 ? "prerequisite course" : "prerequisite courses"} leading here`
      : "no prerequisite courses in this catalogue",
    downstreamCount > 0
      ? `${downstreamCount} ${downstreamCount === 1 ? "course" : "courses"} unlocked ahead`
      : "no follow-up courses listed",
  ];

  return (
    <>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "baseline",
          justifyContent: "space-between",
          gap: "8px 16px",
          marginBottom: "14px",
        }}
      >
        <div>
          <h2 id={headingId} style={{ margin: "0 0 4px" }}>
            Course roadmap
          </h2>
          <p style={{ margin: 0, color: "var(--cw-text-2)", font: "var(--cw-text-small)" }}>
            {summaryParts.join(" · ")}. Hover or select a course to trace its path.
          </p>
        </div>
        <a
          href="/roadmap"
          style={{
            display: "inline-flex",
            alignItems: "center",
            minHeight: "32px",
            fontSize: "14px",
            fontWeight: 600,
            color: "var(--cw-link)",
            textDecoration: "none",
          }}
        >
          Open program roadmaps
        </a>
      </div>
      <RoadmapGraph
        roadmap={roadmap}
        initialSelectedCode={courseCode}
        currentCourseCode={courseCode}
        coursesByCode={coursesByCode}
        plan={plan}
        onSavePlan={save}
        ariaLabel={`Prerequisite roadmap for ${courseCode}`}
      />
    </>
  );
}
