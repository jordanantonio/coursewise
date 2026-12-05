import type { CourseReview } from "@coursewise/core";
import fixtures from "@coursewise/ualberta/fixtures/reviews.json" with { type: "json" };
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { CourseReviews } from "./CourseReviews.tsx";

const reviewFixtures = fixtures as CourseReview[];

describe("CourseReviews", () => {
  test("renders rating averages, instructor and term filters, and moderated comments", () => {
    const html = renderToStaticMarkup(
      <CourseReviews courseCode="SYN 301" reviews={reviewFixtures} isSynthetic />,
    );

    expect(html).toContain("Student reviews");
    expect(html).toContain("4.0");
    expect(html).toContain("4 verified student reviews");
    expect(html).toContain("Dr. Alex Rivera (2)");
    expect(html).toContain("Prof. Samira Patel (2)");
    expect(html).toContain("Winter 2026 (2)");
    expect(html).toContain("Fall 2025 (2)");
    expect(html).toContain("Clear step-by-step derivations in lecture");
    expect(html).toContain("Showing synthetic example reviews for this demo.");
    // Matches the site-wide copy rule checked in E2E tests.
    expect(html).not.toMatch(/eligible|approved|you can take this/i);
  });

  test("excludes pending and rejected comments even if passed to the component", () => {
    const mixed: CourseReview[] = [
      ...reviewFixtures.filter((r) => r.courseCode === "SYN 301"),
      {
        id: "pending-01",
        courseCode: "SYN 301",
        instructor: "Dr. Hidden",
        term: { season: "Spring", year: 2026 },
        ratings: { overall: 1, clarity: 1, workload: 1, assessment: 1 },
        comment: "Secret pending comment",
        moderationStatus: "pending",
      },
    ];

    const html = renderToStaticMarkup(<CourseReviews courseCode="SYN 301" reviews={mixed} />);
    expect(html).not.toContain("Secret pending comment");
    expect(html).not.toContain("Dr. Hidden");
    expect(html).toContain("4 verified student reviews");
  });

  test("shows an empty state when a course has no reviews", () => {
    const html = renderToStaticMarkup(
      <CourseReviews courseCode="SYN 399" reviews={reviewFixtures} />,
    );

    expect(html).toContain("No student reviews yet for this course.");
    expect(html).not.toContain("Moderated comments");
  });
});
