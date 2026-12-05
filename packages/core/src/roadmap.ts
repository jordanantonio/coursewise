import type { Course, PrereqRule } from "./course.generated.ts";
import { checkCourse, courseEntry, type Plan, summarize, type Term } from "./plan.ts";
import type { Program } from "./program.generated.ts";
import { courseLevel, courseSubject, matchesSelector } from "./program.ts";

export type RoadmapCourse = Pick<
  Course,
  "code" | "title" | "credits" | "offered" | "rule" | "prerequisiteWording" | "calendarYear"
>;

export type RoadmapEdgeRelation = "required" | "oneOf" | "corequisite";

export interface RoadmapEdge {
  /** Prerequisite course code. */
  from: string;
  /** Dependent course code that lists `from` in its prerequisite rule. */
  to: string;
  /** Whether `from` is individually required, part of a one-of choice, or concurrent. */
  relation: RoadmapEdgeRelation;
  /** True when `from` may be taken in the same term as `to`. */
  concurrent: boolean;
  /** Optional minimum grade required on `from` (e.g. "C-"). */
  minGrade?: string;
  /** Shared choice-group id for `oneOf` alternatives targeting `to`; null otherwise. */
  choiceGroup: string | null;
}

export type RoadmapNodeRole = "target" | "prerequisite" | "unlocks" | "required" | "elective";

export type RoadmapPlanStatus = "taken" | "planned" | "notInPlan";

export interface RoadmapNode {
  code: string;
  title: string | null;
  credits: number | null;
  offered: Course["offered"];
  /** False when referenced by a prerequisite or program rule but absent from the loaded catalogue. */
  inCatalogue: boolean;
  /** Topological stage column (0 = foundational / no prerequisites in this graph). */
  layer: number;
  role: RoadmapNodeRole;
  /** Program requirement group ids this course satisfies (empty outside program roadmaps). */
  groupIds: string[];
  /** Human-readable group labels for `groupIds`. */
  groupLabels: string[];
  /** True when the course also has a manual or unparsed prerequisite rule. */
  hasManualPrereq: boolean;
  /** Human-readable manual prerequisite notes extracted from the rule or unparsed wording. */
  manualNotes: string[];
  /** Direct prerequisite course codes included in this roadmap. */
  prereqCodes: string[];
  /** Direct unlocked course codes included in this roadmap. */
  unlockCodes: string[];
  planStatus: RoadmapPlanStatus;
  checkState: ReturnType<typeof summarize> | null;
  term: Term | null;
}

export interface RoadmapLayer {
  index: number;
  label: string;
  nodes: RoadmapNode[];
}

export interface Roadmap {
  kind: "course" | "program" | "subject";
  focus: string;
  title: string;
  nodes: RoadmapNode[];
  edges: RoadmapEdge[];
  layers: RoadmapLayer[];
  /** Downstream courses omitted because of depth or node caps (course roadmaps). */
  omittedDownstream: number;
  /** Elective candidate courses omitted because of per-group caps (program roadmaps). */
  omittedElectives: number;
}

export interface CourseRoadmapOptions {
  plan?: Plan | null;
  /** Maximum downstream hops from the target course (default 2). */
  maxDownstreamDepth?: number;
  /** Maximum downstream nodes to include (default 18). */
  maxDownstreamNodes?: number;
}

export interface ProgramRoadmapOptions {
  plan?: Plan | null;
  /** Maximum elective candidates per `units` group (default 16). */
  maxElectivesPerGroup?: number;
}

export interface SubjectRoadmapOptions {
  plan?: Plan | null;
  /** Maximum courses from the subject to include (default 40). */
  maxCourses?: number;
}

export interface ExtractedPrerequisites {
  edges: RoadmapEdge[];
  hasManualPrereq: boolean;
  manualNotes: string[];
}

/**
 * Extracts directed prerequisite edges (`from` -> `course.code`) from a course's parsed rule.
 * Credit exclusions and self-references are excluded; manual or unparsed wording sets `hasManualPrereq`.
 */
