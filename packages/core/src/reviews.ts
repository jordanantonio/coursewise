import { type Term, termLabel, termOrder } from "./plan.ts";
import type { CourseReview, ReviewRatings } from "./review.generated.ts";

export const ratingDimensions = ["overall", "clarity", "workload", "assessment"] as const;
export type RatingDimension = (typeof ratingDimensions)[number];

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
