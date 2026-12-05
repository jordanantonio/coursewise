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

  test("keeps valid <dl> markup with only <dt> and <dd> inside each dimension row", () => {
    const html = renderToStaticMarkup(
      <CourseReviews courseCode="SYN 301" reviews={reviewFixtures} />,
    );

    const dlMatch = html.match(/<dl[^>]*>([\s\S]*?)<\/dl>/);
    expect(dlMatch).not.toBeNull();
    const dlBody = dlMatch?.[1] ?? "";
    // Each row div must contain <dt> immediately followed by <dd> (bar track lives inside <dd>).
    expect(dlBody).not.toContain("</dt><div");
    expect(dlBody).toContain("</dt><dd>");
    expect(dlBody).toContain('aria-hidden="true"');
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

  test("hides the submission UI by default when the ADR-0007 launch gate is closed", () => {
    const html = renderToStaticMarkup(
      <CourseReviews courseCode="SYN 301" reviews={reviewFixtures} />,
    );

    expect(html).not.toContain("Write a review");
    expect(html).not.toContain("Verify your student email");
    expect(html).toContain(
      "Live submissions stay closed until the moderation policy and legal and privacy review are complete.",
    );
  });

  test("renders an accessible ratings-first submission form with privacy and non-affiliation notices when enabled", () => {
    const html = renderToStaticMarkup(
      <CourseReviews
        courseCode="SYN 301"
        reviews={reviewFixtures}
        submissionConfig={{
          enabled: true,
          apiBaseUrl: "/api/reviews",
          allowedDomain: "ualberta.ca",
        }}
        suggestedInstructors={["Dr. Alex Rivera"]}
        initialFormOpen
      />,
    );

    expect(html).toContain("Hide review form");
    expect(html).toContain("Review SYN 301");
    expect(html).toContain("Overall 1 out of 5");
    expect(html).toContain("Clarity 5 out of 5");
    expect(html).toContain("Workload 3 out of 5");
    expect(html).toContain("Assessment 4 out of 5");
    expect(html).toContain("Written comment (optional)");
    expect(html).toContain("Institutional email (@ualberta.ca)");
    expect(html).toContain("Send verification code");
    expect(html).toContain("Privacy notice:");
    expect(html).toContain("discarded immediately and never stored or published");
    expect(html).toContain("Non-affiliation:");
    expect(html).toContain("not affiliated with or endorsed by the University of Alberta");
    // Site-wide copy rule checked across course pages.
    expect(html).not.toMatch(/eligible|approved|you can take this/i);
  });
});
