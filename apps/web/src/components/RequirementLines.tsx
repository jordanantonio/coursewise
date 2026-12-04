import { type Course, type ResultState, requirementLines, type summarize } from "@coursewise/core";
import checkYourselfIcon from "../icons/status-check-yourself.svg?url";
import metIcon from "../icons/status-met.svg?url";
import notMetIcon from "../icons/status-not-met.svg?url";
import styles from "./RequirementLines.module.css";

/** A requirement line; state is null when it hasn't been checked against a plan. */
export interface Line {
  label: string;
  state: ResultState | null;
  detail: string | null;
}

export const icons = { met: metIcon, notMet: notMetIcon, manual: checkYourselfIcon };
export const words = { met: "Met", notMet: "Not met", manual: "Check yourself" };

/** Lines before any plan is checked (no JavaScript, or before the plan is read). */
export const uncheckedLines = (course: Pick<Course, "prerequisiteWording" | "rule">): Line[] =>
  requirementLines(course).map(({ label, manual }) => ({
    label,
    state: manual ? "manual" : null,
    detail: manual,
  }));

export function RequirementLines({ lines }: { lines: Line[] }) {
  if (lines.length === 0) {
    return (
      <p className={styles.none}>
        <Icon svg={metIcon} />
        <strong>None needed</strong>
      </p>
    );
  }
  return (
    <ul className={styles.lines}>
      {lines.map((line) => (
        <li key={line.label} className={styles.line}>
          {line.state && <Icon svg={icons[line.state]} />}
          <span className={styles.text}>
            <span className={styles.label}>{line.label}</span>
            {line.state && (
              <span className={styles.detail}>
                <strong className={styles[line.state]}>{words[line.state]}.</strong> {line.detail}
              </span>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

const summaryWords = {
  met: "All met",
  notMet: "Not met",
  manual: "Check yourself",
  none: "None needed",
};

/** A course's overall result as icon and word, never colour alone. */
export function CourseStatus({ summary }: { summary: ReturnType<typeof summarize> }) {
  const state = summary === "none" ? "met" : summary;
  return (
    <span className={`${styles.status} ${styles[state]}`}>
      <Icon svg={icons[state]} size={15} />
      {summaryWords[summary]}
    </span>
  );
}

/** A course's overall result as a standalone icon (no word next to it), named for screen readers. */
export function StatusIcon({ summary }: { summary: ReturnType<typeof summarize> }) {
  const svg = icons[summary === "none" ? "met" : summary];
  return (
    <img className={styles.icon} src={svg} alt={summaryWords[summary]} width={16} height={16} />
  );
}

// Decorative: the status word always sits next to the icon.
function Icon({ svg, size = 20 }: { svg: string; size?: number }) {
  return <img className={styles.icon} src={svg} alt="" width={size} height={size} />;
}
