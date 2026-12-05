import { type Term, termLabel, termOrder } from "./plan.ts";
import type {
  CourseReview,
  ModerationStatus,
  ReviewRatings,
  ReviewTermSeason,
} from "./review.generated.ts";

export const ratingDimensions = ["overall", "clarity", "workload", "assessment"] as const;
export type RatingDimension = (typeof ratingDimensions)[number];

export const reviewTermSeasons = ["Fall", "Winter", "Spring", "Summer"] as const;
export const moderationStatuses = ["pending", "approved", "rejected"] as const;

export const REVIEW_MIN_RATING = 1;
export const REVIEW_MAX_RATING = 5;
export const REVIEW_MIN_YEAR = 1900;
export const REVIEW_COMMENT_MAX_LENGTH = 1000;

export interface ReviewSubmissionInput {
  courseCode: string;
  instructor: string;
  term: {
    season: ReviewTermSeason;
    year: number;
  };
  ratings: ReviewRatings;
  comment: string | null;
}

export type ReviewValidationResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

const allowedReviewKeys = new Set([
  "id",
  "courseCode",
  "instructor",
  "term",
  "ratings",
  "comment",
  "moderationStatus",
]);

const allowedSubmissionKeys = new Set(["courseCode", "instructor", "term", "ratings", "comment"]);
const allowedTermKeys = new Set(["season", "year"]);
const allowedRatingKeys = new Set<string>(ratingDimensions);
const validSeasons = new Set<string>(reviewTermSeasons);
const validModerationStatuses = new Set<string>(moderationStatuses);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function unknownKeys(obj: Record<string, unknown>, allowed: ReadonlySet<string>): string[] {
  return Object.keys(obj).filter((key) => !allowed.has(key));
}

function validateTermField(
  raw: unknown,
  errors: string[],
): { season: ReviewTermSeason; year: number } | null {
  if (!isPlainObject(raw)) {
    errors.push("term must be an object with season and year.");
    return null;
  }
  const extra = unknownKeys(raw, allowedTermKeys);
  if (extra.length > 0) {
    errors.push(`term contains unexpected field(s): ${extra.join(", ")}.`);
  }
  const seasonValid = typeof raw.season === "string" && validSeasons.has(raw.season);
  if (!seasonValid) {
    errors.push(`term.season must be one of: ${reviewTermSeasons.join(", ")}.`);
  }
  const yearValid =
    typeof raw.year === "number" && Number.isInteger(raw.year) && raw.year >= REVIEW_MIN_YEAR;
  if (!yearValid) {
    errors.push(`term.year must be an integer >= ${REVIEW_MIN_YEAR}.`);
  }
  if (!seasonValid || !yearValid || extra.length > 0) return null;
  return { season: raw.season as ReviewTermSeason, year: raw.year as number };
}

function validateRatingsField(raw: unknown, errors: string[]): ReviewRatings | null {
  if (!isPlainObject(raw)) {
    errors.push("ratings must be an object with overall, clarity, workload, and assessment.");
    return null;
  }
  const extra = unknownKeys(raw, allowedRatingKeys);
  if (extra.length > 0) {
    errors.push(`ratings contains unexpected field(s): ${extra.join(", ")}.`);
  }
  const scores: Partial<ReviewRatings> = {};
  let valid = extra.length === 0;
  for (const dim of ratingDimensions) {
    const score = raw[dim];
    if (
      typeof score !== "number" ||
      !Number.isInteger(score) ||
      score < REVIEW_MIN_RATING ||
      score > REVIEW_MAX_RATING
    ) {
      errors.push(
        `ratings.${dim} must be an integer between ${REVIEW_MIN_RATING} and ${REVIEW_MAX_RATING}.`,
      );
      valid = false;
    } else {
      scores[dim] = score;
    }
  }
  if (!valid) return null;
  return {
    overall: scores.overall as number,
    clarity: scores.clarity as number,
    workload: scores.workload as number,
    assessment: scores.assessment as number,
  };
}

/**
 * Validates student-submitted review payload fields (before id and moderationStatus are assigned).
 * Rejects any unexpected fields (including PII fields such as email, name, or studentId).
 * Normalizes blank/whitespace-only comments to `null`.
 */
