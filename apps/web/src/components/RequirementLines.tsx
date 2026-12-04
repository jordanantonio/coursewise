import type { RequirementLine } from "@coursewise/core";
import checkYourselfIcon from "../icons/status-check-yourself.svg?url";
import metIcon from "../icons/status-met.svg?url";
import styles from "./RequirementLines.module.css";

// Rendered without a client directive, so it is static HTML. Plan results (#19) come later.
export function RequirementLines({ lines }: { lines: RequirementLine[] }) {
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
          {line.manual && <Icon svg={checkYourselfIcon} />}
          <span className={styles.text}>
            <span className={styles.label}>{line.label}</span>
            {line.manual && (
              <span className={styles.detail}>
                <strong className={styles.manual}>Check yourself.</strong> {line.manual}
              </span>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

// Decorative: the status word always sits next to the icon.
function Icon({ svg }: { svg: string }) {
  return <img className={styles.icon} src={svg} alt="" width={20} height={20} />;
}
