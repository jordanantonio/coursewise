import { describe, expect, test } from "vitest";
import type { Course } from "./src/course.generated.ts";
import type { Plan } from "./src/plan.ts";
import type { Program } from "./src/program.generated.ts";
import {
  buildCourseRoadmap,
  buildProgramRoadmap,
  buildSubjectRoadmap,
  extractPrerequisiteEdges,
  groupRoadmapForDisplay,
  roadmapEdgeKey,
  traceRoadmapCourse,
} from "./src/roadmap.ts";

const makeCourse = (
  code: string,
  title: string,
  rule: Course["rule"],
  prerequisiteWording: string | null = null,
): Course => ({
  code,
  title,
  credits: 3,
  offered: ["Fall", "Winter"],
  calendarYear: "2026-27",
  prerequisiteWording,
  rule,
  officialUrls: {
    catalogue: `https://catalogue.example.edu/courses/${code.toLowerCase().replace(/\s+/g, "-")}`,
    calendar: `https://calendar.example.edu/2026-27/${code.toLowerCase().replace(/\s+/g, "-")}`,
  },
});

const catalogue: Course[] = [
  makeCourse("SYN 101", "Foundations", null),
  makeCourse("EXM 130", "Examples in Practice", null),
  makeCourse("EXM 135", "Examples in Theory", null),
  makeCourse("SYN 201", "Intermediate", { kind: "course", code: "SYN 101" }, "SYN 101."),
  makeCourse(
    "SYN 202",
    "Methods",
    {
      kind: "all",
      of: [
        { kind: "course", code: "SYN 101" },
        { kind: "course", code: "EXM 130", concurrent: true },
      ],
    },
    "SYN 101 and corequisite EXM 130.",
  ),
  makeCourse(
    "SYN 301",
    "Applied Synthesis",
    {
      kind: "all",
      of: [
        { kind: "course", code: "SYN 201", minGrade: "C-" },
        {
          kind: "oneOf",
          of: [
            { kind: "course", code: "EXM 130" },
            { kind: "course", code: "EXM 135" },
          ],
        },
        { kind: "exclusion", codes: ["SYN 301", "SYN 302"] },
      ],
    },
    "SYN 201 (min C-) and EXM 130 or EXM 135.",
  ),
  makeCourse(
    "SYN 350",
    "Advanced Synthesis",
    {
      kind: "oneOf",
      of: [
        { kind: "course", code: "SYN 301" },
        { kind: "manual", text: "Consent of the department" },
      ],
    },
    "SYN 301 or consent.",
  ),
  makeCourse("SYN 399", "Capstone Project", null, "Normally taken in the final year."),
  makeCourse("SYN 410", "Research Seminar", { kind: "course", code: "SYN 350" }, "SYN 350."),
];

const program: Program = {
  id: "example/bsc-synthesis",
  title: "BSc in Synthesis",
  calendarYear: "2026-27",
  officialUrl: "https://calendar.example.edu/2026-27/programs/bsc-synthesis",
  wording: "BSc in Synthesis Requirements",
  totalUnits: 24,
  allocation: "exclusive",
  groups: [
    {
      kind: "all",
      id: "core",
      label: "Core synthesis courses",
      courses: ["SYN 201", "SYN 301"],
    },
    {
      kind: "units",
      id: "senior",
      label: "Senior SYN courses",
      minUnits: 6,
      from: { subjects: ["SYN"], minLevel: 300 },
    },
    {
      kind: "manual",
      id: "standing",
      label: "Academic standing",
      text: "Maintain GPA.",
    },
  ],
};

describe("extractPrerequisiteEdges", () => {
  test("extracts required, oneOf, corequisite, minGrade, and ignores exclusions", () => {
    const syn301 = catalogue.find((c) => c.code === "SYN 301") as Course;
    const result = extractPrerequisiteEdges(syn301);
    expect(result.hasManualPrereq).toBe(false);
    expect(result.edges).toEqual([
      {
        from: "EXM 130",
        to: "SYN 301",
        relation: "oneOf",
        concurrent: false,
        choiceGroup: "SYN 301#or-1",
      },
      {
        from: "EXM 135",
        to: "SYN 301",
        relation: "oneOf",
        concurrent: false,
        choiceGroup: "SYN 301#or-1",
      },
      {
        from: "SYN 201",
        to: "SYN 301",
        relation: "required",
        concurrent: false,
        minGrade: "C-",
        choiceGroup: null,
      },
    ]);
  });

  test("marks corequisites and manual or unparsed prerequisites", () => {
    const syn202 = catalogue.find((c) => c.code === "SYN 202") as Course;
    expect(extractPrerequisiteEdges(syn202).edges).toContainEqual({
      from: "EXM 130",
      to: "SYN 202",
      relation: "corequisite",
      concurrent: true,
      choiceGroup: null,
    });

    const syn350 = catalogue.find((c) => c.code === "SYN 350") as Course;
    expect(extractPrerequisiteEdges(syn350).hasManualPrereq).toBe(true);

    const syn399 = catalogue.find((c) => c.code === "SYN 399") as Course;
    expect(extractPrerequisiteEdges(syn399)).toEqual({
      edges: [],
      hasManualPrereq: true,
      manualNotes: ["Normally taken in the final year."],
    });
  });
});

