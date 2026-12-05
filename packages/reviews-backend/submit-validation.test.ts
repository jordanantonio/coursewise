import { describe, expect, test, vi } from "vitest";

vi.mock("@coursewise/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@coursewise/core")>();
  return {
    ...actual,
    validateCourseReview: vi.fn(actual.validateCourseReview),
  };
});

import * as core from "@coursewise/core";
import {
  computeOfferingDedupeHash,
  InMemoryRateLimiter,
  InMemoryReviewStore,
  MemoryVerificationMailer,
  ReviewsService,
} from "./src/index.ts";

const TEST_SECRET = "test-only-server-hmac-secret-0123456789";

describe("submitReview validation ordering (#57)", () => {
  test("does not consume token or record dedupe hash when validateCourseReview fails", async () => {
    const store = new InMemoryReviewStore();
    const markSpy = vi.spyOn(store, "markVerificationUsed");
    const dedupeSpy = vi.spyOn(store, "recordDedupeHash");
    const mailer = new MemoryVerificationMailer();

    const service = new ReviewsService({
      submissionsEnabled: true,
      allowedDomains: ["ualberta.ca"],
      hmacSecret: TEST_SECRET,
      store,
      rateLimiter: new InMemoryRateLimiter(),
      mailer,
    });

    const offering = { season: "Fall" as const, year: 2025 };
    const req = await service.requestVerification({
      email: "ordering.student@ualberta.ca",
      courseCode: "SYN 301",
      term: offering,
    });
    expect(req.ok).toBe(true);
    const token = mailer.sent[0]?.token ?? "";

    vi.mocked(core.validateCourseReview).mockReturnValueOnce({
      ok: false,
      errors: ["Simulated schema validation failure."],
    });

    const failed = await service.submitReview({
      token,
      review: {
        courseCode: "SYN 301",
        instructor: "Dr. Alex Rivera",
        term: offering,
        ratings: { overall: 5, clarity: 5, workload: 3, assessment: 4 },
        comment: "Valid submission input, failed constructed schema check.",
      },
    });

    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.error.code).toBe("VALIDATION_ERROR");
      expect(failed.error.status).toBe(400);
    }

    expect(markSpy).not.toHaveBeenCalled();
    expect(dedupeSpy).not.toHaveBeenCalled();

    const dedupeHash = await computeOfferingDedupeHash(
      TEST_SECRET,
      "ordering.student@ualberta.ca",
      "SYN 301",
      offering,
    );
    expect(await store.hasDedupeHash(dedupeHash)).toBe(false);

    // Same token is still unused and succeeds once validation passes.
    const retry = await service.submitReview({
      token,
      review: {
        courseCode: "SYN 301",
        instructor: "Dr. Alex Rivera",
        term: offering,
        ratings: { overall: 5, clarity: 5, workload: 3, assessment: 4 },
        comment: "Retry with same unused token succeeds.",
      },
    });
    expect(retry.ok).toBe(true);
  });
});