export function extractPrerequisiteEdges(
  course: Pick<Course, "code" | "rule" | "prerequisiteWording">,
): ExtractedPrerequisites {
  if (course.rule === null) {
    const hasManualPrereq = course.prerequisiteWording !== null;
    return {
      edges: [],
      hasManualPrereq,
      manualNotes: hasManualPrereq ? [course.prerequisiteWording as string] : [],
    };
  }

  const byFrom = new Map<string, RoadmapEdge>();
  const manualNotes: string[] = [];
  let hasManualPrereq = false;
  let choiceCounter = 0;

  const visit = (rule: PrereqRule, choiceGroup: string | null) => {
    switch (rule.kind) {
      case "course": {
        if (rule.code === course.code) return;
        const concurrent = Boolean(rule.concurrent);
        const relation: RoadmapEdgeRelation = concurrent
          ? "corequisite"
          : choiceGroup !== null
            ? "oneOf"
            : "required";
        const edge: RoadmapEdge = {
          from: rule.code,
          to: course.code,
          relation,
          concurrent,
          ...(rule.minGrade !== undefined ? { minGrade: rule.minGrade } : {}),
          choiceGroup: relation === "oneOf" ? choiceGroup : null,
        };
        const existing = byFrom.get(rule.code);
        if (!existing || (existing.relation === "oneOf" && edge.relation === "required")) {
          byFrom.set(rule.code, edge);
        }
        return;
      }
      case "all": {
        for (const child of rule.of) visit(child, choiceGroup);
        return;
      }
      case "oneOf": {
        const group = choiceGroup ?? `${course.code}#or-${++choiceCounter}`;
        for (const child of rule.of) visit(child, group);
        return;
      }
      case "manual": {
        hasManualPrereq = true;
        if (!manualNotes.includes(rule.text)) manualNotes.push(rule.text);
        return;
      }
      case "exclusion": {
        return;
      }
    }
  };

  visit(course.rule, null);
  return {
    edges: [...byFrom.values()].sort((a, b) => a.from.localeCompare(b.from)),
    hasManualPrereq,
    manualNotes,
  };
}

interface CatalogueIndex {
  byCode: Map<string, RoadmapCourse>;
  prereqInfo: Map<string, ExtractedPrerequisites>;
  unlocksByCode: Map<string, string[]>;
}

function indexCatalogue(courses: readonly RoadmapCourse[]): CatalogueIndex {
  const byCode = new Map<string, RoadmapCourse>();
  const prereqInfo = new Map<string, ExtractedPrerequisites>();
  const unlocksSets = new Map<string, Set<string>>();

  for (const course of courses) {
    byCode.set(course.code, course);
    const info = extractPrerequisiteEdges(course);
    prereqInfo.set(course.code, info);
    for (const edge of info.edges) {
      let set = unlocksSets.get(edge.from);
      if (!set) {
        set = new Set();
        unlocksSets.set(edge.from, set);
      }
      set.add(course.code);
    }
  }

  const unlocksByCode = new Map<string, string[]>();
  for (const [code, set] of unlocksSets) {
    unlocksByCode.set(
      code,
      [...set].sort((a, b) => a.localeCompare(b)),
    );
  }

  return { byCode, prereqInfo, unlocksByCode };
}

function collectAncestors(seeds: Iterable<string>, index: CatalogueIndex): Set<string> {
  const visited = new Set<string>();
  const queue = [...seeds];
  for (const code of queue) visited.add(code);

  while (queue.length > 0) {
    const current = queue.shift() as string;
    const info = index.prereqInfo.get(current);
    if (!info) continue;
    for (const edge of info.edges) {
      if (!visited.has(edge.from)) {
        visited.add(edge.from);
        queue.push(edge.from);
      }
    }
  }

  return visited;
}

/**
 * Assigns topological stage layers so every prerequisite appears in an earlier layer than its
 * dependent whenever the graph is acyclic, with deterministic cycle-breaking fallback.
 */
