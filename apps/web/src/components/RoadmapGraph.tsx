import {
  type Course,
  groupRoadmapForDisplay,
  type Plan,
  type Roadmap,
  type RoadmapDisplayEdge,
  type RoadmapDisplayItem,
  type RoadmapDisplayLayer,
  type RoadmapEdge,
  type RoadmapNode,
  roadmapEdgeKey,
  termLabel,
  traceRoadmapCourse,
} from "@coursewise/core";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { courseSlug } from "../lib/course-format.ts";
import { PlanToggle } from "./PlanToggle.tsx";
import { icons } from "./RequirementLines.tsx";
import styles from "./RoadmapGraph.module.css";

interface EdgeGeometry {
  edge: RoadmapDisplayEdge;
  d: string;
  isLongSpan: boolean;
}

interface RoadmapGraphProps {
  roadmap: Roadmap;
  /** Initial course code to highlight in the inspector (e.g. target course on a course page). */
  initialSelectedCode?: string | null;
  /** When embedded on a course page, omit redundant self-navigation and duplicate plan toggle for this code. */
  currentCourseCode?: string | null;
  /** Optional map of full course records to enable inline Add/Remove plan toggles in the inspector. */
  coursesByCode?: ReadonlyMap<string, Pick<Course, "code" | "offered" | "rule">>;
  plan?: Plan | null;
  onSavePlan?: (next: Plan) => void;
  /** Accessible label for the diagram region. */
  ariaLabel?: string;
}

const roleText: Record<RoadmapNode["role"], string> = {
  target: "Focus",
  required: "Required",
  elective: "Option",
  prerequisite: "Prereq",
  unlocks: "Unlocks",
};

const edgeRelationLabel: Record<RoadmapEdge["relation"], string> = {
  required: "Required",
  oneOf: "One of",
  corequisite: "Coreq",
};

function expandRoadmapToDisplay(roadmap: Roadmap): {
  layers: RoadmapDisplayLayer[];
  edges: RoadmapDisplayEdge[];
} {
  return {
    layers: roadmap.layers.map((layer) => ({
      index: layer.index,
      label: layer.label,
      items: layer.nodes.map((node) => ({
        kind: "course",
        id: `course:${node.code}`,
        layer: layer.index,
        node,
        memberCodes: [node.code],
      })),
    })),
    edges: roadmap.edges.map((edge) => {
      const key = roadmapEdgeKey(edge);
      return {
        id: `course:${edge.from}->course:${edge.to}`,
        from: `course:${edge.from}`,
        to: `course:${edge.to}`,
        relation: edge.relation,
        sourceEdgeKeys: [key],
      };
    }),
  };
}

