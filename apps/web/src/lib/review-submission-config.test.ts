import { describe, expect, test } from "vitest";
import { readReviewSubmissionConfig } from "./review-submission-config.ts";

describe("readReviewSubmissionConfig", () => {
  test("stays disabled by default and rejects truthy-looking non-'true' values", () => {
    expect(readReviewSubmissionConfig({})).toEqual({
      enabled: false,
      apiBaseUrl: "/api/reviews",
      allowedDomain: "ualberta.ca",
    });

    expect(
      readReviewSubmissionConfig({ PUBLIC_REVIEWS_SUBMISSIONS_ENABLED: "false" }).enabled,
    ).toBe(false);
    expect(readReviewSubmissionConfig({ PUBLIC_REVIEWS_SUBMISSIONS_ENABLED: "1" }).enabled).toBe(
      false,
    );
    expect(readReviewSubmissionConfig({ PUBLIC_REVIEWS_SUBMISSIONS_ENABLED: "TRUE" }).enabled).toBe(
      false,
    );
  });

  test("enables submissions only on exact 'true' and normalizes API URL and domain", () => {
    expect(
      readReviewSubmissionConfig({
        PUBLIC_REVIEWS_SUBMISSIONS_ENABLED: "true",
        PUBLIC_REVIEWS_API_URL: "https://reviews.coursewise.example.org/api/reviews///",
        PUBLIC_REVIEWS_ALLOWED_DOMAIN: "@Example.EDU",
      }),
    ).toEqual({
      enabled: true,
      apiBaseUrl: "https://reviews.coursewise.example.org/api/reviews",
      allowedDomain: "example.edu",
    });
  });
});