describe("buildCourseRoadmap", () => {
  test("builds upstream prerequisites, target, and downstream unlocks in topological layers", () => {
    const roadmap = buildCourseRoadmap("SYN 301", catalogue);
    expect(roadmap.kind).toBe("course");
    expect(roadmap.focus).toBe("SYN 301");

    const byCode = new Map(roadmap.nodes.map((n) => [n.code, n]));
    expect([...byCode.keys()].sort()).toEqual([
      "EXM 130",
      "EXM 135",
      "SYN 101",
      "SYN 201",
      "SYN 301",
      "SYN 350",
      "SYN 410",
    ]);

    expect(byCode.get("SYN 101")?.role).toBe("prerequisite");
    expect(byCode.get("SYN 201")?.role).toBe("prerequisite");
    expect(byCode.get("SYN 301")?.role).toBe("target");
    expect(byCode.get("SYN 350")?.role).toBe("unlocks");
    expect(byCode.get("SYN 410")?.role).toBe("unlocks");

    // Every edge points strictly forward across layers.
    for (const edge of roadmap.edges) {
      const fromLayer = byCode.get(edge.from)?.layer ?? -1;
      const toLayer = byCode.get(edge.to)?.layer ?? -1;
      expect(fromLayer).toBeLessThan(toLayer);
    }

    expect(roadmap.layers.map((l) => l.label)).toEqual([
      "Foundations",
      "Direct prerequisites",
      "This course",
      "Unlocks next",
      "Unlocks later",
    ]);
  });

  test("caps downstream depth and reports omitted downstream courses", () => {
    const roadmap = buildCourseRoadmap("SYN 301", catalogue, { maxDownstreamDepth: 1 });
    expect(roadmap.nodes.map((n) => n.code)).toContain("SYN 350");
    expect(roadmap.nodes.map((n) => n.code)).not.toContain("SYN 410");
    expect(roadmap.omittedDownstream).toBe(0);

    const limited = buildCourseRoadmap("SYN 301", catalogue, { maxDownstreamNodes: 1 });
    expect(limited.nodes.map((n) => n.code)).toContain("SYN 350");
    expect(limited.nodes.map((n) => n.code)).not.toContain("SYN 410");
    expect(limited.omittedDownstream).toBe(1);
  });

  test("handles missing-from-catalogue prerequisites and cyclic rules without hanging", () => {
    const cyclic: Course[] = [
      makeCourse("CYC 101", "Cycle A", { kind: "course", code: "CYC 102" }),
      makeCourse("CYC 102", "Cycle B", {
        kind: "all",
        of: [
          { kind: "course", code: "CYC 101" },
          { kind: "course", code: "EXT 999" },
        ],
      }),
    ];
    const roadmap = buildCourseRoadmap("CYC 101", cyclic);
    expect(roadmap.nodes.map((n) => n.code).sort()).toEqual(["CYC 101", "CYC 102", "EXT 999"]);
    expect(roadmap.nodes.find((n) => n.code === "EXT 999")?.inCatalogue).toBe(false);
  });

  test("annotates plan status, term, and prerequisite check state when a plan is provided", () => {
    const plan: Plan = {
      version: 3,
      calendarYear: "2026-27",
      terms: [
        { term: { season: "Fall", year: 2026 }, status: "taken", courses: ["SYN 101", "EXM 130"] },
        { term: { season: "Winter", year: 2027 }, status: "planned", courses: ["SYN 201"] },
        { term: { season: "Fall", year: 2027 }, status: "planned", courses: ["SYN 301"] },
      ],
    };
    const roadmap = buildCourseRoadmap("SYN 301", catalogue, { plan });
    const byCode = new Map(roadmap.nodes.map((n) => [n.code, n]));

    expect(byCode.get("SYN 101")?.planStatus).toBe("taken");
    expect(byCode.get("SYN 201")?.planStatus).toBe("planned");
    expect(byCode.get("SYN 201")?.checkState).toBe("met");
    expect(byCode.get("SYN 301")?.planStatus).toBe("planned");
    expect(byCode.get("SYN 301")?.checkState).toBe("manual"); // C- minGrade requires manual check
    expect(byCode.get("SYN 350")?.planStatus).toBe("notInPlan");
  });
});