function assignLayers(
  codes: readonly string[],
  edges: readonly RoadmapEdge[],
): Map<string, number> {
  const inDegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, string[]>();
  const layers = new Map<string, number>();

  for (const code of codes) {
    inDegree.set(code, 0);
    outgoing.set(code, []);
    incoming.set(code, []);
  }

  for (const edge of edges) {
    if (!inDegree.has(edge.from) || !inDegree.has(edge.to)) continue;
    outgoing.get(edge.from)?.push(edge.to);
    incoming.get(edge.to)?.push(edge.from);
    inDegree.set(edge.to, (inDegree.get(edge.to) ?? 0) + 1);
  }

  const remaining = new Set(codes);
  const ready = codes
    .filter((c) => (inDegree.get(c) ?? 0) === 0)
    .sort((a, b) => a.localeCompare(b));
  for (const code of ready) layers.set(code, 0);

  while (remaining.size > 0) {
    let current = ready.shift();
    if (current === undefined) {
      // Cycle fallback: pick the remaining node with lowest in-degree, then alphabetically.
      const candidates = [...remaining].sort(
        (a, b) => (inDegree.get(a) ?? 0) - (inDegree.get(b) ?? 0) || a.localeCompare(b),
      );
      current = candidates[0] as string;
      const placedParents = (incoming.get(current) ?? [])
        .map((p) => layers.get(p))
        .filter((l): l is number => l !== undefined);
      layers.set(current, placedParents.length > 0 ? Math.max(...placedParents) + 1 : 0);
    }

    if (!remaining.has(current)) continue;
    remaining.delete(current);
    const currentLayer = layers.get(current) ?? 0;

    for (const next of outgoing.get(current) ?? []) {
      if (!remaining.has(next)) continue;
      layers.set(next, Math.max(layers.get(next) ?? 0, currentLayer + 1));
      const nextDeg = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) {
        ready.push(next);
        ready.sort((a, b) => a.localeCompare(b));
      }
    }
  }

  return layers;
}

const roleRank: Record<RoadmapNodeRole, number> = {
  target: 0,
  required: 1,
  elective: 2,
  prerequisite: 3,
  unlocks: 4,
};

function assembleRoadmap(params: {
  kind: Roadmap["kind"];
  focus: string;
  title: string;
  codes: Set<string>;
  roles: Map<string, RoadmapNodeRole>;
  groupsByCode?: Map<string, { ids: string[]; labels: string[] }>;
  index: CatalogueIndex;
  plan?: Plan | null;
  layerLabelFor: (layerIndex: number, targetLayer: number | null) => string;
  targetCode?: string;
  omittedDownstream?: number;
  omittedElectives?: number;
}): Roadmap {
  const {
    kind,
    focus,
    title,
    codes,
    roles,
    groupsByCode,
    index,
    plan,
    layerLabelFor,
    targetCode,
    omittedDownstream = 0,
    omittedElectives = 0,
  } = params;

  const sortedCodes = [...codes].sort((a, b) => a.localeCompare(b));
  const edges: RoadmapEdge[] = [];
  const prereqsInGraph = new Map<string, string[]>();
  const unlocksInGraph = new Map<string, string[]>();

  for (const code of sortedCodes) {
    prereqsInGraph.set(code, []);
    unlocksInGraph.set(code, []);
  }

  for (const code of sortedCodes) {
    const info = index.prereqInfo.get(code);
    if (!info) continue;
    for (const edge of info.edges) {
      if (!codes.has(edge.from)) continue;
      edges.push(edge);
      prereqsInGraph.get(code)?.push(edge.from);
      unlocksInGraph.get(edge.from)?.push(code);
    }
  }

  const layerMap = assignLayers(sortedCodes, edges);
  const targetLayer = targetCode !== undefined ? (layerMap.get(targetCode) ?? null) : null;

  const nodes: RoadmapNode[] = sortedCodes.map((code) => {
    const course = index.byCode.get(code);
    const info = index.prereqInfo.get(code);
    const groups = groupsByCode?.get(code);
    const entry = plan ? courseEntry(plan, code) : undefined;
    const planStatus: RoadmapPlanStatus = entry
      ? entry.status === "taken"
        ? "taken"
        : "planned"
      : "notInPlan";
    const checkState =
      plan && course && entry?.status === "planned" ? summarize(checkCourse(course, plan)) : null;

    return {
      code,
      title: course?.title ?? null,
      credits: course?.credits ?? null,
      offered: course?.offered ?? [],
      inCatalogue: course !== undefined,
      layer: layerMap.get(code) ?? 0,
      role: roles.get(code) ?? "prerequisite",
      groupIds: groups?.ids ?? [],
      groupLabels: groups?.labels ?? [],
      hasManualPrereq: info?.hasManualPrereq ?? false,
      manualNotes: info?.manualNotes ?? [],
      prereqCodes: (prereqsInGraph.get(code) ?? []).sort((a, b) => a.localeCompare(b)),
      unlockCodes: (unlocksInGraph.get(code) ?? []).sort((a, b) => a.localeCompare(b)),
      planStatus,
      checkState,
      term: entry?.term ?? null,
    };
  });

  const byLayer = new Map<number, RoadmapNode[]>();
  for (const node of nodes) {
    const bucket = byLayer.get(node.layer) ?? [];
    bucket.push(node);
    byLayer.set(node.layer, bucket);
  }

  const layerIndices = [...byLayer.keys()].sort((a, b) => a - b);
  const layers: RoadmapLayer[] = layerIndices.map((layerIndex) => ({
    index: layerIndex,
    label: layerLabelFor(layerIndex, targetLayer),
    nodes: (byLayer.get(layerIndex) ?? []).sort(
      (a, b) => roleRank[a.role] - roleRank[b.role] || a.code.localeCompare(b.code),
    ),
  }));

  return {
    kind,
    focus,
    title,
    nodes,
    edges,
    layers,
    omittedDownstream,
    omittedElectives,
  };
}

