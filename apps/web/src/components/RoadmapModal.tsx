import { buildCourseRoadmap, type Course, type Plan } from "@coursewise/core";
import { useEffect, useMemo, useRef } from "react";
import { RoadmapGraph } from "./RoadmapGraph.tsx";
import styles from "./RoadmapModal.module.css";

interface RoadmapModalProps {
  course: Course;
  courses: readonly Course[];
  plan: Plan | null;
  onSavePlan: (next: Plan) => void;
  onClose: () => void;
}

/**
 * Full-width modal dialog opened from the Courses search panel's "View roadmap" button.
 * Visualizes all transitive prerequisites (prerequisites and their prerequisites) and
 * downstream unlocked courses without leaving the search page.
 */
export function RoadmapModal({ course, courses, plan, onSavePlan, onClose }: RoadmapModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal?.();
    return () => {
      if (dialog.open) dialog.close?.();
    };
  }, []);

  const roadmap = useMemo(
    () => buildCourseRoadmap(course.code, courses, { plan }),
    [course.code, courses, plan],
  );

  const coursesByCode = useMemo(() => new Map(courses.map((c) => [c.code, c])), [courses]);

  const upstreamCount = roadmap.nodes.filter((n) => n.role === "prerequisite").length;
  const downstreamCount = roadmap.nodes.filter((n) => n.role === "unlocks").length;

  const summary = [
    upstreamCount > 0
      ? `${upstreamCount} ${upstreamCount === 1 ? "prerequisite course" : "prerequisite courses"} leading here`
      : "No prerequisite courses in this catalogue",
    downstreamCount > 0
      ? `${downstreamCount} ${downstreamCount === 1 ? "course" : "courses"} unlocked ahead`
      : "no follow-up courses listed",
  ].join(" · ");

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby="roadmap-modal-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onClose();
        }
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className={styles.inner}>
        <header className={styles.header}>
          <div className={styles.titleBlock}>
            <h2 id="roadmap-modal-title" className={styles.title}>
              {course.code} — {course.title}
            </h2>
            <p className={styles.subtitle}>{summary}</p>
          </div>
          <div className={styles.actions}>
            <a
              className={styles.fullLink}
              href={`/roadmap?course=${encodeURIComponent(course.code)}`}
            >
              Open full roadmap page
            </a>
            <button type="button" className={styles.closeBtn} onClick={onClose}>
              Close
            </button>
          </div>
        </header>
        <div className={styles.body}>
          {roadmap.nodes.length <= 1 ? (
            <p className={styles.empty}>
              No prerequisite chain or follow-up courses are linked to {course.code} in this
              catalogue yet.
            </p>
          ) : (
            <RoadmapGraph
              roadmap={roadmap}
              initialSelectedCode={course.code}
              coursesByCode={coursesByCode}
              plan={plan}
              onSavePlan={onSavePlan}
              ariaLabel={`Prerequisite roadmap for ${course.code}`}
            />
          )}
        </div>
      </div>
    </dialog>
  );
}