describe("buildProgramRoadmap", () => {
  test("includes required courses, matching electives, and transitive prerequisites", () => {
    const roadmap = buildProgramRoadmap(program, catalogue);
    expect(roadmap.kind).toBe("program");
    expect(roadmap.title).toBe("BSc in Synthesis");

    const byCode = new Map(roadmap.nodes.map((n) => [n.code, n]));
    // SYN 201 and SYN 301 are required; SYN 350/399/410 match Senior SYN; SYN 101, EXM 130, EXM 135 are pulled in as prerequisites.
    expect(byCode.get("SYN 201")?.role).toBe("required");
    expect(byCode.get("SYN 301")?.role).toBe("required");
    expect(byCode.get("SYN 301")?.groupIds).toEqual(["core", "senior"]);
    expect(byCode.get("SYN 350")?.role).toBe("elective");
    expect(byCode.get("SYN 350")?.groupIds).toEqual(["senior"]);
    expect(byCode.get("SYN 101")?.role).toBe("prerequisite");
    expect(byCode.get("EXM 130")?.role).toBe("prerequisite");
    expect(byCode.get("EXM 135")?.role).toBe("prerequisite");

    // Topological order: SYN 101 < SYN 201 < SYN 301 < SYN 350 < SYN 410
    expect(byCode.get("SYN 101")?.layer).toBe(0);
    expect(byCode.get("SYN 201")?.layer).toBe(1);
    expect(byCode.get("SYN 301")?.layer).toBe(2);
    expect(byCode.get("SYN 350")?.layer).toBe(3);
    expect(byCode.get("SYN 410")?.layer).toBe(4);
  });
});

describe("buildSubjectRoadmap", () => {
  test("includes subject courses and their cross-subject prerequisites", () => {
    const roadmap = buildSubjectRoadmap("SYN", catalogue);
    const byCode = new Map(roadmap.nodes.map((n) => [n.code, n]));
    expect(byCode.get("SYN 301")?.role).toBe("required");
    expect(byCode.get("EXM 130")?.role).toBe("prerequisite");
    expect(byCode.get("EXM 135")?.role).toBe("prerequisite");
  });
});

describe("traceRoadmapCourse", () => {
  test("traces full upstream ancestors, downstream descendants, and connecting edges", () => {
    const roadmap = buildProgramRoadmap(program, catalogue);
    const trace = traceRoadmapCourse(roadmap, "SYN 301");
    expect([...trace.ancestors].sort()).toEqual(["EXM 130", "EXM 135", "SYN 101", "SYN 201"]);
    expect([...trace.descendants].sort()).toEqual(["SYN 350", "SYN 410"]);
    expect(trace.edgeKeys.has(roadmapEdgeKey({ from: "SYN 101", to: "SYN 201" }))).toBe(true);
    expect(trace.edgeKeys.has(roadmapEdgeKey({ from: "SYN 301", to: "SYN 350" }))).toBe(true);
    expect(trace.edgeKeys.has(roadmapEdgeKey({ from: "SYN 350", to: "SYN 410" }))).toBe(true);
  });
});

describe("groupRoadmapForDisplay", () => {
  test("collapses oneOf alternatives into a single choice card while keeping required prereqs separate", () => {
    const roadmap = buildCourseRoadmap("SYN 301", catalogue);
    const display = groupRoadmapForDisplay(roadmap);

    expect(display.hasCollapsedChoices).toBe(true);
    const allItems = display.layers.flatMap((l) => l.items);
    const choiceCard = allItems.find((item) => item.kind === "choice");
    expect(choiceCard).toBeDefined();
    if (choiceCard?.kind === "choice") {
      expect(choiceCard.label).toBe("Pick 1 of 2 · EXM");
      expect(choiceCard.memberCodes).toEqual(["EXM 130", "EXM 135"]);
    }

    // Both direct prerequisites (SYN 201 and the EXM choice card) align in the Direct prerequisites column.
    const directLayer = display.layers.find((l) => l.label === "Direct prerequisites");
    expect(directLayer?.items.map((i) => (i.kind === "course" ? i.node.code : i.label))).toEqual([
      "Pick 1 of 2 · EXM",
      "SYN 201",
    ]);
  });
});