export function validateReviewSubmission(
  input: unknown,
): ReviewValidationResult<ReviewSubmissionInput> {
  if (!isPlainObject(input)) {
    return { ok: false, errors: ["Review payload must be a JSON object."] };
  }
  const errors: string[] = [];
  const extra = unknownKeys(input, allowedSubmissionKeys);
  if (extra.length > 0) {
    errors.push(`Review payload contains unexpected field(s): ${extra.join(", ")}.`);
  }

  const courseCode = typeof input.courseCode === "string" ? input.courseCode.trim() : "";
  if (courseCode.length === 0) {
    errors.push("courseCode must be a non-empty string.");
  }

  const instructor = typeof input.instructor === "string" ? input.instructor.trim() : "";
  if (instructor.length === 0) {
    errors.push("instructor must be a non-empty string.");
  }

  const term = validateTermField(input.term, errors);
  const ratings = validateRatingsField(input.ratings, errors);

  let comment: string | null = null;
  if (input.comment === undefined || input.comment === null) {
    comment = null;
  } else if (typeof input.comment !== "string") {
    errors.push("comment must be a string or null.");
  } else {
    const trimmed = input.comment.trim();
    const charCount = Array.from(trimmed).length;
    if (charCount > REVIEW_COMMENT_MAX_LENGTH) {
      errors.push(`comment must be at most ${REVIEW_COMMENT_MAX_LENGTH} characters.`);
    } else {
      comment = charCount === 0 ? null : trimmed;
    }
  }

  if (errors.length > 0 || !term || !ratings) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      courseCode,
      instructor,
      term,
      ratings,
      comment,
    },
  };
}

/**
 * Validates a full CourseReview record strictly against `packages/core/schema/review.schema.json`
 * (including `additionalProperties: false`, integer rating bounds, and comment length limits).
 */
export function validateCourseReview(input: unknown): ReviewValidationResult<CourseReview> {
  if (!isPlainObject(input)) {
    return { ok: false, errors: ["CourseReview must be an object."] };
  }
  const errors: string[] = [];
  const extra = unknownKeys(input, allowedReviewKeys);
  if (extra.length > 0) {
    errors.push(`CourseReview contains unexpected field(s): ${extra.join(", ")}.`);
  }

  const id = typeof input.id === "string" && input.id.length > 0 ? input.id : "";
  if (!id) errors.push("id must be a non-empty string.");

  const courseCode =
    typeof input.courseCode === "string" && input.courseCode.length > 0 ? input.courseCode : "";
  if (!courseCode) errors.push("courseCode must be a non-empty string.");

  const instructor =
    typeof input.instructor === "string" && input.instructor.length > 0 ? input.instructor : "";
  if (!instructor) errors.push("instructor must be a non-empty string.");

  const term = validateTermField(input.term, errors);
  const ratings = validateRatingsField(input.ratings, errors);

  let comment: string | null = null;
  if (input.comment === null) {
    comment = null;
  } else if (typeof input.comment === "string") {
    const charCount = Array.from(input.comment).length;
    if (charCount === 0 || charCount > REVIEW_COMMENT_MAX_LENGTH) {
      errors.push(`comment must be between 1 and ${REVIEW_COMMENT_MAX_LENGTH} characters.`);
    } else {
      comment = input.comment;
    }
  } else {
    errors.push("comment must be a string or null.");
  }

  const statusValid =
    typeof input.moderationStatus === "string" &&
    validModerationStatuses.has(input.moderationStatus);
  if (!statusValid) {
    errors.push(`moderationStatus must be one of: ${moderationStatuses.join(", ")}.`);
  }

  if (errors.length > 0 || !term || !ratings || !statusValid) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      id,
      courseCode,
      instructor,
      term,
      ratings,
      comment,
      moderationStatus: input.moderationStatus as ModerationStatus,
    },
  };
}

/**
 * Projects a review into a clean, zero-PII public `CourseReview` object containing strictly the
 * schema-defined properties. Returns `null` if the record is not approved or fails validation.
 */
export function toApprovedPublicReview(review: CourseReview): CourseReview | null {
  if (!isApprovedReview(review)) return null;
  const candidate = {
    id: review.id,
    courseCode: review.courseCode,
    instructor: review.instructor,
    term: {
      season: review.term.season,
      year: review.term.year,
    },
    ratings: {
      overall: review.ratings.overall,
      clarity: review.ratings.clarity,
      workload: review.ratings.workload,
      assessment: review.ratings.assessment,
    },
    comment: review.comment,
    moderationStatus: review.moderationStatus,
  };
  const checked = validateCourseReview(candidate);
  return checked.ok ? checked.value : null;
}

export interface ReviewFilter {
  instructor?: string;
  term?: Term;
}

export interface RatingAverages {
  overall: number;
  clarity: number;
  workload: number;
  assessment: number;
}

export interface RatingBucket {
  score: 5 | 4 | 3 | 2 | 1;
  count: number;
}

export interface InstructorReviewSummary {
  instructor: string;
  count: number;
  overallAverage: number;
}

export interface TermReviewSummary {
  term: Term;
  label: string;
  count: number;
}

/** One published comment entry. Structurally carries no reviewer identity. */
export interface PublicReviewComment {
  id: string;
  instructor: string;
  term: Term;
  termLabel: string;
  ratings: ReviewRatings;
  comment: string;
}

export interface CourseReviewSummary {
  courseCode: string;
  /** Number of approved reviews matching the active filter. */
  totalCount: number;
  /** Total approved reviews for the course across all instructors and terms. */
  unfilteredCount: number;
  averages: RatingAverages | null;
  overallDistribution: RatingBucket[];
  /** All instructors with approved reviews for this course, most reviewed first. */
  instructors: InstructorReviewSummary[];
  /** All terms with approved reviews for this course, newest first. */
  terms: TermReviewSummary[];
  /** Approved written comments matching the active filter, newest term first. */
  comments: PublicReviewComment[];
}

