import {
  type RatingDimension,
  REVIEW_COMMENT_MAX_LENGTH,
  type ReviewRatings,
  type ReviewTermSeason,
  ratingDimensions,
  reviewTermSeasons,
  validateReviewSubmission,
} from "@coursewise/core";
import { type SyntheticEvent, useId, useState } from "react";
import styles from "./ReviewSubmissionForm.module.css";

export interface ReviewSubmissionFormProps {
  courseCode: string;
  apiBaseUrl: string;
  allowedDomain: string;
  suggestedInstructors?: string[];
  defaultYear?: number;
  onCancel?: () => void;
}

const dimensionCopy: Record<
  RatingDimension,
  { label: string; lowAnchor: string; highAnchor: string }
> = {
  overall: { label: "Overall", lowAnchor: "1 = Poor", highAnchor: "5 = Excellent" },
  clarity: { label: "Clarity", lowAnchor: "1 = Unclear", highAnchor: "5 = Very clear" },
  workload: { label: "Workload", lowAnchor: "1 = Light", highAnchor: "5 = Heavy" },
  assessment: { label: "Assessment", lowAnchor: "1 = Unfair", highAnchor: "5 = Fair & aligned" },
};

const scores = [1, 2, 3, 4, 5] as const;

interface ApiErrorPayload {
  error?: {
    code?: string;
    message?: string;
    details?: string[];
  };
}

export function isValidInstitutionalEmail(email: string, allowedDomain: string): boolean {
  const normalizedDomain = allowedDomain.trim().toLowerCase().replace(/^@/, "");
  if (!normalizedDomain) return false;

  const normalizedEmail = email.trim().toLowerCase();
  const parts = normalizedEmail.split("@");
  if (parts.length !== 2) return false;

  const [localPart, domain] = parts;
  if (!localPart || /\s/.test(localPart)) return false;

  return domain === normalizedDomain;
}

function readApiError(payload: unknown, fallback: string): string {
  if (typeof payload === "object" && payload !== null) {
    const err = (payload as ApiErrorPayload).error;
    if (err?.details && err.details.length > 0) {
      return `${err.message ?? fallback} (${err.details.join(" ")})`;
    }
    if (err?.message) return err.message;
  }
  return fallback;
}

