import {
  type CourseReview,
  formatRating,
  type RatingDimension,
  ratingDimensions,
  summarizeCourseReviews,
  type Term,
  termLabel,
} from "@coursewise/core";
import { useId, useMemo, useState } from "react";
import {
  DISABLED_REVIEW_SUBMISSION_CONFIG,
  type ReviewSubmissionConfig,
} from "../lib/review-submission-config.ts";
import styles from "./CourseReviews.module.css";
import { ReviewSubmissionForm } from "./ReviewSubmissionForm.tsx";

interface Props {
  courseCode: string;
  reviews: CourseReview[];
  headingId?: string;
  isSynthetic?: boolean;
  submissionConfig?: ReviewSubmissionConfig;
  suggestedInstructors?: string[];
  initialFormOpen?: boolean;
}

const dimensionLabels: Record<RatingDimension, string> = {
  overall: "Overall",
  clarity: "Clarity",
  workload: "Workload",
  assessment: "Assessment",
};

export function CourseReviews({
  courseCode,
  reviews,
  headingId = "reviews-heading",
  isSynthetic = false,
  submissionConfig = DISABLED_REVIEW_SUBMISSION_CONFIG,
  suggestedInstructors = [],
  initialFormOpen = false,
}: Props) {
  const [selectedInstructor, setSelectedInstructor] = useState("");
  const [selectedTermKey, setSelectedTermKey] = useState("");
  const [showSubmissionForm, setShowSubmissionForm] = useState(initialFormOpen);
  const instructorSelectId = useId();
  const termSelectId = useId();
  const formPanelId = useId();

  const allSummary = useMemo(
    () => summarizeCourseReviews(reviews, courseCode),
    [reviews, courseCode],
  );

  const instructorSuggestions = useMemo(
    () =>
      [
        ...new Set([
          ...suggestedInstructors,
          ...allSummary.instructors.map((item) => item.instructor),
        ]),
      ].toSorted((a, b) => a.localeCompare(b)),
    [suggestedInstructors, allSummary.instructors],
  );

  const selectedTerm: Term | undefined = useMemo(
    () => allSummary.terms.find((t) => t.label === selectedTermKey)?.term,
    [allSummary.terms, selectedTermKey],
  );

  const summary = useMemo(
    () =>
      summarizeCourseReviews(reviews, courseCode, {
        ...(selectedInstructor ? { instructor: selectedInstructor } : {}),
        ...(selectedTerm ? { term: selectedTerm } : {}),
      }),
    [reviews, courseCode, selectedInstructor, selectedTerm],
  );

  const reviewCountLabel =
    summary.totalCount === 1
      ? "1 verified student review"
      : `${summary.totalCount} verified student reviews`;

  return (
    <section className={styles.tile} aria-labelledby={headingId}>
      <div className={styles.head}>
        <div className={styles.headTitle}>
          <h2 id={headingId}>Student reviews</h2>
          {submissionConfig.enabled && (
            <button
              type="button"
              className={styles.writeButton}
              aria-expanded={showSubmissionForm}
              aria-controls={formPanelId}
              onClick={() => setShowSubmissionForm((open) => !open)}
            >
              {showSubmissionForm ? "Hide review form" : "Write a review"}
            </button>
          )}
        </div>
        {summary.unfilteredCount > 0 && (
          <div className={styles.controls}>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor={instructorSelectId}>
                Instructor
              </label>
              <select
                id={instructorSelectId}
                className={styles.select}
                value={selectedInstructor}
                onChange={(e) => setSelectedInstructor(e.target.value)}
              >
                <option value="">All instructors ({summary.unfilteredCount})</option>
                {summary.instructors.map((item) => (
                  <option key={item.instructor} value={item.instructor}>
                    {item.instructor} ({item.count})
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor={termSelectId}>
                Term
              </label>
              <select
                id={termSelectId}
                className={styles.select}
                value={selectedTermKey}
                onChange={(e) => setSelectedTermKey(e.target.value)}
              >
                <option value="">All terms ({summary.unfilteredCount})</option>
                {summary.terms.map((item) => (
                  <option key={item.label} value={item.label}>
                    {item.label} ({item.count})
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
      </div>

      {submissionConfig.enabled && showSubmissionForm && (
        <div id={formPanelId}>
          <ReviewSubmissionForm
            courseCode={courseCode}
            apiBaseUrl={submissionConfig.apiBaseUrl}
            allowedDomain={submissionConfig.allowedDomain}
            suggestedInstructors={instructorSuggestions}
            onCancel={() => setShowSubmissionForm(false)}
          />
        </div>
      )}

      {summary.unfilteredCount === 0 ? (
        <p className={styles.quiet}>No student reviews yet for this course.</p>
      ) : summary.averages === null ? (
        <div className={styles.resetRow}>
          <p>
            No student reviews match{" "}
            {[selectedInstructor, selectedTerm ? termLabel(selectedTerm) : ""]
              .filter(Boolean)
              .join(" in ")}
            .
          </p>
          <button
            type="button"
            className={styles.resetButton}
            onClick={() => {
              setSelectedInstructor("");
              setSelectedTermKey("");
            }}
          >
            Show all reviews
          </button>
        </div>
      ) : (
        <>
          <div className={styles.overview}>
            <div className={styles.headline}>
              <span className={styles.bigScore}>
                {formatRating(summary.averages.overall)}
                <span className={styles.outOf}>/ 5</span>
              </span>
              <p className={styles.count}>{reviewCountLabel}</p>
            </div>

            <dl className={styles.dimensions}>
              {ratingDimensions.map((dim) => {
                const avg = summary.averages?.[dim] ?? 0;
                const widthPercent = `${Math.round((avg / 5) * 100)}%`;
                return (
                  <div className={styles.dimRow} key={dim}>
                    <dt>{dimensionLabels[dim]}</dt>
                    <dd>
                      <div className={styles.barTrack} aria-hidden="true">
                        <div className={styles.barFill} style={{ width: widthPercent }} />
                      </div>
                      <span>{formatRating(avg)} / 5</span>
                    </dd>
                  </div>
                );
              })}
            </dl>
          </div>

          <div className={styles.commentsSection}>
            <h3 className={styles.commentsHeading}>Moderated comments</h3>
            {summary.comments.length === 0 ? (
              <p className={styles.commentsEmpty}>
                Ratings only for this selection — no written comments yet.
              </p>
            ) : (
              <ul className={styles.commentList}>
                {summary.comments.map((entry) => (
                  <li key={entry.id} className={styles.commentCard}>
                    <div className={styles.commentMeta}>
                      <span className={styles.instructor}>{entry.instructor}</span>
                      <span className={styles.term}>{entry.termLabel}</span>
                    </div>
                    <p className={styles.commentRatings}>
                      Overall {entry.ratings.overall}/5 · Clarity {entry.ratings.clarity}/5 ·
                      Workload {entry.ratings.workload}/5 · Assessment {entry.ratings.assessment}/5
                    </p>
                    <p className={styles.commentText}>{entry.comment}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}

      <div className={styles.policyBox}>
        <span className={styles.policyLabel}>About student reviews</span>
        <p className={styles.policyText}>
          Submitted by verified students with reviewer names hidden. Written comments are moderated
          before publishing.{" "}
          {submissionConfig.enabled
            ? "Coursewise is independent and not affiliated with the University of Alberta."
            : "Live submissions stay closed until the moderation policy and legal and privacy review are complete."}
          {isSynthetic ? " Showing synthetic example reviews for this demo." : ""}
        </p>
      </div>
    </section>
  );
}