/**
 * Builds a prerequisite and unlock roadmap centered on a single course.
 * Includes all transitive prerequisites upstream and unlocked courses downstream up to depth/node caps.
 */
export function buildCourseRoadmap(
  targetCode: string,
  courses: readonly RoadmapCourse[],
  options: CourseRoadmapOptions = {},
): Roadmap {
  const { plan = null, maxDownstreamDepth = 2, maxDownstreamNodes = 18 } = options;
  const index = indexCatalogue(courses);
  const target = index.byCode.get(targetCode);

  const ancestors = collectAncestors([targetCode], index);
  const codes = new Set<string>(ancestors);
  const roles = new Map<string, RoadmapNodeRole>();

  for (const code of ancestors) {
    roles.set(code, code === targetCode ? "target" : "prerequisite");
  }

  // BFS downstream from target up to maxDownstreamDepth and maxDownstreamNodes.
  let omittedDownstream = 0;
  if (maxDownstreamDepth > 0 && maxDownstreamNodes > 0) {
    const seenDownstream = new Set<string>([targetCode]);
    const allReachable = new Set<string>();
    const queue: { code: string; depth: number }[] = [{ code: targetCode, depth: 0 }];
    let addedDownstream = 0;

    while (queue.length > 0) {
      const { code, depth } = queue.shift() as { code: string; depth: number };
      if (depth >= maxDownstreamDepth) continue;
      for (const next of index.unlocksByCode.get(code) ?? []) {
        if (seenDownstream.has(next)) continue;
        seenDownstream.add(next);
        if (codes.has(next)) continue;
        allReachable.add(next);
        if (addedDownstream < maxDownstreamNodes) {
          codes.add(next);
          roles.set(next, "unlocks");
          addedDownstream++;
          queue.push({ code: next, depth: depth + 1 });
        }
      }
    }

    omittedDownstream = Math.max(0, allReachable.size - addedDownstream);
  }

  return assembleRoadmap({
    kind: "course",
    focus: targetCode,
    title: target ? `${target.code} ${target.title}` : targetCode,
    codes,
    roles,
    index,
    plan,
    targetCode,
    omittedDownstream,
    layerLabelFor: (layerIndex, targetLayer) => {
      if (targetLayer === null) return `Stage ${layerIndex + 1}`;
      if (layerIndex === targetLayer) return "This course";
      if (layerIndex < targetLayer) {
        if (layerIndex === targetLayer - 1) return "Direct prerequisites";
        return layerIndex === 0 ? "Foundations" : "Earlier prerequisites";
      }
      return layerIndex === targetLayer + 1 ? "Unlocks next" : "Unlocks later";
    },
  });
}

/**
 * Builds a prerequisite roadmap for an entire academic program: required (`all`) courses,
 * matching (`units`) elective candidates, and every transitive prerequisite they depend on.
 */