export function ReviewSubmissionForm({
  courseCode,
  apiBaseUrl,
  allowedDomain,
  suggestedInstructors = [],
  defaultYear = 2026,
  onCancel,
}: ReviewSubmissionFormProps) {
  const formId = useId();
  const titleId = `${formId}-title`;
  const instructorId = `${formId}-instructor`;
  const instructorListId = `${formId}-instructors`;
  const seasonId = `${formId}-season`;
  const yearId = `${formId}-year`;
  const commentId = `${formId}-comment`;
  const commentHintId = `${formId}-comment-hint`;
  const emailId = `${formId}-email`;
  const tokenId = `${formId}-token`;
  const attestId = `${formId}-attest`;

  const [ratings, setRatings] = useState<Partial<ReviewRatings>>({});
  const [instructor, setInstructor] = useState("");
  const [season, setSeason] = useState<ReviewTermSeason>("Fall");
  const [year, setYear] = useState(String(defaultYear));
  const [comment, setComment] = useState("");

  const [email, setEmail] = useState("");
  const [token, setToken] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [showCodeField, setShowCodeField] = useState(false);
  const [attested, setAttested] = useState(false);

  const [sendingCode, setSendingCode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [verifyNotice, setVerifyNotice] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [submittedId, setSubmittedId] = useState<string | null>(null);

  const parsedYear = year.trim() === "" ? Number.NaN : Number(year);

  async function handleRequestVerification() {
    setErrors([]);
    setVerifyNotice(null);

    const trimmedEmail = email.trim().toLowerCase();
    if (!isValidInstitutionalEmail(trimmedEmail, allowedDomain)) {
      setErrors([`Please enter a valid @${allowedDomain} institutional email address.`]);
      return;
    }
    if (!Number.isInteger(parsedYear) || parsedYear < 1900) {
      setErrors(["Please enter a valid term year (1900 or later)."]);
      return;
    }

    setSendingCode(true);
    try {
      const response = await fetch(`${apiBaseUrl}/verify/request`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: trimmedEmail,
          courseCode,
          term: { season, year: parsedYear },
        }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setErrors([readApiError(payload, "Unable to send a verification code right now.")]);
        return;
      }
      setCodeSent(true);
      setShowCodeField(true);
      setVerifyNotice(
        `Verification code sent to your @${allowedDomain} inbox for ${courseCode} (${season} ${parsedYear}). Paste the one-time code below to submit. Your email address is not stored.`,
      );
    } catch {
      setErrors(["Network error while requesting a verification code. Please try again."]);
    } finally {
      setSendingCode(false);
    }
  }

  async function handleSubmit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrors([]);

    const localErrors: string[] = [];
    for (const dim of ratingDimensions) {
      if (ratings[dim] === undefined) {
        localErrors.push(`Select a rating from 1 to 5 for ${dimensionCopy[dim].label}.`);
      }
    }

    const validation = validateReviewSubmission({
      courseCode,
      instructor,
      term: { season, year: parsedYear },
      ratings: {
        overall: ratings.overall ?? 0,
        clarity: ratings.clarity ?? 0,
        workload: ratings.workload ?? 0,
        assessment: ratings.assessment ?? 0,
      },
      comment: comment.trim().length > 0 ? comment : null,
    });

    if (!validation.ok) {
      for (const msg of validation.errors) {
        // Avoid duplicating missing-rating messages with clearer dimension prompts above.
        if (localErrors.length > 0 && msg.startsWith("ratings.")) continue;
        localErrors.push(msg);
      }
    }

    if (!token.trim()) {
      localErrors.push("Enter the one-time verification code sent to your institutional email.");
    }

    if (!attested) {
      localErrors.push("Confirm that you took this course and agree to the moderation policy.");
    }

    if (localErrors.length > 0 || !validation.ok) {
      setErrors(localErrors);
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch(`${apiBaseUrl}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: token.trim(),
          ...validation.value,
        }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setErrors([readApiError(payload, "Unable to submit your review right now.")]);
        return;
      }

      const id =
        typeof payload === "object" &&
        payload !== null &&
        "id" in payload &&
        typeof (payload as { id: unknown }).id === "string"
          ? (payload as { id: string }).id
          : "submitted";

      // Clear sensitive inputs immediately after submission.
      setEmail("");
      setToken("");
      setSubmittedId(id);
    } catch {
      setErrors(["Network error while submitting your review. Please try again."]);
    } finally {
      setSubmitting(false);
    }
  }

  if (submittedId !== null) {
    return (
      <div className={styles.panel}>
        <div className={styles.successBox} role="status" aria-live="polite">
          <h3 className={styles.successTitle}>Review received for moderation</h3>
          <p>
            Thank you. Your anonymous review for {courseCode} has entered the moderation queue.
            Written comments are reviewed by a human moderator before publishing.
          </p>
          {onCancel && (
            <div className={styles.actions}>
              <button type="button" className={styles.secondaryButton} onClick={onCancel}>
                Close
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={styles.panel}>
      <form className={styles.form} aria-labelledby={titleId} onSubmit={handleSubmit} noValidate>
        <div className={styles.header}>
          <h3 id={titleId} className={styles.title}>
            Review {courseCode}
          </h3>
          <p className={styles.subtitle}>
            Rate your experience first (1 to 5). Written comments are optional and moderated before
            publishing.
          </p>
        </div>

        <div className={styles.ratingsGrid}>
          {ratingDimensions.map((dim) => {
            const copy = dimensionCopy[dim];
            const hintId = `${formId}-${dim}-hint`;
            return (
              <fieldset key={dim} className={styles.ratingFieldset} aria-describedby={hintId}>
                <legend className={styles.ratingLegend}>{copy.label}</legend>
                <p id={hintId} className={styles.scaleHint}>
                  {copy.lowAnchor} · {copy.highAnchor}
                </p>
                <div className={styles.scoreGroup}>
                  {scores.map((score) => (
                    <label key={score} className={styles.scoreOption}>
                      <input
                        type="radio"
                        className={styles.srOnly}
                        name={`${formId}-${dim}`}
                        value={score}
                        checked={ratings[dim] === score}
                        onChange={() => setRatings((prev) => ({ ...prev, [dim]: score }))}
                        aria-label={`${copy.label} ${score} out of 5`}
                      />
                      <span aria-hidden="true">{score}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            );
          })}
        </div>

        <div className={styles.row}>
          <div className={styles.field}>
            <label className={styles.label} htmlFor={instructorId}>
              Instructor
            </label>
            <input
              id={instructorId}
              type="text"
              className={styles.input}
              value={instructor}
              onChange={(e) => setInstructor(e.target.value)}
              placeholder="e.g. Dr. Alex Rivera"
              list={suggestedInstructors.length > 0 ? instructorListId : undefined}
              required
            />
            {suggestedInstructors.length > 0 && (
              <datalist id={instructorListId}>
                {suggestedInstructors.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            )}
          </div>

          <div className={styles.field}>
            <label className={styles.label} htmlFor={seasonId}>
              Term
            </label>
            <select
              id={seasonId}
              className={styles.select}
              value={season}
              onChange={(e) => setSeason(e.target.value as ReviewTermSeason)}
            >
              {reviewTermSeasons.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>

          <div className={`${styles.field} ${styles.yearField}`}>
            <label className={styles.label} htmlFor={yearId}>
              Year
            </label>
            <input
              id={yearId}
              type="number"
              className={styles.input}
              min={1900}
              max={2100}
              step={1}
              value={year}
              onChange={(e) => setYear(e.target.value)}
              required
            />
          </div>
        </div>

        <div className={styles.field}>
          <label className={styles.label} htmlFor={commentId}>
            Written comment (optional)
          </label>
          <textarea
            id={commentId}
            className={styles.textarea}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            maxLength={REVIEW_COMMENT_MAX_LENGTH}
            aria-describedby={commentHintId}
            placeholder="Share constructive notes on lecture clarity, weekly workload, or exam alignment."
          />
          <div id={commentHintId} className={styles.helperRow}>
            <span>Keep comments course-focused and free of personal information.</span>
            <span>
              {comment.length} / {REVIEW_COMMENT_MAX_LENGTH} characters
            </span>
          </div>
        </div>

        <div className={styles.verifyBox}>
          <h4 className={styles.verifyTitle}>Verify your student email</h4>
          <div className={styles.verifyRow}>
            <div className={styles.field}>
              <label className={styles.label} htmlFor={emailId}>
                Institutional email (@{allowedDomain})
              </label>
              <input
                id={emailId}
                type="email"
                className={styles.input}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={`ccid@${allowedDomain}`}
                autoComplete="email"
              />
            </div>
            <button
              type="button"
              className={styles.verifyButton}
              onClick={handleRequestVerification}
              disabled={sendingCode}
            >
              {sendingCode ? "Sending…" : codeSent ? "Resend code" : "Send verification code"}
            </button>
          </div>

          {verifyNotice && (
            <div className={styles.statusBox} role="status" aria-live="polite">
              {verifyNotice}
            </div>
          )}

          {!showCodeField ? (
            <button
              type="button"
              className={styles.linkButton}
              onClick={() => setShowCodeField(true)}
            >
              Already have a verification code?
            </button>
          ) : (
            <div className={styles.field}>
              <label className={styles.label} htmlFor={tokenId}>
                One-time verification code
              </label>
              <input
                id={tokenId}
                type="text"
                className={styles.input}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                autoComplete="one-time-code"
                placeholder="Paste the one-time code from your email"
                required
              />
            </div>
          )}
        </div>

        <div className={styles.noticeBox}>
          <p>
            <strong>Privacy notice:</strong> Your institutional email is used only to send a
            one-time verification code and compute a one-way cryptographic hash to limit submissions
            to one review per student per course and term. Your email is discarded immediately and
            never stored or published. Reviewer names stay hidden.
          </p>
          <p>
            <strong>Non-affiliation:</strong> Coursewise is an independent, open-source project and
            is not affiliated with or endorsed by the University of Alberta or any other
            institution. Reviews are advisory and reflect individual student perspectives.
          </p>
        </div>

        <label className={styles.checkboxLabel} htmlFor={attestId}>
          <input
            id={attestId}
            type="checkbox"
            className={styles.checkbox}
            checked={attested}
            onChange={(e) => setAttested(e.target.checked)}
            required
          />
          <span>
            I took {courseCode} in the selected term and agree to the student reviews moderation
            policy.
          </span>
        </label>

        {errors.length > 0 && (
          <div className={styles.errorBox} role="alert">
            <strong>Please fix the following before submitting:</strong>
            <ul>
              {errors.map((err) => (
                <li key={err}>{err}</li>
              ))}
            </ul>
          </div>
        )}

        <div className={styles.actions}>
          <button type="submit" className={styles.primaryButton} disabled={submitting}>
            {submitting ? "Submitting…" : "Submit review"}
          </button>
          {onCancel && (
            <button type="button" className={styles.secondaryButton} onClick={onCancel}>
              Cancel
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
