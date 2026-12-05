import { describe, expect, test } from "vitest";
import {
  type CourseReview,
  filterReviews,
  formatRating,
  isApprovedReview,
  REVIEW_COMMENT_MAX_LENGTH,
  ratingDistribution,
  summarizeCourseReviews,
  toApprovedPublicReview,
  validateCourseReview,
  validateReviewSubmission,
} from "./src/index.ts";

const sampleReviews: CourseReview[] = [
  {
    id: "rev-01",
    courseCode: "SYN 301",
    instructor: "Dr. Alex Rivera",
    term: { season: "Fall", year: 2025 },
    ratings: { overall: 5, clarity: 5, workload: 3, assessment: 4 },
    comment: "Clear worked examples in lecture; weekly practice sets prepare you for the exams.",
    moderationStatus: "approved",
  },
  {
    id: "rev-02",
    courseCode: "SYN 301",
    instructor: "Dr. Alex Rivera",
    term: { season: "Winter", year: 2026 },
    ratings: { overall: 4, clarity: 4, workload: 4, assessment: 4 },
    comment: null,
    moderationStatus: "approved",
  },
  {
    id: "rev-03",
    courseCode: "SYN 301",
    instructor: "Prof. Samira Patel",
    term: { season: "Winter", year: 2026 },
    ratings: { overall: 3, clarity: 4, workload: 5, assessment: 3 },
    comment: "Heavy project milestone in week ten, so start the design draft early.",
    moderationStatus: "approved",
  },
  {
    id: "rev-04",
    courseCode: "SYN 301",
    instructor: "Prof. Unmoderated",
    term: { season: "Spring", year: 2026 },
    ratings: { overall: 1, clarity: 1, workload: 1, assessment: 1 },
    comment: "This pending comment must never appear in public summaries.",
    moderationStatus: "pending",
  },
  {
    id: "rev-05",
    courseCode: "SYN 301",
    instructor: "Prof. Rejected",
    term: { season: "Summer", year: 2026 },
    ratings: { overall: 1, clarity: 1, workload: 1, assessment: 1 },
    comment: "This rejected comment must never appear in public summaries.",
    moderationStatus: "rejected",
  },
  {
    id: "rev-06",
    courseCode: "SYN 101",
    instructor: "Dr. Jordan Chen",
    term: { season: "Fall", year: 2025 },
    ratings: { overall: 5, clarity: 5, workload: 2, assessment: 5 },
    comment: "Welcoming introduction with fair quizzes.",
    moderationStatus: "approved",
  },
];

describe("student review moderation gate and filtering", () => {
  test("isApprovedReview only allows approved reviews", () => {
    expect(isApprovedReview(sampleReviews[0])).toBe(true);
    expect(isApprovedReview(sampleReviews[3])).toBe(false);
    expect(isApprovedReview(sampleReviews[4])).toBe(false);
  });

  test("filterReviews excludes pending, rejected, and other courses, and sorts newest first", () => {
    const filtered = filterReviews(sampleReviews, "SYN 301");
    expect(filtered.map((r) => r.id)).toEqual(["rev-02", "rev-03", "rev-01"]);
  });

  test("filterReviews narrows by instructor and term", () => {
    expect(
      filterReviews(sampleReviews, "SYN 301", { instructor: "Dr. Alex Rivera" }).map((r) => r.id),
    ).toEqual(["rev-02", "rev-01"]);

    expect(
      filterReviews(sampleReviews, "SYN 301", {
        instructor: "Dr. Alex Rivera",
        term: { season: "Fall", year: 2025 },
      }).map((r) => r.id),
    ).toEqual(["rev-01"]);
  });
});

describe("summarizeCourseReviews", () => {
  test("aggregates approved ratings, hides unapproved entries, and keeps ratings-only reviews out of comments", () => {
    const summary = summarizeCourseReviews(sampleReviews, "SYN 301");

    expect(summary.courseCode).toBe("SYN 301");
    expect(summary.totalCount).toBe(3);
    expect(summary.unfilteredCount).toBe(3);
    expect(summary.averages).toEqual({
      overall: 4,
      clarity: 4.3,
      workload: 4,
      assessment: 3.7,
    });
    expect(summary.overallDistribution).toEqual([
      { score: 5, count: 1 },
      { score: 4, count: 1 },
      { score: 3, count: 1 },
      { score: 2, count: 0 },
      { score: 1, count: 0 },
    ]);
    expect(summary.instructors).toEqual([
      { instructor: "Dr. Alex Rivera", count: 2, overallAverage: 4.5 },
      { instructor: "Prof. Samira Patel", count: 1, overallAverage: 3 },
    ]);
    expect(summary.terms).toEqual([
      { term: { season: "Winter", year: 2026 }, label: "Winter 2026", count: 2 },
      { term: { season: "Fall", year: 2025 }, label: "Fall 2025", count: 1 },
    ]);
    // rev-02 has comment: null so only rev-03 (Winter 2026) and rev-01 (Fall 2025) appear.
    expect(summary.comments.map((c) => c.id)).toEqual(["rev-03", "rev-01"]);
    expect(summary.comments[0].termLabel).toBe("Winter 2026");
  });

  test("preserves full instructor and term filter options when narrowed", () => {
    const summary = summarizeCourseReviews(sampleReviews, "SYN 301", {
      instructor: "Prof. Samira Patel",
    });

    expect(summary.totalCount).toBe(1);
    expect(summary.unfilteredCount).toBe(3);
    expect(summary.averages).toEqual({ overall: 3, clarity: 4, workload: 5, assessment: 3 });
    expect(summary.instructors).toHaveLength(2);
    expect(summary.terms).toHaveLength(2);
    expect(summary.comments.map((c) => c.id)).toEqual(["rev-03"]);
  });

  test("returns an empty summary when a course has no approved reviews", () => {
    const summary = summarizeCourseReviews(sampleReviews, "SYN 399");
    expect(summary.totalCount).toBe(0);
    expect(summary.unfilteredCount).toBe(0);
    expect(summary.averages).toBeNull();
    expect(summary.instructors).toEqual([]);
    expect(summary.terms).toEqual([]);
    expect(summary.comments).toEqual([]);
    expect(summary.overallDistribution).toEqual([
      { score: 5, count: 0 },
      { score: 4, count: 0 },
      { score: 3, count: 0 },
      { score: 2, count: 0 },
      { score: 1, count: 0 },
    ]);
  });

  test("ratingDistribution ignores unapproved reviews and supports non-overall dimensions", () => {
    expect(ratingDistribution(sampleReviews, "workload")).toEqual([
      { score: 5, count: 1 },
      { score: 4, count: 1 },
      { score: 3, count: 1 },
      { score: 2, count: 1 },
      { score: 1, count: 0 },
    ]);
    expect(formatRating(4)).toBe("4.0");
    expect(formatRating(4.3)).toBe("4.3");
  });
});