export function RoadmapGraph({
  roadmap,
  initialSelectedCode = null,
  currentCourseCode = null,
  coursesByCode,
  plan = null,
  onSavePlan,
  ariaLabel = "Prerequisite roadmap",
}: RoadmapGraphProps) {
  const markerPrefix = useId().replace(/:/g, "");
  const stageRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Map<string, HTMLElement>>(new Map());
  const [selectedCode, setSelectedCode] = useState<string | null>(initialSelectedCode);
  const [hoveredCode, setHoveredCode] = useState<string | null>(null);
  const [compact, setCompact] = useState(true);
  const [geometries, setGeometries] = useState<EdgeGeometry[]>([]);

  const nodesByCode = useMemo(
    () => new Map(roadmap.nodes.map((node) => [node.code, node])),
    [roadmap.nodes],
  );

  const groupedDisplay = useMemo(() => groupRoadmapForDisplay(roadmap), [roadmap]);
  const expandedDisplay = useMemo(() => expandRoadmapToDisplay(roadmap), [roadmap]);
  const activeDisplay = compact ? groupedDisplay : expandedDisplay;

  const itemsById = useMemo(() => {
    const map = new Map<string, RoadmapDisplayItem>();
    for (const layer of activeDisplay.layers) {
      for (const item of layer.items) map.set(item.id, item);
    }
    return map;
  }, [activeDisplay.layers]);

  const effectiveSelected =
    selectedCode && nodesByCode.has(selectedCode)
      ? selectedCode
      : initialSelectedCode && nodesByCode.has(initialSelectedCode)
        ? initialSelectedCode
        : null;

  const activeCode = hoveredCode && nodesByCode.has(hoveredCode) ? hoveredCode : effectiveSelected;

  const trace = useMemo(
    () => (activeCode ? traceRoadmapCourse(roadmap, activeCode) : null),
    [roadmap, activeCode],
  );

  const measureEdges = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const stageRect = stage.getBoundingClientRect();
    const next: EdgeGeometry[] = [];

    for (const edge of activeDisplay.edges) {
      const fromEl = itemRefs.current.get(edge.from);
      const toEl = itemRefs.current.get(edge.to);
      if (!fromEl || !toEl) continue;

      const fromRect = fromEl.getBoundingClientRect();
      const toRect = toEl.getBoundingClientRect();
      const fromItem = itemsById.get(edge.from);
      const toItem = itemsById.get(edge.to);
      const layerSpan = (toItem?.layer ?? 0) - (fromItem?.layer ?? 0);
      const isLongSpan = layerSpan > 1;

      const fromCx = fromRect.left + fromRect.width / 2 - stageRect.left;
      const fromCy = fromRect.top + fromRect.height / 2 - stageRect.top;
      const toCx = toRect.left + toRect.width / 2 - stageRect.left;
      const toCy = toRect.top + toRect.height / 2 - stageRect.top;

      const sameRow = Math.abs(fromCy - toCy) < Math.max(fromRect.height, toRect.height) * 0.55;

      let d: string;
      if (sameRow) {
        // Side-to-side connector for corequisites or items sharing a horizontal band.
        const goingRight = fromCx <= toCx;
        const x1 = (goingRight ? fromRect.right : fromRect.left) - stageRect.left;
        const x2 = (goingRight ? toRect.left - 2 : toRect.right + 2) - stageRect.left;
        const midX = (x1 + x2) / 2;
        d = `M ${x1} ${fromCy} Q ${midX} ${Math.min(fromCy, toCy) - 16}, ${x2} ${toCy}`;
      } else if (toRect.top >= fromRect.bottom - 4) {
        // Standard top-to-bottom roadmap.sh spine / branch connector.
        const x1 = fromCx;
        const y1 = fromRect.bottom - stageRect.top;
        const x2 = toCx;
        const y2 = toRect.top - stageRect.top - 2;
        const verticalDist = Math.max(20, y2 - y1);
        const cpOffset = Math.max(24, verticalDist * 0.48);

        if (isLongSpan && Math.abs(x2 - x1) < 40) {
          // Gently bow long vertical spans outward so they don't cut straight through middle nodes.
          const bow = x1 < stageRect.width / 2 ? -48 : 48;
          d = `M ${x1} ${y1} C ${x1 + bow} ${y1 + cpOffset}, ${x2 + bow} ${y2 - cpOffset}, ${x2} ${y2}`;
        } else {
          d = `M ${x1} ${y1} C ${x1} ${y1 + cpOffset}, ${x2} ${y2 - cpOffset}, ${x2} ${y2}`;
        }
      } else {
        // Rare upward back-edge: curve along the outer side.
        const x1 = fromRect.right - stageRect.left;
        const x2 = toRect.right - stageRect.left + 2;
        const bow = Math.max(x1, x2) + 34;
        d = `M ${x1} ${fromCy} C ${bow} ${fromCy}, ${bow} ${toCy}, ${x2} ${toCy}`;
      }

      next.push({ edge, d, isLongSpan });
    }

    setGeometries(next);
  }, [activeDisplay.edges, itemsById]);

  useLayoutEffect(() => {
    measureEdges();
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => measureEdges());
    observer.observe(stage);
    return () => observer.disconnect();
  }, [measureEdges]);

  useEffect(() => {
    if (typeof document === "undefined" || !("fonts" in document)) return;
    let cancelled = false;
    document.fonts.ready.then(() => {
      if (!cancelled) measureEdges();
    });
    return () => {
      cancelled = true;
    };
  }, [measureEdges]);

  const setItemRef = (id: string) => (el: HTMLElement | null) => {
    if (el) itemRefs.current.set(id, el);
    else itemRefs.current.delete(id);
  };

  const inspectedNode = effectiveSelected ? (nodesByCode.get(effectiveSelected) ?? null) : null;
  const incomingEdges = useMemo(
    () => (inspectedNode ? roadmap.edges.filter((edge) => edge.to === inspectedNode.code) : []),
    [roadmap.edges, inspectedNode],
  );
  const outgoingEdges = useMemo(
    () => (inspectedNode ? roadmap.edges.filter((edge) => edge.from === inspectedNode.code) : []),
    [roadmap.edges, inspectedNode],
  );

  // Group incoming edges for the inspector into direct required/coreq edges and named `oneOf` groups.
  const groupedIncoming = useMemo(() => {
    const direct: RoadmapEdge[] = [];
    const choices = new Map<string, RoadmapEdge[]>();
    for (const edge of incomingEdges) {
      if (edge.relation === "oneOf" && edge.choiceGroup) {
        const list = choices.get(edge.choiceGroup) ?? [];
        list.push(edge);
        choices.set(edge.choiceGroup, list);
      } else {
        direct.push(edge);
      }
    }
    return { direct, choiceGroups: [...choices.values()] };
  }, [incomingEdges]);

  const hasOneOfEdges = activeDisplay.edges.some((e) => e.relation === "oneOf");
  const hasCoreqEdges = activeDisplay.edges.some((e) => e.relation === "corequisite");

  return (
    <div className={styles.wrap}>
      <div className={styles.toolbar}>
        <div className={styles.legend}>
          <span className={styles.legendItem}>
            <svg className={styles.legendLine} viewBox="0 0 24 10" aria-hidden="true">
              <line x1="0" y1="5" x2="18" y2="5" stroke="#16181D" strokeWidth="2" />
              <polygon points="18,2 24,5 18,8" fill="#16181D" />
            </svg>
            Required
          </span>
          {hasOneOfEdges && (
            <span className={styles.legendItem}>
              <svg className={styles.legendLine} viewBox="0 0 24 10" aria-hidden="true">
                <line
                  x1="0"
                  y1="5"
                  x2="18"
                  y2="5"
                  stroke="#5E6068"
                  strokeWidth="2"
                  strokeDasharray="4 3"
                />
                <polygon points="18,2 24,5 18,8" fill="#5E6068" />
              </svg>
              One-of option
            </span>
          )}
          {hasCoreqEdges && (
            <span className={styles.legendItem}>
              <svg className={styles.legendLine} viewBox="0 0 24 10" aria-hidden="true">
                <line
                  x1="0"
                  y1="5"
                  x2="18"
                  y2="5"
                  stroke="#5E6068"
                  strokeWidth="2"
                  strokeDasharray="2 3"
                />
                <polygon points="18,2 24,5 18,8" fill="#5E6068" />
              </svg>
              Corequisite
            </span>
          )}
          {plan && (
            <>
              <span className={styles.legendItem}>
                <span className={`${styles.legendDot} ${styles.dotTaken}`} aria-hidden="true" />
                Taken
              </span>
              <span className={styles.legendItem}>
                <span className={`${styles.legendDot} ${styles.dotPlanned}`} aria-hidden="true" />
                Planned
              </span>
            </>
          )}
        </div>

        {groupedDisplay.hasCollapsedChoices && (
          <div className={styles.viewToggle} role="tablist" aria-label="Roadmap layout">
            <button
              type="button"
              role="tab"
              aria-selected={compact}
              className={`${styles.viewBtn} ${compact ? styles.viewBtnActive : ""}`}
              onClick={() => setCompact(true)}
            >
              Grouped choices
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={!compact}
              className={`${styles.viewBtn} ${!compact ? styles.viewBtnActive : ""}`}
              onClick={() => setCompact(false)}
            >
              All courses ({roadmap.nodes.length})
            </button>
          </div>
        )}
      </div>

      <div className={styles.workspace}>
        <div className={styles.diagramCol}>
          <section className={styles.canvas} aria-label={ariaLabel}>
            <div className={styles.stage} ref={stageRef}>
              <svg className={styles.edges} aria-hidden="true">
                <defs>
                  <marker
                    id={`${markerPrefix}-default`}
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#9E9A8E" />
                  </marker>
                  <marker
                    id={`${markerPrefix}-up`}
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#16181D" />
                  </marker>
                  <marker
                    id={`${markerPrefix}-down`}
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#0F66B0" />
                  </marker>
                </defs>
                {geometries.map(({ edge, d, isLongSpan }) => {
                  const isHighlighted = trace
                    ? edge.sourceEdgeKeys.some((k) => trace.edgeKeys.has(k))
                    : false;
                  const isDim = trace !== null && !isHighlighted;
                  const fromItem = itemsById.get(edge.from);
                  const isDownstream =
                    isHighlighted &&
                    activeCode !== null &&
                    (fromItem?.memberCodes.includes(activeCode) ||
                      fromItem?.memberCodes.some((c) => trace?.descendants.has(c)));
                  const className = [
                    styles.edge,
                    edge.relation === "oneOf" ? styles.edgeOneOf : "",
                    edge.relation === "corequisite" ? styles.edgeCoreq : "",
                    isLongSpan && !isHighlighted ? styles.edgeLongSpan : "",
                    isDim ? styles.edgeDim : "",
                    isHighlighted
                      ? isDownstream
                        ? styles.edgeActiveDown
                        : styles.edgeActiveUp
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" ");
                  const markerEnd = isHighlighted
                    ? `url(#${markerPrefix}-${isDownstream ? "down" : "up"})`
                    : `url(#${markerPrefix}-default)`;
                  return <path key={edge.id} d={d} className={className} markerEnd={markerEnd} />;
                })}
              </svg>

              {activeDisplay.layers.map((layer) => (
                <div key={layer.index} className={styles.stageRow}>
                  <div className={styles.stageHeader}>
                    <span className={styles.stageRule} aria-hidden="true" />
                    <h3 className={styles.stageLabel}>{layer.label}</h3>
                    <span className={styles.stageRule} aria-hidden="true" />
                  </div>
                  <ul className={styles.stageNodes}>
                    {layer.items.map((item) => {
                      const isDim =
                        trace !== null && !item.memberCodes.some((code) => trace.related.has(code));

                      if (item.kind === "choice") {
                        const hasSelected =
                          effectiveSelected !== null &&
                          item.memberCodes.includes(effectiveSelected);
                        const cardClasses = [
                          styles.choiceGroup,
                          hasSelected ? styles.choiceGroupSelected : "",
                          item.planStatus === "taken" ? styles.choiceGroupTaken : "",
                          item.planStatus === "planned" ? styles.choiceGroupPlanned : "",
                          isDim ? styles.nodeDim : "",
                        ]
                          .filter(Boolean)
                          .join(" ");

                        return (
                          <li key={item.id} className={styles.stageItem}>
                            <div ref={setItemRef(item.id)} className={cardClasses}>
                              <div className={styles.choiceHead}>
                                <span className={styles.choiceTitle}>{item.label}</span>
                                {item.planStatus === "taken" && item.coveredBy && (
                                  <span className={`${styles.statusTag} ${styles.statusTaken}`}>
                                    <img src={icons.met} alt="" width={12} height={12} />
                                    {item.coveredBy}
                                  </span>
                                )}
                                {item.planStatus === "planned" && item.coveredBy && (
                                  <span className={`${styles.statusTag} ${styles.statusPlanned}`}>
                                    {item.coveredBy}
                                  </span>
                                )}
                              </div>
                              <div className={styles.choiceStack}>
                                {item.members.map((member) => {
                                  const rowSelected = effectiveSelected === member.code;
                                  const rowClasses = [
                                    styles.choiceOption,
                                    rowSelected ? styles.choiceOptionSelected : "",
                                    !rowSelected && member.planStatus === "taken"
                                      ? styles.choiceOptionTaken
                                      : "",
                                    !rowSelected && member.planStatus === "planned"
                                      ? styles.choiceOptionPlanned
                                      : "",
                                  ]
                                    .filter(Boolean)
                                    .join(" ");
                                  return (
                                    <button
                                      key={member.code}
                                      type="button"
                                      className={rowClasses}
                                      data-course-code={member.code}
                                      aria-pressed={rowSelected}
                                      onMouseEnter={() => setHoveredCode(member.code)}
                                      onMouseLeave={() =>
                                        setHoveredCode((prev) =>
                                          prev === member.code ? null : prev,
                                        )
                                      }
                                      onFocus={() => setHoveredCode(member.code)}
                                      onBlur={() =>
                                        setHoveredCode((prev) =>
                                          prev === member.code ? null : prev,
                                        )
                                      }
                                      onClick={() =>
                                        setSelectedCode((prev) =>
                                          prev === member.code ? initialSelectedCode : member.code,
                                        )
                                      }
                                      onKeyDown={(e) => {
                                        if (e.key === "Escape") {
                                          setSelectedCode(initialSelectedCode);
                                          setHoveredCode(null);
                                        }
                                      }}
                                    >
                                      <span className={styles.choiceOptionCode}>{member.code}</span>
                                      {member.title && (
                                        <span className={styles.choiceOptionTitle}>
                                          {member.title}
                                        </span>
                                      )}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          </li>
                        );
                      }

                      const { node } = item;
                      const isSelected = effectiveSelected === node.code;
                      const isTarget = node.role === "target";
                      const nodeClasses = [
                        styles.node,
                        isTarget ? styles.nodeTarget : "",
                        node.role === "required" ? styles.nodeRequired : "",
                        node.role === "elective" ? styles.nodeElective : "",
                        isSelected ? styles.nodeSelected : "",
                        node.planStatus === "taken" ? styles.nodeTaken : "",
                        node.planStatus === "planned" ? styles.nodePlanned : "",
                        !node.inCatalogue ? styles.nodeMissing : "",
                        isDim ? styles.nodeDim : "",
                      ]
                        .filter(Boolean)
                        .join(" ");

                      const showRoleBadge =
                        node.role === "required" ||
                        node.role === "target" ||
                        node.role === "elective";

                      return (
                        <li key={item.id} className={styles.stageItem}>
                          <button
                            ref={setItemRef(item.id)}
                            type="button"
                            className={nodeClasses}
                            data-course-code={node.code}
                            aria-pressed={isSelected}
                            onMouseEnter={() => setHoveredCode(node.code)}
                            onMouseLeave={() =>
                              setHoveredCode((prev) => (prev === node.code ? null : prev))
                            }
                            onFocus={() => setHoveredCode(node.code)}
                            onBlur={() =>
                              setHoveredCode((prev) => (prev === node.code ? null : prev))
                            }
                            onClick={() =>
                              setSelectedCode((prev) =>
                                prev === node.code ? initialSelectedCode : node.code,
                              )
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Escape") {
                                setSelectedCode(initialSelectedCode);
                                setHoveredCode(null);
                              }
                            }}
                          >
                            <span className={styles.nodeTop}>
                              <span className={styles.nodeCode}>{node.code}</span>
                              <span className={styles.nodeBadges}>
                                {node.planStatus === "taken" && (
                                  <span
                                    className={`${styles.statusTag} ${isTarget ? styles.statusOnDark : styles.statusTaken}`}
                                  >
                                    <img src={icons.met} alt="" width={12} height={12} />
                                    Taken
                                  </span>
                                )}
                                {node.planStatus === "planned" && (
                                  <span
                                    className={`${styles.statusTag} ${
                                      isTarget
                                        ? styles.statusOnDark
                                        : node.checkState === "notMet"
                                          ? styles.statusNotMet
                                          : node.checkState === "manual"
                                            ? styles.statusManual
                                            : styles.statusPlanned
                                    }`}
                                  >
                                    {node.checkState && node.checkState !== "none" && (
                                      <img
                                        src={icons[node.checkState]}
                                        alt=""
                                        width={12}
                                        height={12}
                                      />
                                    )}
                                    {node.term ? termLabel(node.term) : "Planned"}
                                  </span>
                                )}
                                {node.planStatus === "notInPlan" && showRoleBadge && (
                                  <span
                                    className={`${styles.roleTag} ${isTarget ? styles.roleTagTarget : ""}`}
                                  >
                                    {roleText[node.role]}
                                  </span>
                                )}
                              </span>
                            </span>
                            <span className={styles.nodeTitle}>
                              {node.title ?? "Not in loaded catalogue"}
                            </span>
                            {node.manualNotes.length > 0 && (
                              <span
                                className={`${styles.manualFlag} ${isTarget ? styles.manualFlagOnDark : ""}`}
                              >
                                + Manual check
                              </span>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          </section>

          {roadmap.omittedDownstream > 0 && (
            <p className={styles.omittedNote}>
              Showing the first two steps ahead ({roadmap.omittedDownstream} further downstream{" "}
              {roadmap.omittedDownstream === 1 ? "course" : "courses"} omitted). Open a downstream
              course to continue exploring.
            </p>
          )}
          {roadmap.omittedElectives > 0 && (
            <p className={styles.omittedNote}>
              Showing a curated set of elective options ({roadmap.omittedElectives} additional
              matching {roadmap.omittedElectives === 1 ? "course" : "courses"} omitted for
              readability).
            </p>
          )}
        </div>

        <aside className={styles.inspectorWrap} aria-label="Course details">
          {inspectedNode ? (
            <div className={styles.inspector} aria-live="polite">
              <div className={styles.inspectorHead}>
                <div className={styles.inspectorTitleBlock}>
                  <span className={styles.inspectorRole}>{roleText[inspectedNode.role]}</span>
                  <h3 className={styles.inspectorTitle}>
                    {inspectedNode.code}
                    {inspectedNode.title ? ` — ${inspectedNode.title}` : ""}
                  </h3>
                  <p className={styles.inspectorSub}>
                    {[
                      inspectedNode.credits !== null
                        ? `${inspectedNode.credits} ${inspectedNode.credits === 1 ? "credit" : "credits"}`
                        : "Not in loaded catalogue",
                      inspectedNode.offered.length > 0
                        ? `Offered ${inspectedNode.offered.join(", ")}`
                        : null,
                      inspectedNode.term
                        ? `${inspectedNode.planStatus === "taken" ? "Taken" : "Planned"} (${termLabel(inspectedNode.term)})`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {inspectedNode.groupLabels.length > 0 && (
                    <p className={styles.inspectorGroups}>
                      Groups: {inspectedNode.groupLabels.join(", ")}
                    </p>
                  )}
                </div>
              </div>

              <div className={styles.inspectorActions}>
                {plan &&
                  onSavePlan &&
                  inspectedNode.code !== currentCourseCode &&
                  coursesByCode?.has(inspectedNode.code) && (
                    <PlanToggle
                      course={
                        coursesByCode.get(inspectedNode.code) as Pick<
                          Course,
                          "code" | "offered" | "rule"
                        >
                      }
                      plan={plan}
                      save={onSavePlan}
                    />
                  )}
                {inspectedNode.inCatalogue && inspectedNode.code !== currentCourseCode && (
                  <a
                    className={styles.openLink}
                    href={`/courses/${courseSlug(inspectedNode.code)}`}
                  >
                    Open course page
                  </a>
                )}
                {effectiveSelected !== initialSelectedCode && (
                  <button
                    type="button"
                    className={styles.clearBtn}
                    onClick={() => setSelectedCode(initialSelectedCode)}
                  >
                    Reset
                  </button>
                )}
              </div>

              <div className={styles.inspectorSection}>
                <h4>
                  Prerequisites (
                  {groupedIncoming.direct.length + groupedIncoming.choiceGroups.length}{" "}
                  {groupedIncoming.direct.length + groupedIncoming.choiceGroups.length === 1
                    ? "requirement"
                    : "requirements"}
                  )
                </h4>
                {incomingEdges.length === 0 ? (
                  <p className={styles.quiet}>No prerequisite courses in this roadmap.</p>
                ) : (
                  <div className={styles.reqGroups}>
                    {groupedIncoming.direct.length > 0 && (
                      <div>
                        <p className={styles.reqGroupLabel}>All required</p>
                        <ul className={styles.chipList}>
                          {groupedIncoming.direct.map((edge) => (
                            <li key={roadmapEdgeKey(edge)}>
                              <button
                                type="button"
                                className={styles.chip}
                                onClick={() => setSelectedCode(edge.from)}
                              >
                                <span>{edge.from}</span>
                                <span className={styles.chipTag}>
                                  {edgeRelationLabel[edge.relation]}
                                  {edge.minGrade ? ` · min ${edge.minGrade}` : ""}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {groupedIncoming.choiceGroups.map((group, idx) => (
                      <div key={group[0]?.choiceGroup ?? idx}>
                        <p className={styles.reqGroupLabel}>Pick 1 of {group.length}</p>
                        <ul className={styles.chipList}>
                          {group.map((edge) => (
                            <li key={roadmapEdgeKey(edge)}>
                              <button
                                type="button"
                                className={styles.chip}
                                onClick={() => setSelectedCode(edge.from)}
                              >
                                <span>{edge.from}</span>
                                {edge.minGrade && (
                                  <span className={styles.chipTag}>min {edge.minGrade}</span>
                                )}
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className={styles.inspectorSection}>
                <h4>Unlocks ({outgoingEdges.length})</h4>
                {outgoingEdges.length === 0 ? (
                  <p className={styles.quiet}>
                    No courses in this roadmap list this as a prerequisite.
                  </p>
                ) : (
                  <ul className={styles.chipList}>
                    {outgoingEdges.map((edge) => (
                      <li key={roadmapEdgeKey(edge)}>
                        <button
                          type="button"
                          className={styles.chip}
                          onClick={() => setSelectedCode(edge.to)}
                        >
                          <span>{edge.to}</span>
                          <span className={styles.chipTag}>{edgeRelationLabel[edge.relation]}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {inspectedNode.manualNotes.length > 0 && (
                <div className={styles.inspectorSection}>
                  <h4>Check manually</h4>
                  <ul className={styles.manualList}>
                    {inspectedNode.manualNotes.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            <div className={styles.inspectorEmpty}>
              <h3 className={styles.inspectorEmptyTitle}>Course details</h3>
              <p className={styles.quiet}>
                Select any course in the roadmap to trace its prerequisite path, see what it
                unlocks, or add it to your plan.
              </p>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
