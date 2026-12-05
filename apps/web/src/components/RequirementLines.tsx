import {
  type Course,
  type ResultState,
  requirementLines,
  requirementParts,
  type summarize,
} from "@coursewise/core";
import checkYourselfIcon from "../icons/status-check-yourself.svg?url";
import metIcon from "../icons/status-met.svg?url";
import notMetIcon from "../icons/status-not-met.svg?url";
import { courseSlug } from "../lib/course-format.ts";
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

export function RequirementLines({
  lines,
  rule,
  availableCodes,
  currentCode,
}: {
  lines: Line[];
  rule: Course["rule"];
  availableCodes: ReadonlySet<string>;
  currentCode?: string;
}) {
  const parts = requirementParts(rule);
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
      {lines.map((line, index) => {
        const lineParts = parts[index];
        return (
          <li key={line.label} className={styles.line}>
            {line.state && <Icon svg={icons[line.state]} />}
            <span className={styles.text}>
              <span className={styles.label}>
                {lineParts ? (
                  <RequirementLabel
                    parts={lineParts}
                    availableCodes={availableCodes}
                    currentCode={currentCode}
                  />
                ) : (
                  line.label
                )}
              </span>
              {line.state && (
                <span className={styles.detail}>
                  <strong className={styles[line.state]}>{words[line.state]}.</strong> {line.detail}
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function RequirementLabel({
  parts,
  availableCodes,
  currentCode,
}: {
  parts: ReturnType<typeof requirementParts>[number];
  availableCodes: ReadonlySet<string>;
  currentCode?: string | undefined;
}) {
  const seen = new Map<string, number>();
  return parts.map((part) => {
    if (typeof part === "string") return part;
    if (part.code === currentCode) return part.code;
    const count = seen.get(part.code) ?? 0;
    seen.set(part.code, count + 1);
    const key = count === 0 ? part.code : `${part.code}-${count}`;
    if (availableCodes.has(part.code)) {
      return (
        <a key={key} className={styles.courseLink} href={`/courses/${courseSlug(part.code)}`}>
          {part.code}
        </a>
      );
    }
    return (
      <span key={key}>
        {part.code} <span className={styles.missingNote}>(not in this catalogue)</span>
      </span>
    );
  });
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