const scoresDescending: readonly (5 | 4 | 3 | 2 | 1)[] = [5, 4, 3, 2, 1];

const roundOneDecimal = (value: number) => Math.round(value * 10) / 10;

const sameTerm = (a: Term, b: Term) => a.season === b.season && a.year === b.year;

const compareReviews = (a: CourseReview, b: CourseReview) =>
  termOrder(b.term) - termOrder(a.term) || a.id.localeCompare(b.id);

/** Defense-in-depth gate: only explicitly approved reviews may enter public summaries. */
export const isApprovedReview = (review: CourseReview): boolean =>
  review.moderationStatus === "approved";

/** Formats a numeric rating average to one decimal place (e.g. "4.3"). */
export const formatRating = (value: number): string => value.toFixed(1);

/**
 * Returns approved reviews for one course, optionally narrowed by instructor and/or term,
 * sorted newest term first and then by id.
 */
export function filterReviews(
  reviews: readonly CourseReview[],
  courseCode: string,
  filter: ReviewFilter = {},
): CourseReview[] {
  return reviews
    .filter((review) => {
      if (!isApprovedReview(review)) return false;
      if (review.courseCode !== courseCode) return false;
      if (filter.instructor && review.instructor !== filter.instructor) return false;
      if (filter.term && !sameTerm(review.term, filter.term)) return false;
      return true;
    })
    .toSorted(compareReviews);
}

/** Counts approved reviews at each score from 5 down to 1 for one rating dimension. */
export function ratingDistribution(
  reviews: readonly CourseReview[],
  dimension: RatingDimension = "overall",
): RatingBucket[] {
  const counts = new Map<number, number>();
  for (const review of reviews) {
    if (!isApprovedReview(review)) continue;
    const score = review.ratings[dimension];
    counts.set(score, (counts.get(score) ?? 0) + 1);
  }
  return scoresDescending.map((score) => ({ score, count: counts.get(score) ?? 0 }));
}

function averageRatings(reviews: readonly CourseReview[]): RatingAverages | null {
  if (reviews.length === 0) return null;
  let overall = 0;
  let clarity = 0;
  let workload = 0;
  let assessment = 0;
  for (const review of reviews) {
    overall += review.ratings.overall;
    clarity += review.ratings.clarity;
    workload += review.ratings.workload;
    assessment += review.ratings.assessment;
  }
  const n = reviews.length;
  return {
    overall: roundOneDecimal(overall / n),
    clarity: roundOneDecimal(clarity / n),
    workload: roundOneDecimal(workload / n),
    assessment: roundOneDecimal(assessment / n),
  };
}

/**
 * Summarizes approved student reviews for a course. Instructor and term lists always reflect
 * all approved reviews for the course so UI filters stay navigable even when narrowed.
 */
export function summarizeCourseReviews(
  reviews: readonly CourseReview[],
  courseCode: string,
  filter: ReviewFilter = {},
): CourseReviewSummary {
  const allApproved = filterReviews(reviews, courseCode);
  const matching =
    filter.instructor || filter.term ? filterReviews(allApproved, courseCode, filter) : allApproved;

  const byInstructor = new Map<string, { count: number; overallSum: number }>();
  const byTerm = new Map<string, { term: Term; count: number }>();

  for (const review of allApproved) {
    const inst = byInstructor.get(review.instructor) ?? { count: 0, overallSum: 0 };
    inst.count += 1;
    inst.overallSum += review.ratings.overall;
    byInstructor.set(review.instructor, inst);

    const key = termLabel(review.term);
    const termEntry = byTerm.get(key) ?? { term: review.term, count: 0 };
    termEntry.count += 1;
    byTerm.set(key, termEntry);
  }

  const instructors: InstructorReviewSummary[] = [...byInstructor.entries()]
    .map(([instructor, data]) => ({
      instructor,
      count: data.count,
      overallAverage: roundOneDecimal(data.overallSum / data.count),
    }))
    .toSorted((a, b) => b.count - a.count || a.instructor.localeCompare(b.instructor));

  const terms: TermReviewSummary[] = [...byTerm.entries()]
    .map(([label, data]) => ({ term: data.term, label, count: data.count }))
    .toSorted((a, b) => termOrder(b.term) - termOrder(a.term));

  const comments: PublicReviewComment[] = [];
  for (const review of matching) {
    const text = review.comment?.trim();
    if (!text) continue;
    comments.push({
      id: review.id,
      instructor: review.instructor,
      term: review.term,
      termLabel: termLabel(review.term),
      ratings: review.ratings,
      comment: text,
    });
  }

  return {
    courseCode,
    totalCount: matching.length,
    unfilteredCount: allApproved.length,
    averages: averageRatings(matching),
    overallDistribution: ratingDistribution(matching, "overall"),
    instructors,
    terms,
    comments,
  };
}