export function buildProgramRoadmap(
  program: Program,
  courses: readonly RoadmapCourse[],
  options: ProgramRoadmapOptions = {},
): Roadmap {
  const { plan = null, maxElectivesPerGroup = 16 } = options;
  const index = indexCatalogue(courses);
  const plannedCodes = new Set(plan?.terms.flatMap((t) => t.courses) ?? []);

  const seedCodes = new Set<string>();
  const roles = new Map<string, RoadmapNodeRole>();
  const groupsByCode = new Map<string, { ids: string[]; labels: string[] }>();
  let omittedElectives = 0;

  const tagGroup = (code: string, id: string, label: string) => {
    const entry = groupsByCode.get(code) ?? { ids: [], labels: [] };
    if (!entry.ids.includes(id)) {
      entry.ids.push(id);
      entry.labels.push(label);
    }
    groupsByCode.set(code, entry);
  };

  for (const group of program.groups) {
    if (group.kind === "all") {
      for (const code of group.courses) {
        seedCodes.add(code);
        roles.set(code, "required");
        tagGroup(code, group.id, group.label);
      }
    }
  }

  for (const group of program.groups) {
    if (group.kind !== "units") continue;
    const explicit = group.from.courses ?? [];
    const catalogueMatches = courses
      .filter((c) => matchesSelector(c.code, group.from))
      .map((c) => c.code);
    const allCandidates = [...new Set([...explicit, ...catalogueMatches])].sort((a, b) => {
      const aPlanned = plannedCodes.has(a) ? 0 : 1;
      const bPlanned = plannedCodes.has(b) ? 0 : 1;
      if (aPlanned !== bPlanned) return aPlanned - bPlanned;
      const aLevel = courseLevel(a) ?? Number.MAX_SAFE_INTEGER;
      const bLevel = courseLevel(b) ?? Number.MAX_SAFE_INTEGER;
      if (aLevel !== bLevel) return aLevel - bLevel;
      return a.localeCompare(b);
    });

    const chosen = allCandidates.slice(0, maxElectivesPerGroup);
    omittedElectives += Math.max(0, allCandidates.length - chosen.length);

    for (const code of chosen) {
      seedCodes.add(code);
      if (roles.get(code) !== "required") roles.set(code, "elective");
      tagGroup(code, group.id, group.label);
    }
  }

  const allCodes = collectAncestors(seedCodes, index);
  for (const code of allCodes) {
    if (!roles.has(code)) roles.set(code, "prerequisite");
  }

  return assembleRoadmap({
    kind: "program",
    focus: program.id,
    title: program.title,
    codes: allCodes,
    roles,
    groupsByCode,
    index,
    plan,
    omittedElectives,
    layerLabelFor: (layerIndex) => `Stage ${layerIndex + 1}`,
  });
}

/**
 * Builds a prerequisite roadmap for all courses in a subject (e.g. "CMPUT", "SYN")
 * along with any cross-subject prerequisites they depend on.
 */
export function buildSubjectRoadmap(
  subject: string,
  courses: readonly RoadmapCourse[],
  options: SubjectRoadmapOptions = {},
): Roadmap {
  const { plan = null, maxCourses = 40 } = options;
  const index = indexCatalogue(courses);
  const plannedCodes = new Set(plan?.terms.flatMap((t) => t.courses) ?? []);

  const subjectCourses = courses
    .filter((c) => courseSubject(c.code) === subject)
    .sort((a, b) => {
      const aPlanned = plannedCodes.has(a.code) ? 0 : 1;
      const bPlanned = plannedCodes.has(b.code) ? 0 : 1;
      if (aPlanned !== bPlanned) return aPlanned - bPlanned;
      const aLevel = courseLevel(a.code) ?? Number.MAX_SAFE_INTEGER;
      const bLevel = courseLevel(b.code) ?? Number.MAX_SAFE_INTEGER;
      if (aLevel !== bLevel) return aLevel - bLevel;
      return a.code.localeCompare(b.code);
    });

  const chosen = subjectCourses.slice(0, maxCourses);
  const omittedElectives = Math.max(0, subjectCourses.length - chosen.length);

  const seeds = chosen.map((c) => c.code);
  const roles = new Map<string, RoadmapNodeRole>();
  for (const code of seeds) roles.set(code, "required");

  const allCodes = collectAncestors(seeds, index);
  for (const code of allCodes) {
    if (!roles.has(code)) roles.set(code, "prerequisite");
  }

  return assembleRoadmap({
    kind: "subject",
    focus: subject,
    title: `${subject} courses`,
    codes: allCodes,
    roles,
    index,
    plan,
    omittedElectives,
    layerLabelFor: (layerIndex) => `Stage ${layerIndex + 1}`,
  });
}