describe("review validation and public projection", () => {
  test("validateReviewSubmission accepts valid ratings-only and commented drafts", () => {
    const withComment = validateReviewSubmission({
      courseCode: "  SYN 301  ",
      instructor: " Dr. Alex Rivera ",
      term: { season: "Fall", year: 2025 },
      ratings: { overall: 5, clarity: 4, workload: 3, assessment: 5 },
      comment: "  Helpful lectures and clear labs.  ",
    });
    expect(withComment).toEqual({
      ok: true,
      value: {
        courseCode: "SYN 301",
        instructor: "Dr. Alex Rivera",
        term: { season: "Fall", year: 2025 },
        ratings: { overall: 5, clarity: 4, workload: 3, assessment: 5 },
        comment: "Helpful lectures and clear labs.",
      },
    });

    const blankComment = validateReviewSubmission({
      courseCode: "SYN 301",
      instructor: "Dr. Alex Rivera",
      term: { season: "Winter", year: 2026 },
      ratings: { overall: 4, clarity: 4, workload: 4, assessment: 4 },
      comment: "   ",
    });
    expect(blankComment).toEqual({
      ok: true,
      value: {
        courseCode: "SYN 301",
        instructor: "Dr. Alex Rivera",
        term: { season: "Winter", year: 2026 },
        ratings: { overall: 4, clarity: 4, workload: 4, assessment: 4 },
        comment: null,
      },
    });
  });

  test("validateReviewSubmission rejects PII fields, out-of-range ratings, and long comments", () => {
    const withPii = validateReviewSubmission({
      courseCode: "SYN 301",
      instructor: "Dr. Alex Rivera",
      term: { season: "Fall", year: 2025 },
      ratings: { overall: 5, clarity: 5, workload: 3, assessment: 4 },
      comment: null,
      email: "student@example.edu",
    });
    expect(withPii.ok).toBe(false);
    if (!withPii.ok) {
      expect(withPii.errors.join(" ")).toContain("email");
    }

    const badRatings = validateReviewSubmission({
      courseCode: "SYN 301",
      instructor: "Dr. Alex Rivera",
      term: { season: "Fall", year: 2025 },
      ratings: { overall: 6, clarity: 0, workload: 2.5, assessment: 4 },
      comment: "a".repeat(REVIEW_COMMENT_MAX_LENGTH + 1),
    });
    expect(badRatings.ok).toBe(false);
    if (!badRatings.ok) {
      expect(badRatings.errors.length).toBeGreaterThanOrEqual(4);
    }
  });

  test("validateCourseReview enforces review.schema.json strictly", () => {
    expect(validateCourseReview(sampleReviews[0]).ok).toBe(true);
    expect(validateCourseReview(sampleReviews[1]).ok).toBe(true);

    const emptyComment = validateCourseReview({ ...sampleReviews[0], comment: "" });
    expect(emptyComment.ok).toBe(false);

    const extraProp = validateCourseReview({ ...sampleReviews[0], dedupeHash: "abc123" });
    expect(extraProp.ok).toBe(false);

    const badYear = validateCourseReview({
      ...sampleReviews[0],
      term: { season: "Fall", year: 1899 },
    });
    expect(badYear.ok).toBe(false);
  });

  test("toApprovedPublicReview strips extra runtime properties and rejects non-approved reviews", () => {
    const leaky = {
      ...sampleReviews[0],
      submittedAt: "2026-01-01T00:00:00Z",
      dedupeHash: "secret",
    } as CourseReview;

    const projected = toApprovedPublicReview(leaky);
    expect(projected).toEqual(sampleReviews[0]);
    expect(Object.keys(projected ?? {})).toEqual([
      "id",
      "courseCode",
      "instructor",
      "term",
      "ratings",
      "comment",
      "moderationStatus",
    ]);

    expect(toApprovedPublicReview(sampleReviews[3])).toBeNull();
    expect(toApprovedPublicReview(sampleReviews[4])).toBeNull();
  });
});