export interface RoadmapPathHighlight {
  ancestors: Set<string>;
  descendants: Set<string>;
  related: Set<string>;
  edgeKeys: Set<string>;
}

export function roadmapEdgeKey(edge: Pick<RoadmapEdge, "from" | "to">): string {
  return `${edge.from}->${edge.to}`;
}

/**
 * Computes the full upstream prerequisite chain and downstream unlocked chain for a selected
 * course in a roadmap, along with the connecting edges.
 */
export function traceRoadmapCourse(roadmap: Roadmap, code: string): RoadmapPathHighlight {
  const incoming = new Map<string, RoadmapEdge[]>();
  const outgoing = new Map<string, RoadmapEdge[]>();

  for (const edge of roadmap.edges) {
    const inc = incoming.get(edge.to) ?? [];
    inc.push(edge);
    incoming.set(edge.to, inc);

    const out = outgoing.get(edge.from) ?? [];
    out.push(edge);
    outgoing.set(edge.from, out);
  }

  const ancestors = new Set<string>();
  const descendants = new Set<string>();
  const edgeKeys = new Set<string>();

  const upQueue = [code];
  const seenUp = new Set([code]);
  while (upQueue.length > 0) {
    const curr = upQueue.shift() as string;
    for (const edge of incoming.get(curr) ?? []) {
      edgeKeys.add(roadmapEdgeKey(edge));
      if (!seenUp.has(edge.from)) {
        seenUp.add(edge.from);
        ancestors.add(edge.from);
        upQueue.push(edge.from);
      }
    }
  }

  const downQueue = [code];
  const seenDown = new Set([code]);
  while (downQueue.length > 0) {
    const curr = downQueue.shift() as string;
    for (const edge of outgoing.get(curr) ?? []) {
      edgeKeys.add(roadmapEdgeKey(edge));
      if (!seenDown.has(edge.to)) {
        seenDown.add(edge.to);
        descendants.add(edge.to);
        downQueue.push(edge.to);
      }
    }
  }

  const related = new Set<string>([code, ...ancestors, ...descendants]);
  return { ancestors, descendants, related, edgeKeys };
}

export interface RoadmapDisplayCourseItem {
  kind: "course";
  id: string;
  layer: number;
  node: RoadmapNode;
  memberCodes: [string];
}

export interface RoadmapDisplayChoiceItem {
  kind: "choice";
  id: string;
  layer: number;
  /** Short heading, e.g. "Pick 1 of 6 · MATH". */
  label: string;
  role: RoadmapNodeRole;
  members: RoadmapNode[];
  memberCodes: string[];
  /** Best plan status across options ("taken" > "planned" > "notInPlan"). */
  planStatus: RoadmapPlanStatus;
  /** First taken or planned member code covering this choice, if any. */
  coveredBy: string | null;
}

export type RoadmapDisplayItem = RoadmapDisplayCourseItem | RoadmapDisplayChoiceItem;

export interface RoadmapDisplayEdge {
  id: string;
  from: string;
  to: string;
  relation: RoadmapEdgeRelation;
  /** Underlying course-to-course edge keys represented by this display edge. */
  sourceEdgeKeys: string[];
}

export interface RoadmapDisplayLayer {
  index: number;
  label: string;
  items: RoadmapDisplayItem[];
}

export interface RoadmapDisplay {
  layers: RoadmapDisplayLayer[];
  edges: RoadmapDisplayEdge[];
  /** True when at least one `oneOf` choice group was collapsed into a single card. */
  hasCollapsedChoices: boolean;
}

function summarizeChoiceLabel(members: readonly RoadmapNode[]): string {
  const subjects = [
    ...new Set(members.map((m) => courseSubject(m.code)).filter((s): s is string => s !== null)),
  ].sort((a, b) => a.localeCompare(b));
  const suffix =
    subjects.length === 1
      ? ` · ${subjects[0]}`
      : subjects.length === 2
        ? ` · ${subjects[0]} / ${subjects[1]}`
        : "";
  return `Pick 1 of ${members.length}${suffix}`;
}

/**
 * Collapses interchangeable `oneOf` prerequisite alternatives (of size >= 2) into compact
 * "Pick 1 of N" choice cards while keeping every required (`all`) prerequisite as its own
 * distinct card. Re-layers the resulting display graph so arrows stay strictly left-to-right.
 */
export function groupRoadmapForDisplay(roadmap: Roadmap): RoadmapDisplay {
  const nodesByCode = new Map(roadmap.nodes.map((n) => [n.code, n]));

  // Collect candidate `oneOf` groups of size >= 2 whose members aren't target or required program courses.
  const groupsByKey = new Map<string, string[]>();
  const rawChoiceGroups = new Map<string, Set<string>>();

  for (const edge of roadmap.edges) {
    if (edge.relation !== "oneOf" || !edge.choiceGroup) continue;
    const node = nodesByCode.get(edge.from);
    if (!node || node.role === "target" || node.role === "required") continue;
    const set = rawChoiceGroups.get(edge.choiceGroup) ?? new Set<string>();
    set.add(edge.from);
    rawChoiceGroups.set(edge.choiceGroup, set);
  }

  for (const set of rawChoiceGroups.values()) {
    if (set.size < 2) continue;
    const members = [...set].sort((a, b) => a.localeCompare(b));
    const key = members.join("|");
    if (!groupsByKey.has(key)) groupsByKey.set(key, members);
  }

  // Sort largest choice groups first so overlapping groups (e.g. 6 Calc I options inside 7 Calc I options)
  // assign each course cleanly to at most one choice card.
  const sortedGroups = [...groupsByKey.values()].sort(
    (a, b) => b.length - a.length || (a[0] ?? "").localeCompare(b[0] ?? ""),
  );

  const codeToItemId = new Map<string, string>();
  const choiceItems = new Map<string, { id: string; members: RoadmapNode[] }>();
  let choiceIndex = 0;

  for (const groupCodes of sortedGroups) {
    const available = groupCodes.filter((code) => !codeToItemId.has(code));
    if (available.length < 2) continue;
    const id = `choice:${++choiceIndex}`;
    const members = available
      .map((code) => nodesByCode.get(code))
      .filter((n): n is RoadmapNode => n !== undefined);
    choiceItems.set(id, { id, members });
    for (const code of available) codeToItemId.set(code, id);
  }

  for (const node of roadmap.nodes) {
    if (!codeToItemId.has(node.code)) {
      codeToItemId.set(node.code, `course:${node.code}`);
    }
  }

  // Collapse course edges into display edges between display items.
  const edgeMap = new Map<string, RoadmapDisplayEdge>();
  for (const edge of roadmap.edges) {
    const fromId = codeToItemId.get(edge.from);
    const toId = codeToItemId.get(edge.to);
    if (!fromId || !toId || fromId === toId) continue;
    const key = `${fromId}->${toId}`;
    const sourceKey = roadmapEdgeKey(edge);
    const existing = edgeMap.get(key);
    // When a whole `oneOf` choice group feeds into `to`, picking 1 from that group is a required step.
    const fromIsChoice = fromId.startsWith("choice:");
    const relation: RoadmapEdgeRelation =
      edge.relation === "corequisite"
        ? "corequisite"
        : fromIsChoice || edge.relation === "required"
          ? "required"
          : "oneOf";
    if (existing) {
      if (!existing.sourceEdgeKeys.includes(sourceKey)) existing.sourceEdgeKeys.push(sourceKey);
      if (existing.relation === "oneOf" && relation === "required") existing.relation = "required";
    } else {
      edgeMap.set(key, {
        id: key,
        from: fromId,
        to: toId,
        relation,
        sourceEdgeKeys: [sourceKey],
      });
    }
  }

  const displayEdges = [...edgeMap.values()];
  const allItemIds = [
    ...[...choiceItems.keys()],
    ...roadmap.nodes
      .filter((n) => codeToItemId.get(n.code) === `course:${n.code}`)
      .map((n) => `course:${n.code}`),
  ];

  const layerMap = assignLayers(
    allItemIds,
    displayEdges.map((e) => ({
      from: e.from,
      to: e.to,
      relation: e.relation,
      concurrent: e.relation === "corequisite",
      choiceGroup: null,
    })),
  );

  const targetItemId = roadmap.kind === "course" ? `course:${roadmap.focus}` : null;
  const targetLayer = targetItemId ? (layerMap.get(targetItemId) ?? null) : null;

  // In a course roadmap, pull items whose only dependent is the target right next to it
  // in the "Direct prerequisites" column so all immediate requirements line up together.
  if (targetItemId && targetLayer !== null && targetLayer >= 2) {
    const outgoingTargets = new Map<string, Set<string>>();
    for (const edge of displayEdges) {
      const set = outgoingTargets.get(edge.from) ?? new Set<string>();
      set.add(edge.to);
      outgoingTargets.set(edge.from, set);
    }
    for (const [itemId, targets] of outgoingTargets) {
      if (targets.size === 1 && targets.has(targetItemId)) {
        const current = layerMap.get(itemId) ?? 0;
        if (current < targetLayer - 1) layerMap.set(itemId, targetLayer - 1);
      }
    }
  }

  const items: RoadmapDisplayItem[] = [];
  for (const { id, members } of choiceItems.values()) {
    const taken = members.find((m) => m.planStatus === "taken");
    const planned = members.find((m) => m.planStatus === "planned");
    const planStatus: RoadmapPlanStatus = taken ? "taken" : planned ? "planned" : "notInPlan";
    const role = members.some((m) => m.role === "elective")
      ? "elective"
      : members.some((m) => m.role === "unlocks")
        ? "unlocks"
        : "prerequisite";
    items.push({
      kind: "choice",
      id,
      layer: layerMap.get(id) ?? 0,
      label: summarizeChoiceLabel(members),
      role,
      members,
      memberCodes: members.map((m) => m.code),
      planStatus,
      coveredBy: taken?.code ?? planned?.code ?? null,
    });
  }

  for (const node of roadmap.nodes) {
    const id = `course:${node.code}`;
    if (codeToItemId.get(node.code) !== id) continue;
    items.push({
      kind: "course",
      id,
      layer: layerMap.get(id) ?? 0,
      node,
      memberCodes: [node.code],
    });
  }

  const byLayer = new Map<number, RoadmapDisplayItem[]>();
  for (const item of items) {
    const list = byLayer.get(item.layer) ?? [];
    list.push(item);
    byLayer.set(item.layer, list);
  }

  const itemRole = (item: RoadmapDisplayItem) =>
    item.kind === "course" ? item.node.role : item.role;
  const itemSortKey = (item: RoadmapDisplayItem) =>
    item.kind === "course" ? item.node.code : (item.memberCodes[0] ?? item.id);

  const layerIndices = [...byLayer.keys()].sort((a, b) => a - b);
  const layers: RoadmapDisplayLayer[] = layerIndices.map((layerIndex) => {
    let label = `Stage ${layerIndex + 1}`;
    if (roadmap.kind === "course" && targetLayer !== null) {
      if (layerIndex === targetLayer) label = "This course";
      else if (layerIndex < targetLayer) {
        label =
          layerIndex === targetLayer - 1
            ? "Direct prerequisites"
            : layerIndex === 0
              ? "Foundations"
              : "Earlier prerequisites";
      } else {
        label = layerIndex === targetLayer + 1 ? "Unlocks next" : "Unlocks later";
      }
    }
    return {
      index: layerIndex,
      label,
      items: (byLayer.get(layerIndex) ?? []).sort(
        (a, b) =>
          roleRank[itemRole(a)] - roleRank[itemRole(b)] ||
          itemSortKey(a).localeCompare(itemSortKey(b)),
      ),
    };
  });

  return {
    layers,
    edges: displayEdges,
    hasCollapsedChoices: choiceItems.size > 0,
  };
}
